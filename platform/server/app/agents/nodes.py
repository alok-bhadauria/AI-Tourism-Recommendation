"""Implementations of all seven logical agents as LangGraph workflow nodes."""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from typing import Any

import anyio
from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.agents.state import TravelGraphState
from app.core.currency import ensure_live_fx_rates
from app.destinations.researcher import match_or_research_destination
from app.integrations.openrouter import OpenRouterGateway
from app.integrations.osm import OSMService
from app.integrations.weather import WeatherService
from app.itineraries.builders import (
    _resolve_activity_coords,
    build_backpack_section,
    build_budget_section,
    build_connectivity_section,
    build_day_plans_section,
    build_essentials_section,
    build_local_pois_summary,
    build_overview_section,
    make_freshness_record,
    recalculate_budget_totals,
)
from app.itineraries.validator import (
    apply_deterministic_fallback_repairs,
    validate_trip_package,
)
from app.ml.scorer import HybridRecommendationEngine
from app.preferences.service import merge_preferences, parse_natural_language_preferences


class _LLMExplanationItem(BaseModel):
    slug: str
    explanation: str


class _LLMExplanationsBatch(BaseModel):
    items: list[_LLMExplanationItem] = Field(default_factory=list)


class AgentRuntimeDeps:
    """Explicit dependency container passed into compiled graph nodes."""

    def __init__(
        self,
        *,
        db: AsyncDatabase[dict[str, Any]],
        ml_engine: HybridRecommendationEngine,
        openrouter: OpenRouterGateway,
        weather_service: WeatherService,
        osm_service: OSMService,
        cancel_check: Callable[[], Awaitable[bool]] | None = None,
    ) -> None:
        self.db = db
        self.ml_engine = ml_engine
        self.openrouter = openrouter
        self.weather_service = weather_service
        self.osm_service = osm_service
        self.cancel_check = cancel_check

    async def raise_if_cancelled(self) -> None:
        if self.cancel_check is not None and await self.cancel_check():
            raise asyncio.CancelledError("AI request cancelled by client")


def _merge_manual_verified_budget(
    new_budget: dict[str, Any],
    old_budget: dict[str, Any] | None,
    budget_limit: float | None,
) -> dict[str, Any]:
    """Preserve traveler-verified manual budget overrides across day-plan recalculations."""
    if not old_budget:
        return new_budget
    old_cats = old_budget.get("categories", {})
    new_cats = new_budget.get("categories", {})
    for cat_key, old_items in old_cats.items():
        if cat_key not in new_cats:
            continue
        for old_item in old_items:
            note = str(old_item.get("note", ""))
            if old_item.get("epistemic_status") == "verified" and "manually by traveler" in note:
                matched = False
                for entry in new_cats[cat_key]:
                    if entry.get("label") == old_item.get("label"):
                        entry["amount"] = old_item["amount"]
                        entry["epistemic_status"] = "verified"
                        entry["note"] = note
                        matched = True
                        break
                if not matched:
                    new_cats[cat_key].append(dict(old_item))
    return recalculate_budget_totals(new_budget, budget_limit=budget_limit)


