"""Service orchestration for Trip Knowledge Package generation, regeneration, and manual edits."""

import secrets
from datetime import datetime, timezone
from typing import Any

from bson import ObjectId
from fastapi import status
from pymongo.asynchronous.database import AsyncDatabase

from app.agents.graph import build_travel_graph
from app.agents.nodes import AgentRuntimeDeps
from app.core.exceptions import AppError, ErrorCode
from app.itineraries.builders import recalculate_budget_totals
from app.itineraries.validator import validate_trip_package
from app.trips.service import get_owned_trip, serialize_package_doc

_BUCKET_ALIAS_MAP = {
    # New 9-category schema
    "essentialDocuments": "essential_documents",
    "essential_documents": "essential_documents",
    "clothing": "clothing",
    "footwear": "footwear",
    "personalCare": "personal_care",
    "personal_care": "personal_care",
    "electronics": "electronics",
    "firstAidMedication": "first_aid_medication",
    "first_aid_medication": "first_aid_medication",
    "trekkingAdventure": "trekking_adventure",
    "trekking_adventure": "trekking_adventure",
    "destinationSpecific": "destination_specific",
    "destination_specific": "destination_specific",
    "optionalConvenience": "optional_convenience",
    "optional_convenience": "optional_convenience",
    # Legacy 5-bucket aliases mapped cleanly
    "mustCarry": "clothing",
    "must_carry": "clothing",
    "recommended": "personal_care",
    "optional": "optional_convenience",
    "destinationSpecificEquipment": "trekking_adventure",
    "destination_specific_equipment": "trekking_adventure",
    "documentsPermitsEssentials": "essential_documents",
    "documents_permits_essentials": "essential_documents",
}

_BUDGET_CAT_ALIAS_MAP = {
    "airfare": "airfare",
    "trainTickets": "train_tickets",
    "train_tickets": "train_tickets",
    "roadTransport": "road_transport",
    "road_transport": "road_transport",
    "intlDomesticTransport": "airfare",
    "intl_domestic_transport": "airfare",
    "localTransfers": "local_transfers",
    "local_transfers": "local_transfers",
    "accommodation": "accommodation",
    "foodCuisine": "food_cuisine",
    "food_cuisine": "food_cuisine",
    "activitiesAttractions": "activities_attractions",
    "activities_attractions": "activities_attractions",
    "permitsFees": "permits_fees",
    "permits_fees": "permits_fees",
    "permitsActivities": "activities_attractions",
    "permits_activities": "activities_attractions",
    "equipmentMisc": "equipment_misc",
    "equipment_misc": "equipment_misc",
    "emergencyContingency": "emergency_contingency",
    "emergency_contingency": "emergency_contingency",
}

VALID_SECTION_KEYS: frozenset[str] = frozenset(
    {"overview", "connectivity", "dayPlans", "backpack", "budget", "localPois", "weatherContext"}
)


