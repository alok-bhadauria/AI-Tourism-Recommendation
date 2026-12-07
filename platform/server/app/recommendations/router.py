"""Hybrid recommendation & live AI Discovery Planning endpoints wired through LangGraph (auth-protected)."""

import asyncio
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pymongo.asynchronous.database import AsyncDatabase

from app.agents.graph import build_travel_graph
from app.agents.nodes import AgentRuntimeDeps
from app.auth.dependencies import (
    enforce_user_ai_rate_limit,
    get_current_user,
    require_csrf,
)
from app.core.currency import ensure_live_fx_rates
from app.core.exceptions import ErrorCode, build_error_payload
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.database.models import RecommendationDocument
from app.destinations.service import serialize_destination_summary
from app.itineraries.builders import (
    build_budget_section,
    build_connectivity_section,
    build_day_plans_section,
)
from app.recommendations.schemas import (
    RankedDestinationItem,
    RecommendationRequest,
    RecommendationResponse,
    ScoreBreakdown,
)

router = APIRouter()


async def _run_discovery_workflow(
    *,
    payload: RecommendationRequest,
    request: Request,
    user: dict[str, Any],
    db: AsyncDatabase[dict[str, Any]],
    include_preview: bool = False,
) -> RecommendationResponse:
    operation = "discover" if include_preview else "recommendations"
    enforce_user_ai_rate_limit(request, user, operation)
    telemetry = getattr(request.app.state, "telemetry", None)
    await ensure_live_fx_rates(telemetry=telemetry)

    if await request.is_disconnected():
        raise asyncio.CancelledError("Client disconnected before discovery start")

    saved_prefs = await db["user_preferences"].find_one({"user_id": user["_id"]})

    explicit_overrides: dict[str, Any] = {
        "currency_code": payload.currency_code,
    }
    if payload.interests is not None:
        explicit_overrides["interests"] = payload.interests
    if payload.exclusions is not None:
        explicit_overrides["exclusions"] = payload.exclusions
    if payload.budget_tier is not None:
        explicit_overrides["budget_tier"] = payload.budget_tier
    if payload.max_budget is not None:
        explicit_overrides["max_budget"] = payload.max_budget
    if payload.duration_days is not None:
        explicit_overrides["default_duration_days"] = payload.duration_days
    if payload.target_season is not None:
        explicit_overrides["preferred_seasons"] = [payload.target_season]
    if payload.travel_style is not None:
        explicit_overrides["travel_style"] = payload.travel_style
    if payload.traveler_type is not None:
        explicit_overrides["traveler_type"] = payload.traveler_type
    if payload.group_size is not None:
        explicit_overrides["group_size"] = payload.group_size
    if payload.home_origin is not None:
        explicit_overrides["home_origin"] = payload.home_origin
    if payload.target_destination is not None:
        explicit_overrides["target_destination"] = payload.target_destination

    deps = AgentRuntimeDeps(
        db=db,
        ml_engine=request.app.state.ml_engine,
        openrouter=request.app.state.openrouter,
        weather_service=request.app.state.weather_service,
        osm_service=request.app.state.osm_service,
        cancel_check=request.is_disconnected,
    )
    graph = build_travel_graph(deps)
    result = await graph.ainvoke(
        {
            "request_id": request.state.request_id,
            "mode": "discover",
            "user_id": str(user["_id"]),
            "raw_query": payload.query_text,
            "saved_preferences": saved_prefs,
            "explicit_filters": explicit_overrides,
            "limit": payload.limit,
        }
    )

    if await request.is_disconnected():
        raise asyncio.CancelledError("Client disconnected before persisting recommendations")

    ranked_raw = result.get("ranked_recommendations", [])
    items: list[RankedDestinationItem] = []
    now = datetime.now(timezone.utc)
    log_docs: list[dict[str, Any]] = []

    for r in ranked_raw:
        dest = r["destination"]
        summary = serialize_destination_summary(dest)
        items.append(
            RankedDestinationItem(
                destination=summary,
                total_score=r["totalScore"],
                estimated_ground_total=r["estimatedGroundTotal"],
                currency_code=r["currencyCode"],
                score_breakdown=ScoreBreakdown(
                    interest_alignment=r["scoreBreakdown"]["interestAlignment"],
                    budget_compatibility=r["scoreBreakdown"]["budgetCompatibility"],
                    seasonality_fit=r["scoreBreakdown"]["seasonalityFit"],
                    duration_pace_fit=r["scoreBreakdown"]["durationPaceFit"],
                ),
                explanation=r["explanation"],
            )
        )
        rec_model = RecommendationDocument(
            user_id=str(user["_id"]),
            guest_session_hash=None,
            dest_id=str(dest["_id"]),
            query_snapshot=result.get("preference_schema", {}),
            ml_similarity_score=r["mlSimilarityScore"],
            constraint_score=r["constraintScore"],
            context_score=r["contextScore"],
            total_score=r["totalScore"],
            explanation=r["explanation"],
            created_at=now,
        ).model_dump(by_alias=True, exclude_none=True)
        rec_model["dest_id"] = dest["_id"]
        rec_model["user_id"] = user["_id"]
        log_docs.append(rec_model)

    researched_raw = result.get("researched_destination")
    researched_summary = serialize_destination_summary(researched_raw) if researched_raw else None

    quick_preview: dict[str, Any] | None = None
    top_dest = researched_raw or (ranked_raw[0]["destination"] if ranked_raw else None)
    if include_preview and top_dest is not None:
        if await request.is_disconnected():
            raise asyncio.CancelledError("Client disconnected before preview build")
        eff = result.get("preference_schema", {})
        preview_trip = {
            "duration_days": int(eff.get("default_duration_days", 5)),
            "currency_code": eff.get("currency_code", payload.currency_code),
            "origin_location": eff.get("home_origin") or "",
            "travel_style": eff.get("travel_style", "balanced"),
            "traveler_type": eff.get("traveler_type", "solo_backpacker"),
            "group_size": int(eff.get("group_size", 1) or 1),
            "budget_limit": eff.get("max_budget"),
            "preferred_transport_modes": eff.get("transport_modes", ["air", "train", "road", "walking"]),
            "waypoints": [],
        }
        pois_res, weather_ctx = await asyncio.gather(
            deps.osm_service.get_destination_pois(
                top_dest,
                db,
                limit=24,
                allow_live_overpass=True,
            ),
            deps.weather_service.get_weather_context(top_dest),
        )
        if await request.is_disconnected():
            raise asyncio.CancelledError("Client disconnected prior to LLM preview generation")
        origin_geo = (
            await deps.osm_service.geocode_place(str(eff.get("home_origin")))
            if eff.get("home_origin")
            else None
        )
        origin_coords = (float(origin_geo["lon"]), float(origin_geo["lat"])) if origin_geo else None
        (conn_sec, _), (day_plans, _) = await asyncio.gather(
            build_connectivity_section(
                destination=top_dest,
                trip=preview_trip,
                gateway=deps.openrouter,
                origin_coords=origin_coords,
            ),
            build_day_plans_section(
                destination=top_dest,
                pois=pois_res.get("pois", []),
                trip=preview_trip,
                weather=weather_ctx,
                exclusions=eff.get("exclusions", []),
                gateway=deps.openrouter,
            ),
        )
        budget_sec = build_budget_section(
            destination=top_dest,
            trip=preview_trip,
            day_plans=day_plans,
            budget_tier=eff.get("budget_tier", "moderate"),
            origin_coords=origin_coords,
        )
        quick_preview = {
            "destination": serialize_destination_summary(top_dest).model_dump(by_alias=True),
            "weatherContext": weather_ctx,
            "routeSegments": conn_sec.get("routeSegments", []),
            "dayPlans": day_plans,
            "budgetSummary": {
                "currencyCode": budget_sec.get("currency_code"),
                "groupSize": budget_sec.get("group_size"),
                "budgetTier": budget_sec.get("budget_tier"),
                "perPersonTotal": budget_sec.get("per_person_total"),
                "grandTotal": budget_sec.get("grand_total"),
                "withinLimit": budget_sec.get("within_limit"),
                "feasibilityStatus": budget_sec.get("feasibility_status"),
                "alternatives": budget_sec.get("alternatives", []),
                "fxAsOf": budget_sec.get("fx_reference_as_of"),
            },
        }

    # Final cancellation guard prior to persisting recommendation history
    if await request.is_disconnected():
        raise asyncio.CancelledError("Client disconnected prior to persistence")

    if log_docs:
        await db["recommendations"].insert_many(log_docs)

    if telemetry:
        telemetry.record_ai_outcome(operation, "successful")

    return RecommendationResponse(
        ranked_destinations=items,
        effective_preferences=result.get("preference_schema", {}),
        extracted_destination=result.get("extracted_destination"),
        researched_destination=researched_summary,
        missing_fields=result.get("missing_fields", []),
        follow_up_questions=result.get("follow_up_questions", []),
        quick_preview=quick_preview,
        relaxed_constraints_applied=result.get("relaxed_constraints_applied", False),
        fallback_used=result.get("fallback_used", []),
        guest_quota_remaining=None,
    )