def build_agent_nodes(deps: AgentRuntimeDeps) -> dict[str, Any]:
    """Build all seven logical agent node callables + deterministic fallback node."""

    async def travel_orchestrator(state: TravelGraphState) -> dict[str, Any]:
        await deps.raise_if_cancelled()
        return {
            "retry_count": state.get("retry_count", 0),
            "fallback_used": list(state.get("fallback_used", [])),
            "validation_passed": False,
        }

    async def preference_agent(state: TravelGraphState) -> dict[str, Any]:
        await deps.raise_if_cancelled()
        raw_query = state.get("raw_query")
        parsed_schema = None
        missing_fields: list[str] = []
        follow_up_questions: list[dict[str, Any]] = []
        extracted_destination: str | None = None
        parse_mode = "explicit_only"
        fallback_used = list(state.get("fallback_used", []))
        if raw_query and raw_query.strip():
            parse_res = await parse_natural_language_preferences(raw_query, deps.openrouter)
            parsed_schema = parse_res.preferences
            extracted_destination = parse_res.extracted_destination
            missing_fields = parse_res.missing_fields
            follow_up_questions = [q.model_dump(by_alias=True) for q in parse_res.follow_up_questions]
            parse_mode = parse_res.parse_mode
            if parse_res.parse_mode == "regex_fallback":
                fallback_used.append("preference_regex_fallback")

        merged = merge_preferences(
            state.get("saved_preferences"),
            parsed_schema,
            state.get("explicit_filters"),
        )
        if merged.target_destination and not extracted_destination:
            extracted_destination = merged.target_destination
        # Drop follow-up question if explicit filter/saved preference already filled it
        if merged.home_origin:
            missing_fields = [f for f in missing_fields if f != "homeOrigin"]
            follow_up_questions = [q for q in follow_up_questions if q.get("field") != "homeOrigin"]
        if merged.preferred_seasons:
            missing_fields = [f for f in missing_fields if f != "preferredSeasons"]
            follow_up_questions = [q for q in follow_up_questions if q.get("field") != "preferredSeasons"]
        if merged.max_budget:
            missing_fields = [f for f in missing_fields if f != "maxBudget"]
            follow_up_questions = [q for q in follow_up_questions if q.get("field") != "maxBudget"]

        return {
            "preference_schema": merged.model_dump(by_alias=False),
            "extracted_destination": extracted_destination,
            "missing_fields": missing_fields,
            "follow_up_questions": follow_up_questions,
            "parse_mode": parse_mode,
            "fallback_used": fallback_used,
        }

    async def destination_research_agent(state: TravelGraphState) -> dict[str, Any]:
        await deps.raise_if_cancelled()
        mode = state.get("mode", "discover")
        if mode == "discover":
            docs = await deps.db["destinations"].find({}).to_list(length=100)
            target_q = state.get("extracted_destination") or state.get("preference_schema", {}).get(
                "target_destination"
            )
            researched_doc: dict[str, Any] | None = None
            if target_q:
                matched_doc, was_researched = await match_or_research_destination(
                    query_name=target_q,
                    db=deps.db,
                    osm_service=deps.osm_service,
                    weather_service=deps.weather_service,
                    openrouter=deps.openrouter,
                    cancel_check=deps.cancel_check,
                )
                if matched_doc is not None and was_researched:
                    researched_doc = matched_doc
                    if all(d.get("slug") != matched_doc.get("slug") for d in docs):
                        docs.insert(0, matched_doc)
            return {
                "candidate_destinations": docs,
                "researched_destination": researched_doc,
            }

        dest = state.get("selected_destination")
        if not dest:
            return {"attractions_and_pois": [], "pois_result": {}}

        allow_live = mode in ("full_package", "regenerate_section") and (
            state.get("target_section") in (None, "localPois", "dayPlans")
        )
        pois_res = await deps.osm_service.get_destination_pois(
            dest,
            deps.db,
            limit=60,
            allow_live_overpass=allow_live,
        )
        return {
            "pois_result": pois_res,
            "attractions_and_pois": pois_res.get("pois", []),
        }

    async def context_intelligence_agent(state: TravelGraphState) -> dict[str, Any]:
        await deps.raise_if_cancelled()
        mode = state.get("mode", "discover")
        if mode == "discover":
            return {"weather_context": {}}

        dest = state.get("selected_destination")
        trip = state.get("trip") or {}
        if not dest:
            return {"weather_context": {}}
        weather = await deps.weather_service.get_weather_context(
            dest,
            start_date=trip.get("start_date"),
        )
        fallback_used = list(state.get("fallback_used", []))
        if weather.get("source") == "stored_db":
            fallback_used.append("weather_climate_baseline")
        return {"weather_context": weather, "fallback_used": fallback_used}

    async def recommendation_agent(state: TravelGraphState) -> dict[str, Any]:
        await deps.raise_if_cancelled()
        prefs = state.get("preference_schema", {})
        candidates = state.get("candidate_destinations", [])
        if candidates:
            # Ensure ML vectorizer reflects live DB catalog if needed
            deps.ml_engine.fit_catalog(candidates)

        ml_result = await anyio.to_thread.run_sync(
            lambda: deps.ml_engine.rank(
                query_text=state.get("raw_query"),
                interests=prefs.get("interests", []),
                exclusions=prefs.get("exclusions", []),
                budget_tier=prefs.get("budget_tier", "moderate"),
                max_budget=prefs.get("max_budget"),
                currency_code=prefs.get("currency_code", "USD"),
                duration_days=int(prefs.get("default_duration_days", 5)),
                preferred_seasons=prefs.get("preferred_seasons", []),
                travel_style=prefs.get("travel_style", "balanced"),
                traveler_type=prefs.get("traveler_type", "solo_backpacker"),
                target_destination=state.get("extracted_destination") or prefs.get("target_destination"),
                limit=int(state.get("limit", 8)),
            )
        )

        await deps.raise_if_cancelled()
        ranked = ml_result["results"]
        fallback_used = list(state.get("fallback_used", []))
        if ranked and deps.openrouter.is_available:
            summary_payload = [
                {
                    "slug": r["destination"]["slug"],
                    "name": r["destination"]["name"],
                    "score": r["totalScore"],
                    "drivers": r["deterministicRationale"],
                }
                for r in ranked[:5]
            ]
            llm_expl = await deps.openrouter.generate_structured(
                system_prompt=(
                    "Write concise 1-2 sentence traveler-friendly recommendation explanations for each slug "
                    "using ONLY the provided match drivers. Return JSON { items: [{ slug, explanation }] }."
                ),
                user_prompt=str(summary_payload),
                response_model=_LLMExplanationsBatch,
                temperature=0.2,
                max_tokens=700,
            )
            if llm_expl:
                expl_map = {x.slug: x.explanation for x in llm_expl.items}
                for r in ranked:
                    slug = r["destination"]["slug"]
                    r["explanation"] = expl_map.get(slug) or r["deterministicRationale"]
            else:
                fallback_used.append("recommendation_template_explanation")
                for r in ranked:
                    r["explanation"] = r["deterministicRationale"]
        else:
            if ranked:
                fallback_used.append("recommendation_template_explanation")
            for r in ranked:
                r["explanation"] = r["deterministicRationale"]

        return {
            "ranked_recommendations": ranked,
            "relaxed_constraints_applied": ml_result["relaxedConstraintsApplied"],
            "fallback_used": fallback_used,
        }

    async def itinerary_planning_agent(state: TravelGraphState) -> dict[str, Any]:
        await deps.raise_if_cancelled()
        mode = state.get("mode", "full_package")
        dest = state["selected_destination"]
        trip = state["trip"]
        weather = state.get("weather_context") or {}
        pois = state.get("attractions_and_pois", [])
        pois_res = state.get("pois_result", {})
        prefs = state.get("preference_schema", {})
        exclusions = prefs.get("exclusions", [])
        budget_tier = prefs.get("budget_tier", "moderate")
        instructions = state.get("instructions")
        retry_count = state.get("retry_count", 0)
        fallback_used = list(state.get("fallback_used", []))

        # Refresh live ECB FX snapshot if cache expired before building budget totals
        await ensure_live_fx_rates(telemetry=getattr(deps.osm_service, "telemetry", None))

        origin_coords: tuple[float, float] | None = None
        waypoint_coords: dict[str, tuple[float, float]] = {}
        if mode in ("full_package", "regenerate_section") and state.get("target_section") in (None, "connectivity"):
            if trip.get("origin_location"):
                geo_origin = await deps.osm_service.geocode_place(str(trip["origin_location"]))
                if geo_origin:
                    origin_coords = (float(geo_origin["lon"]), float(geo_origin["lat"]))
            for stop in (trip.get("waypoints") or [])[:4]:
                cleaned_stop = str(stop).strip()
                if cleaned_stop:
                    geo_wp = await deps.osm_service.geocode_place(cleaned_stop)
                    if geo_wp:
                        waypoint_coords[cleaned_stop.lower()] = (float(geo_wp["lon"]), float(geo_wp["lat"]))

        if retry_count > 0:
            repair_notes = "; ".join(v["message"] for v in state.get("validation_errors", []))
            instructions = f"{instructions or ''} MUST FIX VALIDATION ISSUES: {repair_notes}".strip()

        existing = dict(state.get("existing_package") or {})
        freshness = dict(existing.get("freshness_meta") or {})

        if mode == "regenerate_day":
            target_day = int(state["target_day_number"])
            day_plans, src_days = await build_day_plans_section(
                destination=dest,
                pois=pois,
                trip=trip,
                weather=weather,
                exclusions=exclusions,
                gateway=deps.openrouter,
                target_day=target_day,
                existing_days=existing.get("day_plans", []),
                instructions=instructions,
            )
            existing["day_plans"] = day_plans
            existing["budget"] = _merge_manual_verified_budget(
                build_budget_section(
                    destination=dest,
                    trip=trip,
                    day_plans=day_plans,
                    budget_tier=budget_tier,
                    origin_coords=origin_coords,
                ),
                existing.get("budget"),
                trip.get("budget_limit"),
            )
            freshness["dayPlans"] = make_freshness_record(src_days, f"Regenerated Day {target_day}")
            freshness["budget"] = make_freshness_record("ai_estimate", "Recalculated after day update")
            existing["freshness_meta"] = freshness
            existing["updated_at"] = datetime.now(timezone.utc)
            return {"trip_package_draft": existing}

        if mode == "regenerate_section":
            sec = state["target_section"]
            if sec == "overview":
                existing["overview"] = build_overview_section(destination=dest, trip=trip, weather=weather)
                freshness["overview"] = make_freshness_record("stored_db")
            elif sec == "connectivity":
                conn, src_conn = await build_connectivity_section(
                    destination=dest,
                    trip=trip,
                    gateway=deps.openrouter,
                    instructions=instructions,
                    origin_coords=origin_coords,
                    waypoint_coords=waypoint_coords,
                )
                existing["connectivity"] = conn
                existing["route_segments"] = conn.get("routeSegments", [])
                freshness["connectivity"] = make_freshness_record(src_conn)
            elif sec == "dayPlans":
                day_plans, src_days = await build_day_plans_section(
                    destination=dest,
                    pois=pois,
                    trip=trip,
                    weather=weather,
                    exclusions=exclusions,
                    gateway=deps.openrouter,
                    instructions=instructions,
                )
                existing["day_plans"] = day_plans
                existing["budget"] = _merge_manual_verified_budget(
                    build_budget_section(
                        destination=dest,
                        trip=trip,
                        day_plans=day_plans,
                        budget_tier=budget_tier,
                        origin_coords=origin_coords,
                    ),
                    existing.get("budget"),
                    trip.get("budget_limit"),
                )
                freshness["dayPlans"] = make_freshness_record(src_days)
                freshness["budget"] = make_freshness_record("ai_estimate", "Recalculated after day plans change")
            elif sec == "backpack":
                bp, src_bp = await build_backpack_section(
                    destination=dest,
                    trip=trip,
                    weather=weather,
                    gateway=deps.openrouter,
                    instructions=instructions,
                )
                existing["backpack"] = bp
                freshness["backpack"] = make_freshness_record(src_bp)
            elif sec == "budget":
                existing["budget"] = _merge_manual_verified_budget(
                    build_budget_section(
                        destination=dest,
                        trip=trip,
                        day_plans=existing.get("day_plans", []),
                        budget_tier=budget_tier,
                        origin_coords=origin_coords,
                    ),
                    existing.get("budget"),
                    trip.get("budget_limit"),
                )
                freshness["budget"] = make_freshness_record("ai_estimate", "Recalculated 10-category budget")
            elif sec == "localPois":
                local_pois = build_local_pois_summary(pois_res)
                existing["local_pois_summary"] = local_pois
                freshness["localPois"] = make_freshness_record(local_pois["freshnessSource"])
            elif sec == "weatherContext":
                existing["weather_context"] = weather
                freshness["weatherContext"] = make_freshness_record(weather.get("source", "stored_db"))

            existing["freshness_meta"] = freshness
            existing["updated_at"] = datetime.now(timezone.utc)
            return {"trip_package_draft": existing}

        # Full Trip Knowledge Package parallel section generation
        overview = build_overview_section(destination=dest, trip=trip, weather=weather)
        (
            (conn, src_conn),
            (day_plans, src_days),
            (backpack, src_bp),
            (essentials, src_ess),
        ) = await asyncio.gather(
            build_connectivity_section(
                destination=dest,
                trip=trip,
                gateway=deps.openrouter,
                instructions=instructions,
                origin_coords=origin_coords,
                waypoint_coords=waypoint_coords,
            ),
            build_day_plans_section(
                destination=dest,
                pois=pois,
                trip=trip,
                weather=weather,
                exclusions=exclusions,
                gateway=deps.openrouter,
                instructions=instructions,
            ),
            build_backpack_section(
                destination=dest, trip=trip, weather=weather, gateway=deps.openrouter, instructions=instructions
            ),
            build_essentials_section(
                destination=dest, trip=trip, weather=weather, gateway=deps.openrouter
            ),
        )
        overview["essentials"] = essentials
        overview["essentialsSource"] = src_ess
        if src_days == "stored_db":
            fallback_used.append("itinerary_deterministic_template")

        # Enrich personalized map POIs & exact activity coordinates when Overpass is sparse/unavailable
        enriched_pois = list(pois)
        enriched_pois_res = dict(pois_res or {})
        if len(enriched_pois) < 6:
            poi_candidates: list[tuple[str, str]] = [
                ("hotel", "accommodation"),
                ("restaurant", "cuisine_restaurant"),
                ("hospital", "medical_pharmacy"),
                ("railway station", "transit_hub"),
            ]
            for d in day_plans:
                for act in d.get("activities", [])[:2]:
                    cat = str(act.get("category") or "").lower()
                    mapped_type = (
                        "cuisine_restaurant"
                        if "cuisine" in cat or "food" in cat
                        else "attraction"
                    )
                    poi_candidates.append((str(act.get("title") or ""), mapped_type))
            for st in (conn.get("railStations") or [])[:1]:
                poi_candidates.append((str(st), "transit_hub"))
            try:
                added_pois = await asyncio.wait_for(
                    deps.osm_service.enrich_destination_pois_via_nominatim(
                        dest, poi_candidates, deps.db, max_lookups=8
                    ),
                    timeout=20.0,
                )
            except (asyncio.TimeoutError, Exception):
                added_pois = []

            if not added_pois:
                # Harvest any partial DB inserts that succeeded before timeout
                refetched = await deps.osm_service.get_destination_pois(
                    dest, deps.db, limit=60, allow_live_overpass=False
                )
                added_pois = refetched.get("pois", [])

            if added_pois:
                seen_ids = {p.get("id") for p in enriched_pois}
                for item in added_pois:
                    if item["id"] not in seen_ids:
                        seen_ids.add(item["id"])
                        enriched_pois.append(item)
                enriched_pois_res["pois"] = enriched_pois
                enriched_pois_res["totalReturned"] = len(enriched_pois)
                enriched_pois_res["freshnessSource"] = "external_api"
                base_c = dest["geo_coords"]["coordinates"]
                dest_wps = dest.get("route_waypoints", [])
                for d in day_plans:
                    for act in d.get("activities", []):
                        act["coords"] = _resolve_activity_coords(
                            str(act.get("title") or ""),
                            d.get("coords", base_c),
                            enriched_pois,
                            dest_wps,
                        )
                    if d.get("activities") and d.get("coords") == base_c:
                        first_c = d["activities"][0].get("coords")
                        if isinstance(first_c, list) and len(first_c) == 2:
                            d["coords"] = first_c

        budget = build_budget_section(
            destination=dest,
            trip=trip,
            day_plans=day_plans,
            budget_tier=budget_tier,
            origin_coords=origin_coords,
        )
        local_pois = build_local_pois_summary(enriched_pois_res)

        package = {
            "overview": overview,
            "connectivity": conn,
            "route_segments": conn.get("routeSegments", []),
            "custom_markers": list(existing.get("custom_markers", [])),
            "day_plans": day_plans,
            "backpack": backpack,
            "budget": budget,
            "local_pois_summary": local_pois,
            "weather_context": weather,
            "freshness_meta": {
                "overview": make_freshness_record(dest.get("data_source", "stored_db")),
                "connectivity": make_freshness_record(src_conn),
                "dayPlans": make_freshness_record(src_days),
                "backpack": make_freshness_record(src_bp),
                "budget": make_freshness_record(
                    "ai_estimate", "Permits tagged verified; transport/meals estimated/assumed"
                ),
                "localPois": make_freshness_record(local_pois["freshnessSource"]),
                "weatherContext": make_freshness_record(weather.get("source", "stored_db")),
            },
            "validation_status": "validated",
            "validation_warnings": [],
            "updated_at": datetime.now(timezone.utc),
        }
        return {"trip_package_draft": package, "fallback_used": fallback_used}

    async def validation_agent(state: TravelGraphState) -> dict[str, Any]:
        await deps.raise_if_cancelled()
        package = dict(state.get("trip_package_draft") or {})
        trip = state["trip"]
        prefs = state.get("preference_schema", {})
        passed, violations, warnings = validate_trip_package(
            package=package,
            duration_days=int(trip["duration_days"]),
            budget_limit=trip.get("budget_limit"),
            exclusions=prefs.get("exclusions", []),
        )
        package["validation_warnings"] = warnings
        package["validation_status"] = "validated" if passed else package.get("validation_status", "validated")
        next_retry = state.get("retry_count", 0) + (0 if passed else 1)
        return {
            "trip_package_draft": package,
            "validation_passed": passed,
            "validation_errors": violations,
            "retry_count": next_retry,
        }

    async def deterministic_fallback_node(state: TravelGraphState) -> dict[str, Any]:
        package = dict(state.get("trip_package_draft") or {})
        trip = state["trip"]
        prefs = state.get("preference_schema", {})
        repaired, _ = apply_deterministic_fallback_repairs(
            package=package,
            budget_limit=trip.get("budget_limit"),
            exclusions=prefs.get("exclusions", []),
            duration_days=int(trip.get("duration_days", 5)),
        )
        fallback_used = list(state.get("fallback_used", []))
        fallback_used.append("validation_deterministic_pruning")
        return {
            "trip_package_draft": repaired,
            "validation_passed": True,
            "fallback_used": fallback_used,
        }

    return {
        "travel_orchestrator": travel_orchestrator,
        "preference_agent": preference_agent,
        "destination_research_agent": destination_research_agent,
        "context_intelligence_agent": context_intelligence_agent,
        "recommendation_agent": recommendation_agent,
        "itinerary_planning_agent": itinerary_planning_agent,
        "validation_agent": validation_agent,
        "deterministic_fallback": deterministic_fallback_node,
    }
