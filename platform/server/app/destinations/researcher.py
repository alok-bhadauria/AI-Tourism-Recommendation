"""Dynamic out-of-catalog destination researcher using Nominatim + Overpass + OWM + OpenRouter."""

from __future__ import annotations

import asyncio
import re
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field
from pymongo.asynchronous.database import AsyncDatabase

from app.integrations.openrouter import OpenRouterGateway, wrap_untrusted_text
from app.integrations.osm import OSMService, is_travel_agency_or_commercial_spam
from app.integrations.weather import WeatherService
from app.preferences.service import _clean_destination_candidate


class _LLMResearchedDossier(BaseModel):
    canonical_name: str
    country: str
    region_type: str = "city"
    summary: str
    tags: list[str] = Field(default_factory=list)
    terrain_tags: list[str] = Field(default_factory=list)
    difficulty_level: str = "easy"
    best_seasons: list[str] = Field(default_factory=list)
    budget_daily_usd: float = 45.0
    moderate_daily_usd: float = 110.0
    luxury_daily_usd: float = 260.0
    signature_landmarks: list[str] = Field(default_factory=list)
    rail_hubs: list[str] = Field(default_factory=list)
    airports: list[str] = Field(default_factory=list)
    road_gateways: list[str] = Field(default_factory=list)


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return slug[:90] or "custom-destination"


