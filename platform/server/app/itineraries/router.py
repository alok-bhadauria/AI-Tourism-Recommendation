"""Trip Knowledge Package generation, regeneration, and manual edit routes."""

import asyncio
import secrets
from datetime import datetime, timezone
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import JSONResponse
from pymongo.asynchronous.database import AsyncDatabase

from app.agents.nodes import AgentRuntimeDeps
from app.auth.dependencies import (
    enforce_user_ai_rate_limit,
    get_current_user,
    require_csrf,
)
from app.auth.schemas import AuthStatusResponse
from app.core.exceptions import AppError, ErrorCode, build_error_payload
from app.core.responses import ResponseMeta, SuccessEnvelope, camelize_dict_keys
from app.database.client import get_database
from app.itineraries.schemas import (
    CustomMarkerCreateRequest,
    CustomMarkerPatchRequest,
    PackingTemplateCreateRequest,
    PatchItineraryRequest,
    RegenerateDayRequest,
    RegenerateSectionRequest,
)
from app.itineraries.service import (
    _get_owned_itinerary,
    generate_full_package,
    patch_itinerary_package,
    regenerate_package_section,
    regenerate_single_day,
)
from app.trips.service import serialize_package_doc

router = APIRouter()


def _build_deps(request: Request, db: AsyncDatabase[dict[str, Any]]) -> AgentRuntimeDeps:
    return AgentRuntimeDeps(
        db=db,
        ml_engine=request.app.state.ml_engine,
        openrouter=request.app.state.openrouter,
        weather_service=request.app.state.weather_service,
        osm_service=request.app.state.osm_service,
        cancel_check=request.is_disconnected,
    )


def _cancelled_response(request_id: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=499,
        content=build_error_payload(
            code=ErrorCode.AI_REQUEST_CANCELLED,
            message=message,
            request_id=request_id,
        ),
    )


@router.post(
    "/trips/{trip_id}/generate",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_csrf)],
    summary="Generate and deterministically validate the complete Trip Knowledge Package",
)
async def generate_trip_package_endpoint(
    trip_id: str,
    request: Request,
    payload: RegenerateSectionRequest | None = None,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]] | JSONResponse:
    enforce_user_ai_rate_limit(request, user, "full_package")
    telemetry = getattr(request.app.state, "telemetry", None)
    try:
        package = await generate_full_package(
            trip_id=trip_id,
            request_id=request.state.request_id,
            user=user,
            deps=_build_deps(request, db),
            instructions=payload.instructions if payload else None,
        )
        if telemetry:
            telemetry.record_ai_outcome("full_package", "successful")
        return SuccessEnvelope(
            data=package,
            meta=ResponseMeta(
                request_id=request.state.request_id,
                freshness_meta=package.get("freshnessMeta"),
            ),
        )
    except asyncio.CancelledError:
        if telemetry:
            telemetry.record_ai_outcome("full_package", "cancelled")
        return _cancelled_response(
            request.state.request_id,
            "Trip plan generation was cancelled before saving.",
        )


@router.post(
    "/itineraries/{itinerary_id}/sections/{section_key}/regenerate",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_csrf)],
    summary="Regenerate a single Trip Knowledge Package section and reconcile validation/budget",
)
async def regenerate_section_endpoint(
    itinerary_id: str,
    section_key: str,
    request: Request,
    payload: RegenerateSectionRequest | None = None,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]] | JSONResponse:
    enforce_user_ai_rate_limit(request, user, "regenerate_section")
    telemetry = getattr(request.app.state, "telemetry", None)
    try:
        package = await regenerate_package_section(
            itinerary_id=itinerary_id,
            section_key=section_key,
            request_id=request.state.request_id,
            user=user,
            deps=_build_deps(request, db),
            instructions=payload.instructions if payload else None,
        )
        if telemetry:
            telemetry.record_ai_outcome("regenerate_section", "successful")
        return SuccessEnvelope(
            data=package,
            meta=ResponseMeta(
                request_id=request.state.request_id,
                freshness_meta=package.get("freshnessMeta"),
            ),
        )
    except asyncio.CancelledError:
        if telemetry:
            telemetry.record_ai_outcome("regenerate_section", "cancelled")
        return _cancelled_response(
            request.state.request_id,
            f"Regeneration of '{section_key}' was cancelled without modifying your saved trip.",
        )


