"""Trip persistence, strict user_id ownership guards, and PII-stripped shared links."""

import secrets
from datetime import datetime, timezone
from typing import Any

from bson import ObjectId
from fastapi import status
from pymongo.asynchronous.database import AsyncDatabase

from app.core.exceptions import AppError, ErrorCode
from app.core.responses import camelize_dict_keys
from app.destinations.service import find_destination_by_slug_or_id
from app.trips.schemas import TripResponse


def serialize_package_doc(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    if doc is None:
        return None
    freshness = {}
    for k, v in doc.get("freshness_meta", {}).items():
        fetched = v.get("fetched_at")
        freshness[k] = {
            "source": v.get("source", "stored_db"),
            "fetchedAt": fetched.isoformat() if isinstance(fetched, datetime) else fetched,
            "note": v.get("note", ""),
        }
    raw_bp = camelize_dict_keys(doc.get("backpack", {}))
    # Upgrade legacy 5-key payloads seamlessly on read
    legacy_bp_map = {
        "documentsPermitsEssentials": "essentialDocuments",
        "mustCarry": "clothing",
        "recommended": "personalCare",
        "destinationSpecificEquipment": "trekkingAdventure",
        "optional": "optionalConvenience",
    }
    for old_k, new_k in legacy_bp_map.items():
        if old_k in raw_bp:
            old_val = raw_bp.pop(old_k) or []
            raw_bp[new_k] = list(raw_bp.get(new_k) or []) + list(old_val)

    return {
        "id": str(doc["_id"]),
        "tripId": str(doc["trip_id"]),
        "overview": camelize_dict_keys(doc.get("overview", {})),
        "connectivity": camelize_dict_keys(doc.get("connectivity", {})),
        "routeSegments": camelize_dict_keys(
            doc.get("route_segments") or doc.get("connectivity", {}).get("routeSegments", [])
        ),
        "customMarkers": camelize_dict_keys(doc.get("custom_markers", [])),
        "dayPlans": camelize_dict_keys(doc.get("day_plans", [])),
        "backpack": raw_bp,
        "budget": camelize_dict_keys(doc.get("budget", {})),
        "localPoisSummary": camelize_dict_keys(doc.get("local_pois_summary", {})),
        "weatherContext": camelize_dict_keys(doc.get("weather_context", {})),
        "freshnessMeta": freshness,
        "validationStatus": doc.get("validation_status", "validated"),
        "validationWarnings": doc.get("validation_warnings", []),
        "updatedAt": doc["updated_at"].isoformat()
        if isinstance(doc.get("updated_at"), datetime)
        else doc.get("updated_at"),
    }


async def serialize_trip(
    trip: dict[str, Any],
    db: AsyncDatabase[dict[str, Any]],
) -> TripResponse:
    dest = await db["destinations"].find_one({"_id": trip["dest_id"]})
    if dest is None:
        dest = await db["researched_destinations"].find_one({"_id": trip["dest_id"]})
    has_pkg = (await db["saved_itineraries"].count_documents({"trip_id": trip["_id"]}, limit=1)) > 0
    return TripResponse(
        id=str(trip["_id"]),
        dest_id=str(trip["dest_id"]),
        destination_name=dest["name"] if dest else "Destination",
        destination_slug=dest["slug"] if dest else "",
        destination_source=trip.get("destination_source") or (dest.get("data_source", "stored_db") if dest else "stored_db"),
        title=trip["title"],
        origin_location=trip.get("origin_location", ""),
        start_date=trip.get("start_date"),
        duration_days=trip["duration_days"],
        currency_code=trip.get("currency_code", "USD"),
        budget_limit=trip.get("budget_limit"),
        budget_tier=trip.get("budget_tier", "budget" if trip.get("traveler_type") in ("budget", "solo_backpacker") else "moderate"),
        estimated_total_cost=trip.get("estimated_total_cost"),
        travel_style=trip.get("travel_style", "balanced"),
        traveler_type=trip.get("traveler_type", "solo_backpacker"),
        group_size=int(trip.get("group_size", 1) or 1),
        waypoints=trip.get("waypoints", []),
        preferred_transport_modes=trip.get("preferred_transport_modes", ["air", "train", "road", "walking"]),
        status=trip.get("status", "draft"),
        share_token=trip.get("share_token"),
        has_package=has_pkg,
        created_at=trip["created_at"],
        updated_at=trip["updated_at"],
    )


async def get_owned_trip(
    trip_id: str,
    user_id: ObjectId,
    db: AsyncDatabase[dict[str, Any]],
) -> dict[str, Any]:
    if not ObjectId.is_valid(trip_id):
        raise AppError(
            code=ErrorCode.NOT_FOUND_TRIP,
            message="Trip was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    trip = await db["trips"].find_one({"_id": ObjectId(trip_id), "user_id": user_id})
    if trip is None:
        raise AppError(
            code=ErrorCode.NOT_FOUND_TRIP,
            message="Trip was not found or access is denied.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return trip


async def create_trip_record(
    *,
    dest_id_or_slug: str,
    title: str | None,
    origin_location: str,
    start_date: datetime | None,
    duration_days: int,
    currency_code: str,
    budget_limit: float | None,
    travel_style: str,
    user: dict[str, Any],
    db: AsyncDatabase[dict[str, Any]],
    budget_tier: str | None = None,
    traveler_type: str = "solo_backpacker",
    group_size: int = 1,
    waypoints: list[str] | None = None,
    preferred_transport_modes: list[str] | None = None,
) -> dict[str, Any]:
    dest = await find_destination_by_slug_or_id(dest_id_or_slug, db)
    resolved_tier = budget_tier
    if not resolved_tier:
        resolved_tier = (
            "luxury"
            if traveler_type == "luxury"
            else "budget"
            if traveler_type in ("budget", "solo_backpacker")
            else "moderate"
        )
    now = datetime.now(timezone.utc)
    doc = {
        "user_id": user["_id"],
        "dest_id": dest["_id"],
        "destination_source": dest.get("data_source", "stored_db")
        if dest.get("data_source") == "researched_api"
        else "stored_db",
        "title": title or f"{dest['name']} ({duration_days} Days)",
        "origin_location": origin_location or user.get("home_origin") or "",
        "start_date": start_date,
        "duration_days": duration_days,
        "currency_code": currency_code,
        "budget_limit": budget_limit,
        "budget_tier": resolved_tier,
        "estimated_total_cost": None,
        "travel_style": travel_style,
        "traveler_type": traveler_type or "solo_backpacker",
        "group_size": max(1, int(group_size or 1)),
        "waypoints": list(waypoints or []),
        "preferred_transport_modes": list(preferred_transport_modes or ["air", "train", "road", "walking"]),
        "status": "draft",
        "share_token": None,
        "created_at": now,
        "updated_at": now,
    }
    res = await db["trips"].insert_one(doc)
    created = await db["trips"].find_one({"_id": res.inserted_id})
    assert created is not None
    return created


async def generate_trip_share_token(
    trip: dict[str, Any],
    db: AsyncDatabase[dict[str, Any]],
) -> str:
    token = secrets.token_urlsafe(32)
    await db["trips"].update_one(
        {"_id": trip["_id"]},
        {"$set": {"share_token": token, "updated_at": datetime.now(timezone.utc)}},
    )
    return token
