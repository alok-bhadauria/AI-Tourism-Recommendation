"""Trip lifecycle CRUD and sharing routes."""

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, status
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user, require_csrf
from app.auth.schemas import AuthStatusResponse
from app.core.exceptions import AppError, ErrorCode
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.trips.schemas import (
    SharedTripPublicView,
    ShareTripResponse,
    TripCreateRequest,
    TripDetailResponse,
    TripListResponse,
    TripResponse,
    TripUpdateRequest,
)
from app.trips.service import (
    create_trip_record,
    generate_trip_share_token,
    get_owned_trip,
    serialize_package_doc,
    serialize_trip,
)

router = APIRouter()


@router.get(
    "/trips",
    response_model=SuccessEnvelope[TripListResponse],
    summary="List authenticated traveler's trips",
)
async def list_user_trips(
    request: Request,
    status_filter: str | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1, le=100),
    limit: int = Query(default=20, ge=1, le=50),
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[TripListResponse]:
    filters: dict[str, Any] = {"user_id": user["_id"]}
    if status_filter in ("draft", "generated", "saved", "completed", "archived"):
        filters["status"] = status_filter
    skip = (page - 1) * limit
    total = await db["trips"].count_documents(filters)
    docs = await db["trips"].find(filters).sort("updated_at", -1).skip(skip).limit(limit).to_list(length=limit)
    items = [await serialize_trip(d, db) for d in docs]
    return SuccessEnvelope(
        data=TripListResponse(items=items, total=total, page=page, limit=limit),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/trips",
    status_code=status.HTTP_201_CREATED,
    response_model=SuccessEnvelope[TripResponse],
    dependencies=[Depends(require_csrf)],
    summary="Create a new trip shell for a chosen destination",
)
async def create_trip(
    payload: TripCreateRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[TripResponse]:
    created = await create_trip_record(
        dest_id_or_slug=payload.dest_id,
        title=payload.title,
        origin_location=payload.origin_location,
        start_date=payload.start_date,
        duration_days=payload.duration_days,
        currency_code=payload.currency_code,
        budget_limit=payload.budget_limit,
        budget_tier=payload.budget_tier,
        travel_style=payload.travel_style,
        traveler_type=payload.traveler_type,
        group_size=payload.group_size,
        waypoints=payload.waypoints,
        preferred_transport_modes=payload.preferred_transport_modes,
        user=user,
        db=db,
    )
    return SuccessEnvelope(
        data=await serialize_trip(created, db),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.get(
    "/trips/shared/{share_token}",
    response_model=SuccessEnvelope[SharedTripPublicView],
    summary="Read-only shared trip view stripping private user PII",
)
async def get_shared_trip(
    share_token: str,
    request: Request,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[SharedTripPublicView]:
    trip = await db["trips"].find_one({"share_token": share_token.strip()})
    if not trip:
        raise AppError(
            code=ErrorCode.NOT_FOUND_SHARE_TOKEN,
            message="Shared trip link is invalid or has expired.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    dest = await db["destinations"].find_one({"_id": trip["dest_id"]})
    if dest is None:
        dest = await db["researched_destinations"].find_one({"_id": trip["dest_id"]})
    pkg = await db["saved_itineraries"].find_one({"trip_id": trip["_id"]})
    return SuccessEnvelope(
        data=SharedTripPublicView(
            title=trip["title"],
            destination_name=dest["name"] if dest else "Destination",
            country=dest["country"] if dest else "",
            duration_days=trip["duration_days"],
            currency_code=trip.get("currency_code", "USD"),
            travel_style=trip.get("travel_style", "balanced"),
            package=serialize_package_doc(pkg) or {},
        ),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.get(
    "/trips/{trip_id}",
    response_model=SuccessEnvelope[TripDetailResponse],
    summary="Retrieve an owned trip and its Trip Knowledge Package",
)
async def get_trip_detail(
    trip_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[TripDetailResponse]:
    trip = await get_owned_trip(trip_id, user["_id"], db)
    pkg = await db["saved_itineraries"].find_one({"trip_id": trip["_id"]})
    return SuccessEnvelope(
        data=TripDetailResponse(
            trip=await serialize_trip(trip, db),
            package=serialize_package_doc(pkg),
        ),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.patch(
    "/trips/{trip_id}",
    response_model=SuccessEnvelope[TripResponse],
    dependencies=[Depends(require_csrf)],
    summary="Update trip metadata or status",
)
async def update_trip(
    trip_id: str,
    payload: TripUpdateRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[TripResponse]:
    trip = await get_owned_trip(trip_id, user["_id"], db)
    updates = payload.model_dump(exclude_none=True, by_alias=False)
    if updates:
        updates["updated_at"] = datetime.now(timezone.utc)
        await db["trips"].update_one({"_id": trip["_id"]}, {"$set": updates})
    refreshed = await db["trips"].find_one({"_id": trip["_id"]})
    assert refreshed is not None
    return SuccessEnvelope(
        data=await serialize_trip(refreshed, db),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.delete(
    "/trips/{trip_id}",
    response_model=SuccessEnvelope[AuthStatusResponse],
    dependencies=[Depends(require_csrf)],
    summary="Delete an owned trip and its associated Trip Knowledge Package",
)
async def delete_trip(
    trip_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthStatusResponse]:
    trip = await get_owned_trip(trip_id, user["_id"], db)
    await db["saved_itineraries"].delete_one({"trip_id": trip["_id"]})
    await db["trips"].delete_one({"_id": trip["_id"]})
    return SuccessEnvelope(
        data=AuthStatusResponse(status="deleted"),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/trips/{trip_id}/share",
    response_model=SuccessEnvelope[ShareTripResponse],
    dependencies=[Depends(require_csrf)],
    summary="Generate or rotate a read-only shareToken link for an owned trip",
)
async def share_trip(
    trip_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[ShareTripResponse]:
    trip = await get_owned_trip(trip_id, user["_id"], db)
    token = await generate_trip_share_token(trip, db)
    frontend_base = request.app.state.settings.FRONTEND_BASE_URL.rstrip("/")
    return SuccessEnvelope(
        data=ShareTripResponse(share_token=token, share_url=f"{frontend_base}/trips/shared/{token}"),
        meta=ResponseMeta(request_id=request.state.request_id),
    )
