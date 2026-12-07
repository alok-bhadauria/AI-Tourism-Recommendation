"""Role-protected /api/v1/admin/* APIs grounded strictly in real database and runtime telemetry."""

import re
from datetime import datetime, timezone
from typing import Any, Literal

import anyio
from bson import ObjectId
from fastapi import APIRouter, Depends, Query, Request, status
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from app.admin.analytics import build_admin_analytics
from app.admin.schemas import (
    AdminDestinationPatchRequest,
    AdminDestinationUpsertRequest,
    AdminOverviewResponse,
    AdminUserItem,
    AdminUserUpdateRequest,
)
from app.auth.dependencies import require_admin, require_csrf
from app.auth.schemas import AuthStatusResponse
from app.core.exceptions import AppError, ErrorCode
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.database.models import DestinationDocument
from app.destinations.schemas import DestinationDetail
from app.destinations.service import (
    find_destination_by_slug_or_id,
    serialize_destination_detail,
)

router = APIRouter()


@router.get(
    "/admin/overview",
    response_model=SuccessEnvelope[AdminOverviewResponse],
    dependencies=[Depends(require_admin)],
    summary="Real platform counts, trip status distribution, analytics series, and uptime telemetry",
)
async def get_admin_overview(
    request: Request,
    days: int = Query(default=30, ge=7, le=90),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AdminOverviewResponse]:
    counts = {
        "users": await db["users"].count_documents({}),
        "destinations": await db["destinations"].count_documents({}),
        "attractions": await db["attractions"].count_documents({}),
        "trips": await db["trips"].count_documents({}),
        "savedItineraries": await db["saved_itineraries"].count_documents({}),
        "recommendations": await db["recommendations"].count_documents({}),
    }

    cursor = await db["trips"].aggregate([{"$group": {"_id": "$status", "count": {"$sum": 1}}}])
    agg = await cursor.to_list(length=20)
    status_breakdown = {row["_id"] or "unknown": int(row["count"]) for row in agg}
    analytics = await build_admin_analytics(db, days=days)

    snap = request.app.state.telemetry.snapshot()
    limiter = request.app.state.rate_limiter
    return SuccessEnvelope(
        data=AdminOverviewResponse(
            counts=counts,
            trip_status_breakdown=status_breakdown,
            uptime_seconds=snap["uptimeSeconds"],
            total_requests=snap["totalRequests"],
            active_guest_quota_buckets=limiter.active_bucket_count(),
            days=days,
            analytics=analytics,
        ),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.get(
    "/admin/health-services",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_admin)],
    summary="Live dependency health probes and configured integration flags",
)
async def get_admin_service_health(
    request: Request,
) -> SuccessEnvelope[dict[str, Any]]:
    settings = request.app.state.settings
    db_ok, db_latency, db_err = await request.app.state.db_manager.ping()
    openrouter_health = await request.app.state.openrouter.ping_health()
    telemetry = request.app.state.telemetry.snapshot()

    data = {
        "mongodbAtlas": {
            "connected": db_ok,
            "latencyMs": db_latency,
            "database": settings.MONGODB_DATABASE,
            "error": db_err,
        },
        "openRouterAi": openrouter_health,
        "openWeatherMap": {
            "configured": settings.is_weather_configured,
            "baseUrl": settings.OPENWEATHERMAP_BASE_URL,
        },
        "openStreetMap": {
            "overpassUrl": settings.OSM_OVERPASS_URL,
            "nominatimUrl": settings.OSM_NOMINATIM_URL,
        },
        "googleOAuth": {
            "enabled": settings.ENABLE_GOOGLE_LOGIN,
            "configured": settings.is_google_oauth_configured,
        },
        "mlEngine": {
            "reranker": request.app.state.ml_engine.reranker.name,
            "rerankerActive": request.app.state.ml_engine.reranker.is_active,
        },
        "serviceEventCounters": telemetry["externalServices"],
        "aiOperations": telemetry.get("aiOperations", {}),
    }
    return SuccessEnvelope(data=data, meta=ResponseMeta(request_id=request.state.request_id))


@router.get(
    "/admin/telemetry",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_admin)],
    summary="Runtime request buckets, error code frequencies, and service telemetry",
)
async def get_admin_telemetry(request: Request) -> SuccessEnvelope[dict[str, Any]]:
    snap = request.app.state.telemetry.snapshot()
    return SuccessEnvelope(data=snap, meta=ResponseMeta(request_id=request.state.request_id))


