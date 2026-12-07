"""Backend-proxied context endpoints (OpenWeatherMap + OpenStreetMap POIs)."""

from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from pymongo.asynchronous.database import AsyncDatabase

from app.core.currency import ensure_live_fx_rates
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.destinations.service import find_destination_by_slug_or_id
from app.integrations.osm import ALLOWED_POI_TYPES

router = APIRouter()


@router.get(
    "/context/fx-rates",
    response_model=SuccessEnvelope[dict[str, Any]],
    summary="Return cached live ECB FX rates (or baseline fallback) with conversion date and provenance",
)
async def get_fx_rates(
    request: Request,
    refresh: bool = Query(default=False),
) -> SuccessEnvelope[dict[str, Any]]:
    snapshot = await ensure_live_fx_rates(
        telemetry=getattr(request.app.state, "telemetry", None),
        force=refresh,
    )
    return SuccessEnvelope(
        data=snapshot,
        meta=ResponseMeta(
            request_id=request.state.request_id,
            freshness_meta={"fx": {"source": snapshot["source"], "fxAsOf": snapshot["fxAsOf"]}},
        ),
    )


@router.get(
    "/context/weather/{dest_id}",
    response_model=SuccessEnvelope[dict[str, Any]],
    summary="Fetch live or climate-baseline weather and altitude advisories for a destination",
)
async def get_destination_weather(
    dest_id: str,
    request: Request,
    start_date: datetime | None = Query(default=None, alias="startDate"),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]]:
    dest = await find_destination_by_slug_or_id(dest_id, db)
    weather = await request.app.state.weather_service.get_weather_context(
        dest,
        start_date=start_date,
    )
    return SuccessEnvelope(
        data=weather,
        meta=ResponseMeta(
            request_id=request.state.request_id,
            freshness_meta={"weather": {"source": weather["source"], "fetchedAt": weather["fetchedAt"]}},
        ),
    )


@router.get(
    "/context/pois/{dest_id}",
    response_model=SuccessEnvelope[dict[str, Any]],
    summary="Retrieve curated and TTL-cached OpenStreetMap local points of interest",
)
async def get_destination_pois(
    dest_id: str,
    request: Request,
    poi_type: str | None = Query(default=None, alias="poiType"),
    limit: int = Query(default=50, ge=1, le=100),
    live: bool = Query(default=True),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]]:
    dest = await find_destination_by_slug_or_id(dest_id, db)
    safe_type = poi_type if poi_type in ALLOWED_POI_TYPES else None
    result = await request.app.state.osm_service.get_destination_pois(
        dest,
        db,
        poi_type=safe_type,
        limit=limit,
        allow_live_overpass=live,
    )
    return SuccessEnvelope(
        data=result,
        meta=ResponseMeta(
            request_id=request.state.request_id,
            freshness_meta={"pois": {"source": result["freshnessSource"]}},
        ),
    )
