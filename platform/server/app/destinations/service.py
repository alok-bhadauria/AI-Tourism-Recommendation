"""Destination catalog queries, surprise-me selection, and side-by-side comparison."""

import asyncio
import random
import re
from typing import Any

from bson import ObjectId
from fastapi import status
from pymongo.asynchronous.database import AsyncDatabase

from app.core.currency import convert_amount, normalize_currency
from app.core.exceptions import AppError, ErrorCode
from app.destinations.schemas import (
    ComparedDestinationItem,
    DestinationDetail,
    DestinationListResponse,
    DestinationSummary,
)
from app.integrations.osm import OSMService
from app.integrations.weather import WeatherService


def serialize_destination_summary(doc: dict[str, Any]) -> DestinationSummary:
    return DestinationSummary(
        id=str(doc["_id"]),
        slug=doc["slug"],
        name=doc["name"],
        country=doc["country"],
        region_type=doc["region_type"],
        summary=doc["summary"],
        tags=doc.get("tags", []),
        terrain_tags=doc.get("terrain_tags", []),
        difficulty_level=doc.get("difficulty_level", "moderate"),
        elevation_range_m=doc.get("elevation_range_m", {"min": 0, "max": 0}),
        recommended_days_range=doc.get("recommended_days_range", {"min": 2, "max": 7}),
        geo_coords=doc["geo_coords"],
        best_seasons=doc.get("best_seasons", []),
        baseline_daily_costs=doc.get("baseline_daily_costs", {}),
        popularity_score=float(doc.get("popularity_score", 0.5)),
        data_source=doc.get("data_source", "stored_db"),
    )


def serialize_destination_detail(doc: dict[str, Any]) -> DestinationDetail:
    summary = serialize_destination_summary(doc)
    return DestinationDetail(
        **summary.model_dump(by_alias=False),
        route_waypoints=doc.get("route_waypoints", []),
        monthly_climate=doc.get("monthly_climate", []),
        connectivity_profile=doc.get("connectivity_profile", {}),
        permit_requirements=doc.get("permit_requirements", []),
    )


async def find_destination_by_slug_or_id(
    slug_or_id: str,
    db: AsyncDatabase[dict[str, Any]],
) -> dict[str, Any]:
    cleaned = slug_or_id.strip()
    doc = None
    for coll_name in ("destinations", "researched_destinations"):
        if ObjectId.is_valid(cleaned):
            doc = await db[coll_name].find_one({"_id": ObjectId(cleaned)})
        if doc is None:
            doc = await db[coll_name].find_one({"slug": cleaned.lower()})
        if doc is not None:
            break
    if doc is None:
        raise AppError(
            code=ErrorCode.NOT_FOUND_DESTINATION,
            message=f"Destination '{cleaned}' was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
            recovery_hint="Browse /api/v1/destinations or run AI Discovery to research global cities.",
        )
    return doc


async def list_destinations(
    db: AsyncDatabase[dict[str, Any]],
    *,
    q: str | None = None,
    country: str | None = None,
    region_type: str | None = None,
    difficulty: str | None = None,
    budget_tier: str | None = None,
    season: str | None = None,
    tag: str | None = None,
    page: int = 1,
    limit: int = 20,
) -> DestinationListResponse:
    filters: dict[str, Any] = {}
    if q and q.strip():
        escaped = re.escape(q.strip()[:80])
        regex = {"$regex": escaped, "$options": "i"}
        filters["$or"] = [{"name": regex}, {"country": regex}, {"summary": regex}, {"tags": regex}]
    if country and country.strip():
        filters["country"] = {"$regex": re.escape(country.strip()[:60]), "$options": "i"}
    if region_type in ("city", "region", "trek_corridor", "island"):
        filters["region_type"] = region_type
    if difficulty in ("easy", "moderate", "challenging", "strenuous"):
        filters["difficulty_level"] = difficulty
    if season and season.strip():
        filters["best_seasons"] = season.strip().lower()
    if tag and tag.strip():
        filters["tags"] = tag.strip().lower()
    if budget_tier == "budget":
        filters["baseline_daily_costs.budget"] = {"$lte": 45.0}
    elif budget_tier == "moderate":
        filters["baseline_daily_costs.moderate"] = {"$lte": 130.0}

    skip = (page - 1) * limit
    total = await db["destinations"].count_documents(filters)
    docs = (
        await db["destinations"]
        .find(filters)
        .sort("popularity_score", -1)
        .skip(skip)
        .limit(limit)
        .to_list(length=limit)
    )
    return DestinationListResponse(
        items=[serialize_destination_summary(d) for d in docs],
        total=total,
        page=page,
        limit=limit,
    )


async def pick_surprise_destination(
    db: AsyncDatabase[dict[str, Any]],
    *,
    exclusions: list[str] | None = None,
    exclude_ids: list[str] | None = None,
) -> DestinationDetail:
    docs = await db["destinations"].find({}).to_list(length=200)
    if not docs:
        raise AppError(
            code=ErrorCode.NOT_FOUND_DESTINATION,
            message="No destinations are currently available in the catalog.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    excl_tags = {e.strip().lower() for e in (exclusions or []) if e.strip()}
    excl_slugs_ids = {x.strip().lower() for x in (exclude_ids or []) if x.strip()}

    pool = []
    for d in docs:
        if str(d["_id"]).lower() in excl_slugs_ids or d["slug"].lower() in excl_slugs_ids:
            continue
        d_tags = {t.lower() for t in d.get("tags", [])}
        if excl_tags and (excl_tags & d_tags):
            continue
        pool.append(d)

    chosen = random.choice(pool or docs)
    return serialize_destination_detail(chosen)


async def compare_destinations(
    destination_ids: list[str],
    currency_code: str,
    db: AsyncDatabase[dict[str, Any]],
    weather_service: WeatherService,
    osm_service: OSMService,
) -> list[ComparedDestinationItem]:
    docs = await asyncio.gather(*(find_destination_by_slug_or_id(did, db) for did in destination_ids))
    target_currency = normalize_currency(currency_code, "USD")

    async def _build_item(dest: dict[str, Any]) -> ComparedDestinationItem:
        weather, poi_res = await asyncio.gather(
            weather_service.get_weather_context(dest),
            osm_service.get_destination_pois(dest, db, limit=25, allow_live_overpass=False),
        )
        costs = dest.get("baseline_daily_costs", {})
        src_curr = normalize_currency(costs.get("currency_code"), "USD")
        converted = {
            tier: convert_amount(float(costs.get(tier, 50.0)), src_curr, target_currency).amount
            for tier in ("budget", "moderate", "luxury")
        }
        conn = dest.get("connectivity_profile", {})
        return ComparedDestinationItem(
            destination=serialize_destination_summary(dest),
            converted_daily_costs=converted,
            currency_code=target_currency,
            weather_summary=weather,
            poi_count=poi_res["totalReturned"],
            permit_count=len(dest.get("permit_requirements", [])),
            connectivity_summary={
                "intlAirportsCount": len(conn.get("intl_airports", [])),
                "domesticAirportsCount": len(conn.get("domestic_airports", [])),
                "railStationsCount": len(conn.get("rail_stations", [])),
                "nearestIntlAirport": (conn.get("intl_airports") or ["N/A"])[0],
            },
        )

    return await asyncio.gather(*(_build_item(doc) for doc in docs))