@router.get(
    "/admin/users",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_admin)],
    summary="List registered user accounts for administration with search and filtering",
)
async def list_users_admin(
    request: Request,
    page: int = Query(default=1, ge=1, le=100),
    limit: int = Query(default=25, ge=1, le=100),
    q: str | None = Query(default=None, max_length=100),
    role: Literal["traveler", "admin"] | None = Query(default=None),
    is_active: bool | None = Query(default=None),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]]:
    query_filter: dict[str, Any] = {}
    if role is not None:
        query_filter["role"] = role
    if is_active is not None:
        query_filter["is_active"] = is_active
    if q and q.strip():
        safe_q = re.escape(q.strip())
        regex = {"$regex": safe_q, "$options": "i"}
        query_filter["$or"] = [{"email": regex}, {"first_name": regex}, {"last_name": regex}]

    skip = (page - 1) * limit
    total = await db["users"].count_documents(query_filter)
    docs = (
        await db["users"]
        .find(query_filter)
        .sort("created_at", -1)
        .skip(skip)
        .limit(limit)
        .to_list(length=limit)
    )
    items = [
        AdminUserItem(
            id=str(u["_id"]),
            email=u["email"],
            first_name=u.get("first_name", ""),
            last_name=u.get("last_name", ""),
            role=u.get("role", "traveler"),
            is_active=u.get("is_active", True),
            oauth_providers=[p.get("provider", "") for p in u.get("oauth_providers", [])],
            created_at=u.get("created_at") or datetime.now(timezone.utc),
        ).model_dump(by_alias=True)
        for u in docs
    ]
    return SuccessEnvelope(
        data={"items": items, "total": total, "page": page, "limit": limit},
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.patch(
    "/admin/users/{user_id}",
    response_model=SuccessEnvelope[AdminUserItem],
    dependencies=[Depends(require_csrf)],
    summary="Activate/deactivate user or adjust role safely",
)
async def update_user_admin(
    user_id: str,
    payload: AdminUserUpdateRequest,
    request: Request,
    admin_user: dict[str, Any] = Depends(require_admin),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AdminUserItem]:
    if not ObjectId.is_valid(user_id):
        raise AppError(
            code=ErrorCode.NOT_FOUND_USER,
            message="User account not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    target_oid = ObjectId(user_id)
    if target_oid == admin_user["_id"] and (payload.is_active is False or payload.role == "traveler"):
        raise AppError(
            code=ErrorCode.VALID_SCHEMA_ERROR,
            message="Administrators cannot deactivate or demote their own active session account.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    updates = payload.model_dump(exclude_none=True, by_alias=False)
    if updates:
        updates["updated_at"] = datetime.now(timezone.utc)
        res = await db["users"].update_one({"_id": target_oid}, {"$set": updates})
        if res.matched_count == 0:
            raise AppError(
                code=ErrorCode.NOT_FOUND_USER,
                message="User account not found.",
                status_code=status.HTTP_404_NOT_FOUND,
            )

    u = await db["users"].find_one({"_id": target_oid})
    assert u is not None
    return SuccessEnvelope(
        data=AdminUserItem(
            id=str(u["_id"]),
            email=u["email"],
            first_name=u.get("first_name", ""),
            last_name=u.get("last_name", ""),
            role=u.get("role", "traveler"),
            is_active=u.get("is_active", True),
            oauth_providers=[p.get("provider", "") for p in u.get("oauth_providers", [])],
            created_at=u.get("created_at") or datetime.now(timezone.utc),
        ),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


async def _refresh_ml_catalog(request: Request, db: AsyncDatabase[dict[str, Any]]) -> None:
    docs = await db["destinations"].find({}).to_list(length=500)
    await anyio.to_thread.run_sync(request.app.state.ml_engine.fit_catalog, docs)


@router.post(
    "/admin/destinations",
    status_code=status.HTTP_201_CREATED,
    response_model=SuccessEnvelope[DestinationDetail],
    dependencies=[Depends(require_admin), Depends(require_csrf)],
    summary="Add a curated destination and refresh the TF-IDF recommendation index",
)
async def create_destination_admin(
    payload: AdminDestinationUpsertRequest,
    request: Request,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[DestinationDetail]:
    validated = DestinationDocument(
        **payload.model_dump(by_alias=False),
        data_source="stored_db",
        updated_at=datetime.now(timezone.utc),
    ).model_dump(by_alias=True, exclude_none=True)

    try:
        res = await db["destinations"].insert_one(validated)
    except DuplicateKeyError as exc:
        raise AppError(
            code=ErrorCode.CONFLICT_RESOURCE,
            message=f"Destination with slug '{payload.slug}' already exists.",
            status_code=status.HTTP_409_CONFLICT,
        ) from exc

    await _refresh_ml_catalog(request, db)
    created = await db["destinations"].find_one({"_id": res.inserted_id})
    assert created is not None
    return SuccessEnvelope(
        data=serialize_destination_detail(created),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.patch(
    "/admin/destinations/{slug_or_id}",
    response_model=SuccessEnvelope[DestinationDetail],
    dependencies=[Depends(require_admin), Depends(require_csrf)],
    summary="Update an existing curated destination and refresh TF-IDF index",
)
async def update_destination_admin(
    slug_or_id: str,
    payload: AdminDestinationPatchRequest,
    request: Request,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[DestinationDetail]:
    existing = await find_destination_by_slug_or_id(slug_or_id, db)
    updates = payload.model_dump(exclude_none=True, by_alias=False)
    if updates:
        updates["updated_at"] = datetime.now(timezone.utc)
        await db["destinations"].update_one({"_id": existing["_id"]}, {"$set": updates})
        await _refresh_ml_catalog(request, db)

    refreshed = await db["destinations"].find_one({"_id": existing["_id"]})
    assert refreshed is not None
    return SuccessEnvelope(
        data=serialize_destination_detail(refreshed),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.delete(
    "/admin/destinations/{slug_or_id}",
    response_model=SuccessEnvelope[AuthStatusResponse],
    dependencies=[Depends(require_admin), Depends(require_csrf)],
    summary="Delete a curated destination and refresh TF-IDF index",
)
async def delete_destination_admin(
    slug_or_id: str,
    request: Request,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthStatusResponse]:
    existing = await find_destination_by_slug_or_id(slug_or_id, db)
    await db["attractions"].delete_many({"dest_id": existing["_id"]})
    await db["destinations"].delete_one({"_id": existing["_id"]})
    await _refresh_ml_catalog(request, db)
    return SuccessEnvelope(
        data=AuthStatusResponse(status="deleted"),
        meta=ResponseMeta(request_id=request.state.request_id),
    )