async def _get_owned_itinerary(
    itinerary_id: str,
    user_id: ObjectId,
    db: AsyncDatabase[dict[str, Any]],
) -> tuple[dict[str, Any], dict[str, Any]]:
    if not ObjectId.is_valid(itinerary_id):
        raise AppError(
            code=ErrorCode.NOT_FOUND_TRIP,
            message="Itinerary package was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    pkg = await db["saved_itineraries"].find_one({"_id": ObjectId(itinerary_id)})
    if not pkg:
        raise AppError(
            code=ErrorCode.NOT_FOUND_TRIP,
            message="Itinerary package was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    trip = await db["trips"].find_one({"_id": pkg["trip_id"], "user_id": user_id})
    if not trip:
        raise AppError(
            code=ErrorCode.NOT_FOUND_TRIP,
            message="Itinerary package was not found or access is denied.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return trip, pkg


async def _invoke_package_graph(
    *,
    mode: str,
    request_id: str,
    user: dict[str, Any],
    trip: dict[str, Any],
    existing_pkg: dict[str, Any] | None,
    deps: AgentRuntimeDeps,
    target_section: str | None = None,
    target_day: int | None = None,
    instructions: str | None = None,
) -> dict[str, Any]:
    dest = await deps.db["destinations"].find_one({"_id": trip["dest_id"]})
    if not dest:
        dest = await deps.db["researched_destinations"].find_one({"_id": trip["dest_id"]})
    if not dest:
        raise AppError(
            code=ErrorCode.NOT_FOUND_DESTINATION,
            message="Linked destination for this trip no longer exists.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    saved_prefs = await deps.db["user_preferences"].find_one({"user_id": user["_id"]})
    explicit_filters = {
        "currency_code": trip.get("currency_code", "USD"),
        "default_duration_days": trip["duration_days"],
        "max_budget": trip.get("budget_limit"),
        "budget_tier": trip.get("budget_tier"),
        "travel_style": trip.get("travel_style", "balanced"),
        "traveler_type": trip.get("traveler_type", "solo_backpacker"),
        "group_size": trip.get("group_size", 1),
    }

    graph = build_travel_graph(deps)
    result = await graph.ainvoke(
        {
            "request_id": request_id,
            "mode": mode,
            "user_id": str(user["_id"]),
            "trip": trip,
            "selected_destination": dest,
            "saved_preferences": saved_prefs,
            "explicit_filters": explicit_filters,
            "existing_package": existing_pkg,
            "target_section": target_section,
            "target_day_number": target_day,
            "instructions": instructions,
        }
    )

    draft = result.get("trip_package_draft")
    assert draft is not None
    await deps.raise_if_cancelled()

    now = datetime.now(timezone.utc)
    draft["updated_at"] = now

    store_payload = {
        "trip_id": trip["_id"],
        "overview": draft.get("overview", {}),
        "connectivity": draft.get("connectivity", {}),
        "route_segments": draft.get("route_segments", []),
        "custom_markers": draft.get("custom_markers", list(existing_pkg.get("custom_markers", []) if existing_pkg else [])),
        "day_plans": draft.get("day_plans", []),
        "backpack": draft.get("backpack", {}),
        "budget": draft.get("budget", {}),
        "local_pois_summary": draft.get("local_pois_summary", {}),
        "weather_context": draft.get("weather_context", {}),
        "freshness_meta": draft.get("freshness_meta", {}),
        "validation_status": draft.get("validation_status", "validated"),
        "validation_warnings": draft.get("validation_warnings", []),
        "updated_at": now,
    }
    await deps.db["saved_itineraries"].update_one(
        {"trip_id": trip["_id"]},
        {"$set": store_payload},
        upsert=True,
    )
    persisted = await deps.db["saved_itineraries"].find_one({"trip_id": trip["_id"]})
    assert persisted is not None

    grand_total = persisted.get("budget", {}).get("grand_total")
    next_status = "generated" if trip.get("status") == "draft" else trip.get("status", "generated")
    await deps.db["trips"].update_one(
        {"_id": trip["_id"]},
        {
            "$set": {
                "estimated_total_cost": grand_total,
                "status": next_status,
                "updated_at": now,
            }
        },
    )
    return serialize_package_doc(persisted) or {}


async def generate_full_package(
    *,
    trip_id: str,
    request_id: str,
    user: dict[str, Any],
    deps: AgentRuntimeDeps,
    instructions: str | None = None,
) -> dict[str, Any]:
    trip = await get_owned_trip(trip_id, user["_id"], deps.db)
    existing = await deps.db["saved_itineraries"].find_one({"trip_id": trip["_id"]})
    return await _invoke_package_graph(
        mode="full_package",
        request_id=request_id,
        user=user,
        trip=trip,
        existing_pkg=existing,
        deps=deps,
        instructions=instructions,
    )


async def regenerate_package_section(
    *,
    itinerary_id: str,
    section_key: str,
    request_id: str,
    user: dict[str, Any],
    deps: AgentRuntimeDeps,
    instructions: str | None = None,
) -> dict[str, Any]:
    if section_key not in VALID_SECTION_KEYS:
        raise AppError(
            code=ErrorCode.VALID_SCHEMA_ERROR,
            message=f"Unsupported section '{section_key}'.",
            status_code=status.HTTP_400_BAD_REQUEST,
            details={"allowedSections": sorted(VALID_SECTION_KEYS)},
        )
    trip, existing = await _get_owned_itinerary(itinerary_id, user["_id"], deps.db)
    return await _invoke_package_graph(
        mode="regenerate_section",
        request_id=request_id,
        user=user,
        trip=trip,
        existing_pkg=existing,
        deps=deps,
        target_section=section_key,
        instructions=instructions,
    )


async def regenerate_single_day(
    *,
    itinerary_id: str,
    day_number: int,
    request_id: str,
    user: dict[str, Any],
    deps: AgentRuntimeDeps,
    instructions: str | None = None,
) -> dict[str, Any]:
    trip, existing = await _get_owned_itinerary(itinerary_id, user["_id"], deps.db)
    if day_number < 1 or day_number > int(trip["duration_days"]):
        raise AppError(
            code=ErrorCode.VALID_SCHEMA_ERROR,
            message=f"dayNumber must be between 1 and {trip['duration_days']} for this trip.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        )
    return await _invoke_package_graph(
        mode="regenerate_day",
        request_id=request_id,
        user=user,
        trip=trip,
        existing_pkg=existing,
        deps=deps,
        target_day=day_number,
        instructions=instructions,
    )


async def patch_itinerary_package(
    *,
    itinerary_id: str,
    user: dict[str, Any],
    db: AsyncDatabase[dict[str, Any]],
    day_plans: list[dict[str, Any]] | None = None,
    backpack_updates: list[dict[str, Any]] | None = None,
    budget_overrides: list[dict[str, Any]] | None = None,
    custom_markers: list[dict[str, Any]] | None = None,
    group_size: int | None = None,
) -> dict[str, Any]:
    trip, pkg = await _get_owned_itinerary(itinerary_id, user["_id"], db)

    if day_plans is not None:
        pkg["day_plans"] = day_plans

    if custom_markers is not None:
        pkg["custom_markers"] = custom_markers[:100]

    if backpack_updates:
        backpack = pkg.get("backpack", {})
        # Migrate legacy keys inline before updating
        for old_k, new_k in (
            ("documents_permits_essentials", "essential_documents"),
            ("must_carry", "clothing"),
            ("recommended", "personal_care"),
            ("destination_specific_equipment", "trekking_adventure"),
            ("optional", "optional_convenience"),
        ):
            if old_k in backpack:
                backpack[new_k] = list(backpack.get(new_k) or []) + list(backpack.pop(old_k) or [])

        for upd in backpack_updates:
            bucket_key = _BUCKET_ALIAS_MAP.get(upd.get("bucket", ""))
            action = upd.get("action", "toggle")
            item_id = upd.get("id")
            if not bucket_key:
                continue
            bucket_list = backpack.setdefault(bucket_key, [])
            if action == "add":
                item_label = str(upd.get("item", "")).strip()[:160]
                if item_label:
                    bucket_list.append(
                        {
                            "id": f"usr_{secrets.token_hex(4)}",
                            "item": item_label,
                            "category_note": str(upd.get("categoryNote", upd.get("category_note", "")))[:200],
                            "checked": bool(upd.get("checked", False)),
                            "provenance": "stored_db",
                        }
                    )
            elif action == "edit" and item_id:
                for entry in bucket_list:
                    if entry.get("id") == item_id:
                        if upd.get("item"):
                            entry["item"] = str(upd["item"]).strip()[:160]
                        if "categoryNote" in upd or "category_note" in upd:
                            entry["category_note"] = str(upd.get("categoryNote", upd.get("category_note", "")))[:200]
                        if "checked" in upd:
                            entry["checked"] = bool(upd["checked"])
                        break
            elif action == "delete" and item_id:
                backpack[bucket_key] = [entry for entry in bucket_list if entry.get("id") != item_id]
            else:
                checked = bool(upd.get("checked", False))
                for entry in bucket_list:
                    if entry.get("id") == item_id:
                        entry["checked"] = checked
                        break
        pkg["backpack"] = backpack

    if group_size is not None:
        budget = pkg.get("budget", {})
        budget["group_size"] = max(1, int(group_size))
        pkg["budget"] = recalculate_budget_totals(budget, budget_limit=trip.get("budget_limit"))

    if budget_overrides:
        budget = pkg.get("budget", {})
        cats = budget.get("categories", {})
        for ov in budget_overrides:
            cat_key = _BUDGET_CAT_ALIAS_MAP.get(ov.get("categoryKey", ""))
            label = ov.get("label")
            amount = ov.get("amount")
            if cat_key and label and isinstance(amount, (int, float)) and amount >= 0:
                cat_list = cats.setdefault(cat_key, [])
                matched = False
                for entry in cat_list:
                    if entry.get("label") == label:
                        entry["amount"] = round(float(amount), 2)
                        entry["epistemic_status"] = "verified"
                        entry["note"] = "Verified / entered manually by traveler."
                        matched = True
                        break
                if not matched:
                    cat_list.append(
                        {
                            "label": str(label)[:120],
                            "amount": round(float(amount), 2),
                            "epistemic_status": "verified",
                            "note": "Verified / added manually by traveler.",
                        }
                    )
        pkg["budget"] = recalculate_budget_totals(budget, budget_limit=trip.get("budget_limit"))

    saved_prefs = await db["user_preferences"].find_one({"user_id": user["_id"]})
    exclusions = (saved_prefs or {}).get("exclusions", [])
    passed, violations, warnings = validate_trip_package(
        package=pkg,
        duration_days=int(trip["duration_days"]),
        budget_limit=trip.get("budget_limit"),
        exclusions=exclusions,
    )
    if not passed:
        pkg["validation_status"] = "adjusted_fallback"
        pkg["validation_warnings"] = list(dict.fromkeys([*warnings, *(v["message"] for v in violations)]))
    else:
        pkg["validation_status"] = "validated"
        pkg["validation_warnings"] = warnings

    now = datetime.now(timezone.utc)
    pkg["updated_at"] = now
    await db["saved_itineraries"].update_one(
        {"_id": pkg["_id"]},
        {
            "$set": {
                "day_plans": pkg["day_plans"],
                "backpack": pkg["backpack"],
                "budget": pkg["budget"],
                "custom_markers": pkg.get("custom_markers", []),
                "validation_status": pkg["validation_status"],
                "validation_warnings": pkg["validation_warnings"],
                "updated_at": now,
            }
        },
    )
    if group_size is not None:
        await db["trips"].update_one(
            {"_id": trip["_id"]},
            {"$set": {"group_size": max(1, int(group_size)), "updated_at": now}},
        )
    await db["trips"].update_one(
        {"_id": trip["_id"]},
        {"$set": {"estimated_total_cost": pkg["budget"].get("grand_total"), "updated_at": now}},
    )
    refreshed = await db["saved_itineraries"].find_one({"_id": pkg["_id"]})
    return serialize_package_doc(refreshed) or {}
