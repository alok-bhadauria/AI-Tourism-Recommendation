"""Destination discovery, detail, surprise-me, and comparison API routes."""

from typing import Any

from fastapi import APIRouter, Depends, Query, Request, Response
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import (
    get_optional_user,
    require_csrf,
    resolve_or_enforce_guest_quota,
)
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.destinations.schemas import (
    CompareDestinationsRequest,
    CompareDestinationsResponse,
    DestinationDetail,
    DestinationListResponse,
)
from app.destinations.service import (
    compare_destinations,
    find_destination_by_slug_or_id,
    list_destinations,
    pick_surprise_destination,
    serialize_destination_detail,
)

router = APIRouter()


@router.get(
    "/destinations",
    response_model=SuccessEnvelope[DestinationListResponse],
    summary="Browse, search, and filter curated destinations",
)
async def browse_destinations(
    request: Request,
    q: str | None = Query(default=None, max_length=100),
    country: str | None = Query(default=None, max_length=80),
    region_type: str | None = Query(default=None, alias="regionType"),
    difficulty: str | None = Query(default=None),
    budget_tier: str | None = Query(default=None, alias="budgetTier"),
    season: str | None = Query(default=None, max_length=30),
    tag: str | None = Query(default=None, max_length=40),
    page: int = Query(default=1, ge=1, le=100),
    limit: int = Query(default=20, ge=1, le=50),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[DestinationListResponse]:
    data = await list_destinations(
        db,
        q=q,
        country=country,
        region_type=region_type,
        difficulty=difficulty,
        budget_tier=budget_tier,
        season=season,
        tag=tag,
        page=page,
        limit=limit,
    )
    return SuccessEnvelope(data=data, meta=ResponseMeta(request_id=request.state.request_id))


@router.get(
    "/destinations/surprise",
    response_model=SuccessEnvelope[DestinationDetail],
    summary="Serendipitous Surprise-Me destination honoring user exclusions",
)
async def surprise_destination(
    request: Request,
    exclude_ids: list[str] | None = Query(default=None, alias="excludeIds"),
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[DestinationDetail]:
    exclusions: list[str] = []
    if user is not None:
        pref = await db["user_preferences"].find_one({"user_id": user["_id"]})
        if pref:
            exclusions = pref.get("exclusions", [])
    chosen = await pick_surprise_destination(db, exclusions=exclusions, exclude_ids=exclude_ids)
    return SuccessEnvelope(data=chosen, meta=ResponseMeta(request_id=request.state.request_id))


@router.get(
    "/destinations/{slug_or_id}",
    response_model=SuccessEnvelope[DestinationDetail],
    summary="Retrieve full destination metadata, climate baseline, connectivity, and permits",
)
async def get_destination_detail(
    slug_or_id: str,
    request: Request,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[DestinationDetail]:
    doc = await find_destination_by_slug_or_id(slug_or_id, db)
    return SuccessEnvelope(
        data=serialize_destination_detail(doc),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/destinations/compare",
    response_model=SuccessEnvelope[CompareDestinationsResponse],
    dependencies=[Depends(require_csrf)],
    summary="Compare 2-3 destinations side-by-side (guest quota-aware)",
)
async def compare_destinations_endpoint(
    payload: CompareDestinationsRequest,
    request: Request,
    response: Response,
    user: dict[str, Any] | None = Depends(get_optional_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[CompareDestinationsResponse]:
    actor = resolve_or_enforce_guest_quota(request, response, user, action="compare")
    items = await compare_destinations(
        payload.destination_ids,
        payload.currency_code,
        db,
        request.app.state.weather_service,
        request.app.state.osm_service,
    )
    return SuccessEnvelope(
        data=CompareDestinationsResponse(
            items=items,
            guest_quota_remaining=actor.guest_quota_remaining,
        ),
        meta=ResponseMeta(request_id=request.state.request_id),
    )
