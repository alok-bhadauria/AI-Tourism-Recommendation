"""Idempotent loader populating MongoDB Atlas from platform/assets/seed_destinations.json."""

import json
import logging
from datetime import datetime, timezone
from typing import Any

from pymongo.asynchronous.database import AsyncDatabase

from app.core.config import REPO_ROOT
from app.database.models import AttractionDocument, DestinationDocument, GeoJSONPoint

logger = logging.getLogger(__name__)

SEED_FILE_PATH = REPO_ROOT / "platform" / "assets" / "seed_destinations.json"

_MONTH_TO_SEASON = {
    1: "winter",
    2: "winter",
    3: "spring",
    4: "spring",
    5: "spring",
    6: "monsoon",
    7: "monsoon",
    8: "monsoon",
    9: "autumn",
    10: "autumn",
    11: "autumn",
    12: "winter",
}


def _expand_monthly_climate(summary: dict[str, list[Any]]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for month in range(1, 13):
        season_key = _MONTH_TO_SEASON[month]
        low, high, precip = summary.get(season_key, [10, 22, "moderate"])
        rows.append(
            {
                "month": month,
                "avg_low_c": float(low),
                "avg_high_c": float(high),
                "precip_level": precip,
            }
        )
    return rows


async def seed_curated_catalog(db: AsyncDatabase[dict[str, Any]], *, force: bool = False) -> dict[str, int]:
    """Seed curated global/regional destinations and baseline attractions idempotently."""
    existing_count = await db["destinations"].count_documents({})
    if existing_count > 0 and not force:
        return {"destinationsSeeded": 0, "attractionsSeeded": 0, "totalDestinations": existing_count}

    raw = json.loads(SEED_FILE_PATH.read_text(encoding="utf-8"))
    verified_at = datetime.fromisoformat(raw["verifiedAsOf"].replace("Z", "+00:00"))
    dest_inserted = 0
    attr_inserted = 0

    for item in raw.get("destinations", []):
        seed_pois = item.get("seed_pois", [])
        climate_summary = item.get("climate_summary", {})
        dest_payload = {
            "slug": item["slug"],
            "name": item["name"],
            "country": item["country"],
            "region_type": item["region_type"],
            "summary": item["summary"],
            "tags": item.get("tags", []),
            "terrain_tags": item.get("terrain_tags", []),
            "difficulty_level": item.get("difficulty_level", "moderate"),
            "elevation_range_m": item.get("elevation_range_m", {"min": 0, "max": 0}),
            "recommended_days_range": item.get("recommended_days_range", {"min": 3, "max": 7}),
            "geo_coords": item["geo_coords"],
            "route_waypoints": item.get("route_waypoints", []),
            "best_seasons": item.get("best_seasons", []),
            "monthly_climate": _expand_monthly_climate(climate_summary),
            "baseline_daily_costs": item.get("baseline_daily_costs", {}),
            "connectivity_profile": item.get("connectivity_profile", {}),
            "permit_requirements": [
                {**p, "verified_as_of": verified_at} for p in item.get("permit_requirements", [])
            ],
            "popularity_score": item.get("popularity_score", 0.5),
            "data_source": "stored_db",
            "updated_at": verified_at,
        }
        validated_dest = DestinationDocument(**dest_payload).model_dump(by_alias=True, exclude_none=True)

        existing = await db["destinations"].find_one({"slug": validated_dest["slug"]})
        if existing is None:
            res = await db["destinations"].insert_one(validated_dest)
            dest_id = res.inserted_id
            dest_inserted += 1
        else:
            dest_id = existing["_id"]
            if force:
                await db["destinations"].update_one({"_id": dest_id}, {"$set": validated_dest})

        for poi in seed_pois:
            poi_doc = AttractionDocument(
                dest_id=str(dest_id),
                poi_type=poi["poi_type"],
                name=poi["name"],
                category_tags=poi.get("category_tags", []),
                geo_coords=GeoJSONPoint(coordinates=tuple(poi["coords"])),
                elevation_m=poi.get("elevation_m"),
                estimated_cost=poi.get("estimated_cost", 0.0),
                currency_code=poi.get("currency_code", "USD"),
                avg_visit_hours=poi.get("avg_visit_hours"),
                indoor_flag=poi.get("indoor_flag", False),
                data_source="stored_db",
                fetched_at=datetime.now(timezone.utc),
            ).model_dump(by_alias=True, exclude_none=True)
            poi_doc["dest_id"] = dest_id
            already = await db["attractions"].find_one({"dest_id": dest_id, "name": poi["name"]})
            if already is None:
                await db["attractions"].insert_one(poi_doc)
                attr_inserted += 1

    total = await db["destinations"].count_documents({})
    logger.info("Catalog seed complete (%d inserted, %d total).", dest_inserted, total)
    return {
        "destinationsSeeded": dest_inserted,
        "attractionsSeeded": attr_inserted,
        "totalDestinations": total,
    }