@router.post(
    "/itineraries/{itinerary_id}/regenerate-day",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_csrf)],
    summary="Regenerate a single day while keeping remaining days intact",
)
async def regenerate_day_endpoint(
    itinerary_id: str,
    payload: RegenerateDayRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]] | JSONResponse:
    enforce_user_ai_rate_limit(request, user, "regenerate_day")
    telemetry = getattr(request.app.state, "telemetry", None)
    try:
        package = await regenerate_single_day(
            itinerary_id=itinerary_id,
            day_number=payload.day_number,
            request_id=request.state.request_id,
            user=user,
            deps=_build_deps(request, db),
            instructions=payload.instructions,
        )
        if telemetry:
            telemetry.record_ai_outcome("regenerate_day", "successful")
        return SuccessEnvelope(
            data=package,
            meta=ResponseMeta(
                request_id=request.state.request_id,
                freshness_meta=package.get("freshnessMeta"),
            ),
        )
    except asyncio.CancelledError:
        if telemetry:
            telemetry.record_ai_outcome("regenerate_day", "cancelled")
        return _cancelled_response(
            request.state.request_id,
            f"Day {payload.day_number} regeneration was cancelled before saving.",
        )


@router.patch(
    "/itineraries/{itinerary_id}",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_csrf)],
    summary="Update day plans, toggle backpack checklist items, or override verified budget entries",
)
async def patch_itinerary_endpoint(
    itinerary_id: str,
    payload: PatchItineraryRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]]:
    package = await patch_itinerary_package(
        itinerary_id=itinerary_id,
        user=user,
        db=db,
        day_plans=payload.day_plans,
        backpack_updates=payload.backpack_updates,
        budget_overrides=payload.budget_overrides,
        custom_markers=payload.custom_markers,
        group_size=payload.group_size,
    )
    return SuccessEnvelope(
        data=package,
        meta=ResponseMeta(
            request_id=request.state.request_id,
            freshness_meta=package.get("freshnessMeta"),
        ),
    )


