"""Preference management & NL preference parse API routes."""

import asyncio
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import (
    enforce_user_ai_rate_limit,
    get_current_user,
    require_csrf,
)
from app.core.exceptions import ErrorCode, build_error_payload
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.integrations.openrouter import OpenRouterGateway
from app.preferences.schemas import (
    PreferenceParseRequest,
    PreferenceParseResponse,
    PreferenceSchema,
)
from app.preferences.service import parse_natural_language_preferences

router = APIRouter()


@router.get(
    "/preferences",
    response_model=SuccessEnvelope[PreferenceSchema],
    summary="Fetch saved travel preferences for current user",
)
async def get_preferences(
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[PreferenceSchema]:
    doc = await db["user_preferences"].find_one({"user_id": user["_id"]})
    if not doc:
        data = PreferenceSchema(
            currency_code=user.get("preferred_currency", "USD"), home_origin=user.get("home_origin")
        )
    else:
        data = PreferenceSchema(
            interests=doc.get("interests", []),
            exclusions=doc.get("exclusions", []),
            budget_tier=doc.get("budget_tier", "moderate"),
            max_budget=doc.get("max_budget"),
            currency_code=doc.get("currency_code", "USD"),
            default_duration_days=doc.get("default_duration_days", 5),
            preferred_seasons=doc.get("preferred_seasons", []),
            travel_style=doc.get("travel_style", "balanced"),
            traveler_type=doc.get("traveler_type", "solo_backpacker"),
            group_size=doc.get("group_size", 1),
            transport_modes=doc.get("transport_modes", ["air", "train", "road", "walking"]),
            accessibility_needs=doc.get("accessibility_needs", []),
            home_origin=user.get("home_origin"),
        )
    return SuccessEnvelope(data=data, meta=ResponseMeta(request_id=request.state.request_id))


@router.put(
    "/preferences",
    response_model=SuccessEnvelope[PreferenceSchema],
    dependencies=[Depends(require_csrf)],
    summary="Create or replace saved travel preferences",
)
async def upsert_preferences(
    payload: PreferenceSchema,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[PreferenceSchema]:
    now = datetime.now(timezone.utc)
    store_doc = {
        "user_id": user["_id"],
        "interests": sorted({i.strip().lower() for i in payload.interests if i.strip()}),
        "exclusions": sorted({e.strip().lower() for e in payload.exclusions if e.strip()}),
        "budget_tier": payload.budget_tier,
        "max_budget": payload.max_budget,
        "currency_code": payload.currency_code,
        "default_duration_days": payload.default_duration_days,
        "preferred_seasons": sorted({s.strip().lower() for s in payload.preferred_seasons if s.strip()}),
        "travel_style": payload.travel_style,
        "traveler_type": payload.traveler_type,
        "group_size": payload.group_size,
        "transport_modes": list(payload.transport_modes),
        "accessibility_needs": list(payload.accessibility_needs),
        "updated_at": now,
    }
    await db["user_preferences"].update_one(
        {"user_id": user["_id"]},
        {"$set": store_doc},
        upsert=True,
    )
    if payload.home_origin is not None:
        await db["users"].update_one(
            {"_id": user["_id"]},
            {
                "$set": {
                    "home_origin": payload.home_origin,
                    "preferred_currency": payload.currency_code,
                    "updated_at": now,
                }
            },
        )
    return SuccessEnvelope(
        data=PreferenceSchema(
            interests=store_doc["interests"],
            exclusions=store_doc["exclusions"],
            budget_tier=store_doc["budget_tier"],
            max_budget=store_doc["max_budget"],
            currency_code=store_doc["currency_code"],
            default_duration_days=store_doc["default_duration_days"],
            preferred_seasons=store_doc["preferred_seasons"],
            travel_style=store_doc["travel_style"],
            traveler_type=store_doc["traveler_type"],
            group_size=store_doc["group_size"],
            transport_modes=store_doc["transport_modes"],
            accessibility_needs=store_doc["accessibility_needs"],
            home_origin=payload.home_origin,
        ),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/preferences/parse",
    response_model=SuccessEnvelope[PreferenceParseResponse],
    dependencies=[Depends(require_csrf)],
    summary="Parse free-form trip intent text into structured PreferenceSchema (authenticated)",
)
async def parse_preferences_endpoint(
    payload: PreferenceParseRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> SuccessEnvelope[PreferenceParseResponse] | JSONResponse:
    enforce_user_ai_rate_limit(request, user, "parse_preferences")
    telemetry = getattr(request.app.state, "telemetry", None)
    gateway: OpenRouterGateway = request.app.state.openrouter
    try:
        if await request.is_disconnected():
            raise asyncio.CancelledError("Client disconnected")
        parsed = await parse_natural_language_preferences(payload.query_text, gateway)
        if await request.is_disconnected():
            raise asyncio.CancelledError("Client disconnected after parse")
        if telemetry:
            telemetry.record_ai_outcome("parse_preferences", "successful")
        return SuccessEnvelope(data=parsed, meta=ResponseMeta(request_id=request.state.request_id))
    except asyncio.CancelledError:
        if telemetry:
            telemetry.record_ai_outcome("parse_preferences", "cancelled")
        return JSONResponse(
            status_code=499,
            content=build_error_payload(
                code=ErrorCode.AI_REQUEST_CANCELLED,
                message="AI preference extraction was cancelled.",
                request_id=request.state.request_id,
            ),
        )