@router.post(
    "/recommendations",
    response_model=SuccessEnvelope[RecommendationResponse],
    dependencies=[Depends(require_csrf)],
    summary="Generate explainable hybrid destination recommendations (authenticated)",
)
async def create_recommendations(
    payload: RecommendationRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[RecommendationResponse] | JSONResponse:
    telemetry = getattr(request.app.state, "telemetry", None)
    try:
        data = await _run_discovery_workflow(
            payload=payload,
            request=request,
            user=user,
            db=db,
            include_preview=False,
        )
        return SuccessEnvelope(data=data, meta=ResponseMeta(request_id=request.state.request_id))
    except asyncio.CancelledError:
        if telemetry:
            telemetry.record_ai_outcome("recommendations", "cancelled")
        return JSONResponse(
            status_code=499,
            content=build_error_payload(
                code=ErrorCode.AI_REQUEST_CANCELLED,
                message="Recommendation generation was cancelled.",
                request_id=request.state.request_id,
            ),
        )


@router.post(
    "/discover/plan",
    response_model=SuccessEnvelope[RecommendationResponse],
    dependencies=[Depends(require_csrf)],
    summary="AI natural-language discovery workflow with dynamic global research & draft itinerary (authenticated)",
)
async def discover_ai_plan(
    payload: RecommendationRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[RecommendationResponse] | JSONResponse:
    telemetry = getattr(request.app.state, "telemetry", None)
    try:
        data = await _run_discovery_workflow(
            payload=payload,
            request=request,
            user=user,
            db=db,
            include_preview=True,
        )
        return SuccessEnvelope(data=data, meta=ResponseMeta(request_id=request.state.request_id))
    except asyncio.CancelledError:
        if telemetry:
            telemetry.record_ai_outcome("discover", "cancelled")
        return JSONResponse(
            status_code=499,
            content=build_error_payload(
                code=ErrorCode.AI_REQUEST_CANCELLED,
                message="AI trip discovery was cancelled.",
                request_id=request.state.request_id,
            ),
        )