async def match_or_research_destination(
    *,
    query_name: str,
    db: AsyncDatabase[dict[str, Any]],
    osm_service: OSMService,
    weather_service: WeatherService,
    openrouter: OpenRouterGateway,
    cancel_check: Callable[[], Awaitable[bool]] | None = None,
) -> tuple[dict[str, Any] | None, bool]:
    """
    Resolve a destination name against curated catalog first, then researched cache,
    otherwise dynamically research via Nominatim + Overpass + OWM + OpenRouter.

    Returns (destination_doc_or_none, was_dynamically_researched).
    """
    if cancel_check and await cancel_check():
        raise asyncio.CancelledError("Research cancelled by client disconnect")

    cleaned = _clean_destination_candidate(query_name) or query_name.strip()
    if not cleaned:
        return None, False

    slug_cand = _slugify(cleaned)

    # 1. Exact/strong match in curated catalog
    escaped = re.escape(cleaned)
    curated = await db["destinations"].find_one(
        {
            "$or": [
                {"slug": slug_cand},
                {"name": {"$regex": f"^{escaped}$", "$options": "i"}},
                {"name": {"$regex": f"\\b{escaped}\\b", "$options": "i"}},
            ]
        }
    )
    if curated is not None:
        return curated, False

    # 2. Cached researched destination (skip corrupted non-English or travel-agency entries)
    cached = await db["researched_destinations"].find_one(
        {
            "$or": [
                {"slug": slug_cand},
                {"name": {"$regex": f"^{escaped}$", "$options": "i"}},
            ]
        }
    )
    if (
        cached is not None
        and re.search(r"[a-zA-Z]", str(cached.get("name", "")))
        and not is_travel_agency_or_commercial_spam(str(cached.get("name", "")))
    ):
        return cached, True

    if cancel_check and await cancel_check():
        raise asyncio.CancelledError("Research cancelled before geocoding")

    # 3. Live Nominatim geocoding for global cities/regions outside seeded atlas
    geo = await osm_service.geocode_place(cleaned)
    if geo is None:
        return None, False

    lat = float(geo["lat"])
    lon = float(geo["lon"])
    eng_name = str(geo.get("canonicalEnglishName") or "").strip()
    eng_country = str(geo.get("countryEnglishName") or "").strip()
    display_parts = [p.strip() for p in str(geo.get("displayName", cleaned)).split(",") if p.strip()]
    canonical = eng_name or (display_parts[0] if display_parts else cleaned.title())
    # Guard against non-Latin script leakage into canonical English field
    if not re.search(r"[a-zA-Z]", canonical) and re.search(r"[a-zA-Z]", cleaned):
        canonical = cleaned.title()
    country = eng_country or (display_parts[-1] if len(display_parts) >= 2 else "Global")
    if country.lower() == canonical.lower() or not re.search(r"[a-zA-Z]", country):
        country = canonical if canonical else "Global"
    res_slug = _slugify(f"{canonical}-{country}") if country != canonical else _slugify(canonical)

    if cancel_check and await cancel_check():
        raise asyncio.CancelledError("Research cancelled before external enrichment")

    # Re-check cache by resolved canonical slug (skip agency or non-Latin corrupted records)
    cached_canon = await db["researched_destinations"].find_one({"slug": res_slug})
    if (
        cached_canon is not None
        and re.search(r"[a-zA-Z]", str(cached_canon.get("name", "")))
        and not is_travel_agency_or_commercial_spam(str(cached_canon.get("name", "")))
    ):
        return cached_canon, True

    # Safety: refuse to save a destination name that looks like a commercial agency
    if is_travel_agency_or_commercial_spam(canonical):
        canonical = cleaned.title() if re.search(r"[a-zA-Z]", cleaned) else canonical

    # Fetch nearby Overpass attractions + weather telemetry cleanly
    probe_dest = {
        "name": canonical,
        "country": country,
        "region_type": "city",
        "geo_coords": {"type": "Point", "coordinates": [lon, lat]},
        "elevation_range_m": {"min": 100, "max": 350},
        "monthly_climate": [],
    }
    weather_task = weather_service.get_weather_context(probe_dest)
    overpass_task = asyncio.wait_for(
        osm_service._fetch_overpass_pois(
            lat=lat,
            lon=lon,
            radius_m=9000,
            poi_types=["attraction", "transit_hub", "accommodation", "cuisine_restaurant"],
        ),
        timeout=10.0,
    )
    weather, overpass_res = await asyncio.gather(
        weather_task,
        overpass_task,
        return_exceptions=True,
    )
    if isinstance(weather, Exception) or not isinstance(weather, dict):
        weather = {"tempLowC": 14.0, "tempHighC": 26.0, "precipLevel": "low", "conditionsSummary": "Seasonal climate"}
    overpass_pois = overpass_res if isinstance(overpass_res, list) else []

    poi_landmarks = [
        p["name"]
        for p in overpass_pois
        if p.get("poi_type") == "attraction"
        and "(OSM)" not in p.get("name", "")
        and not is_travel_agency_or_commercial_spam(p.get("name", ""))
    ][:6]
    osm_transit = [
        p["name"]
        for p in overpass_pois
        if p.get("poi_type") == "transit_hub"
        and "(OSM)" not in p.get("name", "")
        and not is_travel_agency_or_commercial_spam(p.get("name", ""))
    ][:4]

    llm_brief: _LLMResearchedDossier | None = None
    if cancel_check and await cancel_check():
        raise asyncio.CancelledError("Research cancelled before LLM summary")
    if openrouter.is_available:
        llm_brief = await openrouter.generate_structured(
            system_prompt=(
                "Create a structured factual travel overview in English for the geocoded place using the supplied "
                "Nominatim location, OpenStreetMap landmarks/transit, and weather readout. Use English names, do NOT "
                "invent ticket prices or hours as guaranteed; provide indicative USD daily cost tiers. Return JSON."
            ),
            user_prompt=(
                f"Place: {wrap_untrusted_text('PLACE', canonical, 120)} ({country})\n"
                f"Weather: {weather.get('conditionsSummary')}\n"
                f"OSM Landmarks: {poi_landmarks}\nOSM Transit: {osm_transit}"
            ),
            response_model=_LLMResearchedDossier,
            temperature=0.2,
            max_tokens=700,
        )

    if cancel_check and await cancel_check():
        raise asyncio.CancelledError("Research cancelled prior to database persistence")

    region_type = "city"
    difficulty = "easy"
    if llm_brief:
        rt = llm_brief.region_type if llm_brief.region_type in ("city", "region", "trek_corridor", "island") else "city"
        dl = (
            llm_brief.difficulty_level
            if llm_brief.difficulty_level in ("easy", "moderate", "challenging", "strenuous")
            else "easy"
        )
        region_type = rt
        difficulty = dl

    # Build grounded waypoints from genuine OSM POIs near city coordinates
    waypoints: list[dict[str, Any]] = []
    for poi in [p for p in overpass_pois if "(OSM)" not in p.get("name", "")][:5]:
        waypoints.append(
            {
                "name": poi["name"],
                "coords": tuple(poi["coords"] if "coords" in poi else poi["geo_coords"]["coordinates"]),
                "elevation_m": None,
            }
        )
    if not waypoints:
        waypoints = [{"name": f"{canonical} Central", "coords": (lon, lat), "elevation_m": None}]

    resolved_name = canonical
    resolved_country = country
    if llm_brief:
        cand_llm_name = str(llm_brief.canonical_name or "").strip()
        if re.search(r"[a-zA-Z]", cand_llm_name) and not is_travel_agency_or_commercial_spam(cand_llm_name):
            resolved_name = cand_llm_name
        cand_llm_country = str(llm_brief.country or "").strip()
        if re.search(r"[a-zA-Z]", cand_llm_country):
            resolved_country = cand_llm_country

    now = datetime.now(timezone.utc)
    researched_doc: dict[str, Any] = {
        "slug": res_slug,
        "name": resolved_name,
        "country": resolved_country,
        "region_type": region_type,
        "summary": (
            llm_brief.summary
            if llm_brief
            else (
                f"Dynamically researched travel destination in {country}, geocoded via OpenStreetMap "
                f"with {len(overpass_pois)} mapped local POIs and OpenWeatherMap seasonal context."
            )
        ),
        "tags": sorted(
            {
                "culture",
                "cuisine",
                "architecture",
                *(t.lower() for t in (llm_brief.tags if llm_brief else [])),
            }
        )[:10],
        "terrain_tags": (llm_brief.terrain_tags if llm_brief and llm_brief.terrain_tags else ["urban", "plains"])[:6],
        "difficulty_level": difficulty,
        "elevation_range_m": {"min": 100, "max": 350},
        "recommended_days_range": {"min": 2, "max": 7},
        "geo_coords": {"type": "Point", "coordinates": [lon, lat]},
        "route_waypoints": waypoints,
        "best_seasons": (
            [s.lower() for s in llm_brief.best_seasons]
            if llm_brief and llm_brief.best_seasons
            else ["october", "november", "january", "february", "march"]
        ),
        "monthly_climate": [
            {
                "month": m,
                "avg_low_c": float(weather.get("tempLowC", 14.0)),
                "avg_high_c": float(weather.get("tempHighC", 26.0)),
                "precip_level": weather.get("precipLevel", "low"),
            }
            for m in range(1, 13)
        ],
        "baseline_daily_costs": {
            "currency_code": "USD",
            "budget": float(llm_brief.budget_daily_usd) if llm_brief else 40.0,
            "moderate": float(llm_brief.moderate_daily_usd) if llm_brief else 95.0,
            "comfort": float(llm_brief.comfort_daily_usd if hasattr(llm_brief, "comfort_daily_usd") else (llm_brief.luxury_daily_usd if llm_brief else 220.0)),
            "luxury": float(llm_brief.luxury_daily_usd) if llm_brief else 240.0,
        },
        "connectivity_profile": {
            "intl_airports": llm_brief.airports if llm_brief and llm_brief.airports else [f"{canonical} International Hub"],
            "domestic_airports": [],
            "rail_stations": llm_brief.rail_hubs if llm_brief and llm_brief.rail_hubs else osm_transit[:2] or [f"{canonical} Central Station"],
            "road_gateways": llm_brief.road_gateways if llm_brief and llm_brief.road_gateways else [f"{canonical} Highway Corridor"],
        },
        "permit_requirements": [],
        "popularity_score": 0.78,
        "data_source": "researched_api",
        "query_origin": cleaned,
        "fetched_at": now,
        "updated_at": now,
    }

    await db["researched_destinations"].update_one(
        {"slug": res_slug},
        {"$set": researched_doc},
        upsert=True,
    )
    persisted = await db["researched_destinations"].find_one({"slug": res_slug})
    assert persisted is not None

    # Cache fetched Overpass POIs under this researched destination's ObjectId so workspace maps load immediately
    for idx, poi in enumerate(overpass_pois[:25]):
        osm_key = poi.get("osm_id") or f"res_{res_slug}_{idx}"
        doc_payload = {**poi, "osm_id": osm_key, "dest_id": persisted["_id"]}
        await db["attractions"].update_one(
            {"osm_id": osm_key},
            {"$setOnInsert": doc_payload},
            upsert=True,
        )

    return persisted, True