@router.post(
    "/itineraries/{itinerary_id}/markers",
    status_code=status.HTTP_201_CREATED,
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_csrf)],
    summary="Add a user-defined custom marker/note pin onto the trip's interactive map",
)
async def add_custom_marker(
    itinerary_id: str,
    payload: CustomMarkerCreateRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]]:
    _trip, pkg = await _get_owned_itinerary(itinerary_id, user["_id"], db)
    lon, lat = payload.coords
    if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
        raise AppError(
            code=ErrorCode.VALID_SCHEMA_ERROR,
            message="Marker coordinates are outside valid geographic bounds.",
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        )
    marker = {
        "id": f"m_{secrets.token_hex(5)}",
        "name": payload.name,
        "category": payload.category or "custom_user",
        "note": payload.note,
        "coords": [float(lon), float(lat)],
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    markers = [*list(pkg.get("custom_markers", []))[-99:], marker]
    now = datetime.now(timezone.utc)
    await db["saved_itineraries"].update_one(
        {"_id": pkg["_id"]},
        {"$set": {"custom_markers": markers, "updated_at": now}},
    )
    refreshed = await db["saved_itineraries"].find_one({"_id": pkg["_id"]})
    return SuccessEnvelope(
        data=serialize_package_doc(refreshed) or {},
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.patch(
    "/itineraries/{itinerary_id}/markers/{marker_id}",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_csrf)],
    summary="Edit a custom user map marker",
)
async def update_custom_marker(
    itinerary_id: str,
    marker_id: str,
    payload: CustomMarkerPatchRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]]:
    _trip, pkg = await _get_owned_itinerary(itinerary_id, user["_id"], db)
    markers = list(pkg.get("custom_markers", []))
    found = False
    for m in markers:
        if m.get("id") == marker_id:
            if payload.name is not None:
                m["name"] = payload.name
            if payload.category is not None:
                m["category"] = payload.category
            if payload.note is not None:
                m["note"] = payload.note
            found = True
            break
    if not found:
        raise AppError(
            code=ErrorCode.NOT_FOUND_TRIP,
            message="Custom marker was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    now = datetime.now(timezone.utc)
    await db["saved_itineraries"].update_one(
        {"_id": pkg["_id"]},
        {"$set": {"custom_markers": markers, "updated_at": now}},
    )
    refreshed = await db["saved_itineraries"].find_one({"_id": pkg["_id"]})
    return SuccessEnvelope(
        data=serialize_package_doc(refreshed) or {},
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.delete(
    "/itineraries/{itinerary_id}/markers/{marker_id}",
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_csrf)],
    summary="Remove a custom user map marker",
)
async def delete_custom_marker(
    itinerary_id: str,
    marker_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]]:
    _trip, pkg = await _get_owned_itinerary(itinerary_id, user["_id"], db)
    markers = [m for m in pkg.get("custom_markers", []) if m.get("id") != marker_id]
    now = datetime.now(timezone.utc)
    await db["saved_itineraries"].update_one(
        {"_id": pkg["_id"]},
        {"$set": {"custom_markers": markers, "updated_at": now}},
    )
    refreshed = await db["saved_itineraries"].find_one({"_id": pkg["_id"]})
    return SuccessEnvelope(
        data=serialize_package_doc(refreshed) or {},
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.get(
    "/packing-templates",
    response_model=SuccessEnvelope[list[dict[str, Any]]],
    summary="List reusable packing templates saved by the current traveler",
)
async def list_packing_templates(
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[list[dict[str, Any]]]:
    docs = await db["packing_templates"].find({"user_id": user["_id"]}).sort("updated_at", -1).to_list(length=30)
    items = [
        {
            "id": str(d["_id"]),
            "name": d["name"],
            "travelerType": d.get("traveler_type", "solo_backpacker"),
            "description": d.get("description", ""),
            "categories": camelize_dict_keys(d.get("categories", {})),
            "updatedAt": d["updated_at"].isoformat() if isinstance(d.get("updated_at"), datetime) else d.get("updated_at"),
        }
        for d in docs
    ]
    return SuccessEnvelope(data=items, meta=ResponseMeta(request_id=request.state.request_id))


@router.post(
    "/packing-templates",
    status_code=status.HTTP_201_CREATED,
    response_model=SuccessEnvelope[dict[str, Any]],
    dependencies=[Depends(require_csrf)],
    summary="Save a reusable 9-category packing list template",
)
async def create_packing_template(
    payload: PackingTemplateCreateRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[dict[str, Any]]:
    now = datetime.now(timezone.utc)
    doc = {
        "user_id": user["_id"],
        "name": payload.name,
        "traveler_type": payload.traveler_type,
        "description": payload.description,
        "categories": payload.categories,
        "created_at": now,
        "updated_at": now,
    }
    res = await db["packing_templates"].insert_one(doc)
    return SuccessEnvelope(
        data={
            "id": str(res.inserted_id),
            "name": doc["name"],
            "travelerType": doc["traveler_type"],
            "description": doc["description"],
            "categories": camelize_dict_keys(doc["categories"]),
            "updatedAt": now.isoformat(),
        },
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.delete(
    "/packing-templates/{template_id}",
    response_model=SuccessEnvelope[AuthStatusResponse],
    dependencies=[Depends(require_csrf)],
    summary="Delete a saved packing template",
)
async def delete_packing_template(
    template_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthStatusResponse]:
    if not ObjectId.is_valid(template_id):
        raise AppError(
            code=ErrorCode.NOT_FOUND_TRIP,
            message="Packing template was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    await db["packing_templates"].delete_one({"_id": ObjectId(template_id), "user_id": user["_id"]})
    return SuccessEnvelope(
        data=AuthStatusResponse(status="deleted"),
        meta=ResponseMeta(request_id=request.state.request_id),
    )
