"""Modular Trip Knowledge Package section builders with multi-modal routes, 9-category backpack & live FX budgets."""

from __future__ import annotations

import math
import re
from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.currency import convert_amount, get_fx_snapshot, normalize_currency
from app.integrations.openrouter import OpenRouterGateway, wrap_untrusted_text
from app.integrations.osm import ALLOWED_POI_TYPES, is_travel_agency_or_commercial_spam


class _LLMDayActivity(BaseModel):
    timeSlot: str
    title: str
    category: str
    estimatedCost: float = Field(ge=0.0, default=0.0)
    notes: str = ""

    @field_validator("estimatedCost", mode="before")
    @classmethod
    def _coerce_cost(cls, v: Any) -> float:
        if v is None or v == "":
            return 0.0
        try:
            return max(0.0, float(v))
        except (TypeError, ValueError):
            return 0.0

    @field_validator("notes", mode="before")
    @classmethod
    def _coerce_notes(cls, v: Any) -> str:
        return "" if v is None else str(v)


class _LLMDayPlan(BaseModel):
    dayNumber: int = Field(ge=1)
    title: str
    startPoint: str
    endPoint: str
    distanceKm: float = Field(ge=0.0, default=5.0)
    accommodationHint: str
    activities: list[_LLMDayActivity] = Field(min_length=1)
    planBOptions: list[str] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _normalize_aliases(cls, raw: Any) -> Any:
        if not isinstance(raw, dict):
            return raw
        data = dict(raw)
        if "dayNumber" not in data and "day" in data:
            data["dayNumber"] = data["day"]
        if "planBOptions" not in data:
            if isinstance(data.get("planB"), list):
                data["planBOptions"] = data["planB"]
            elif isinstance(data.get("planB"), str):
                data["planBOptions"] = [data["planB"]]
        if "startPoint" not in data:
            data["startPoint"] = str(data.get("start") or data.get("endPoint") or "City Center")
        if "endPoint" not in data:
            data["endPoint"] = str(data.get("end") or data.get("startPoint") or "City Center")
        if "accommodationHint" not in data:
            data["accommodationHint"] = "Central neighborhood stay near transit."
        # Convert legacy morning/afternoon/evening dict layout if an LLM emits it
        if not data.get("activities"):
            converted: list[dict[str, Any]] = []
            for period, slot_t, cat in (
                ("morning", "09:00 AM", "exploration"),
                ("afternoon", "01:30 PM", "culture"),
                ("evening", "06:00 PM", "cuisine"),
            ):
                block = data.get(period)
                if isinstance(block, dict) and block.get("activity"):
                    converted.append(
                        {
                            "timeSlot": slot_t,
                            "title": str(block["activity"])[:160],
                            "category": cat,
                            "estimatedCost": 0.0,
                            "notes": str(block.get("distance") or ""),
                        }
                    )
                    if block.get("planB"):
                        data.setdefault("planBOptions", []).append(str(block["planB"]))
                elif isinstance(block, str) and block.strip():
                    converted.append(
                        {
                            "timeSlot": slot_t,
                            "title": block.strip()[:160],
                            "category": cat,
                            "estimatedCost": 0.0,
                            "notes": "",
                        }
                    )
            if converted:
                data["activities"] = converted
        if not data.get("title"):
            day_n = data.get("dayNumber", 1)
            data["title"] = f"Day {day_n}: {data.get('endPoint', 'Local Exploration')}"
        return data


class _LLMItinerarySection(BaseModel):
    dayPlans: list[_LLMDayPlan]


class _LLMConnectivitySection(BaseModel):
    primaryRoutes: list[str]
    alternativeRoutes: list[str]
    advisoryNote: str


class _LLMBackpackItem(BaseModel):
    item: str
    categoryNote: str = ""


class _LLMBackpackSection(BaseModel):
    essentialDocuments: list[_LLMBackpackItem] = Field(default_factory=list)
    clothing: list[_LLMBackpackItem] = Field(default_factory=list)
    footwear: list[_LLMBackpackItem] = Field(default_factory=list)
    personalCare: list[_LLMBackpackItem] = Field(default_factory=list)
    electronics: list[_LLMBackpackItem] = Field(default_factory=list)
    firstAidMedication: list[_LLMBackpackItem] = Field(default_factory=list)
    trekkingAdventure: list[_LLMBackpackItem] = Field(default_factory=list)
    destinationSpecific: list[_LLMBackpackItem] = Field(default_factory=list)
    optionalConvenience: list[_LLMBackpackItem] = Field(default_factory=list)


class _LLMEssentialsSection(BaseModel):
    visaAndEntry: list[str] = Field(default_factory=list)
    permitsAndFees: list[str] = Field(default_factory=list)
    healthAndSafety: list[str] = Field(default_factory=list)
    moneyAndPayments: list[str] = Field(default_factory=list)
    connectivityAndPower: list[str] = Field(default_factory=list)
    localCustomsAndRules: list[str] = Field(default_factory=list)
    emergencyNumbers: list[str] = Field(default_factory=list)


_INDIA_HUB_NAMES: frozenset[str] = frozenset(
    {
        "mumbai",
        "delhi",
        "new delhi",
        "bengaluru",
        "bangalore",
        "hyderabad",
        "chennai",
        "kolkata",
        "pune",
        "jaipur",
        "lucknow",
        "ahmedabad",
        "goa",
        "kochi",
        "chandigarh",
        "guwahati",
        "patna",
        "bhopal",
        "indore",
        "varanasi",
        "surat",
        "udaipur",
        "rishikesh",
        "dehradun",
        "manali",
        "shimla",
        "leh",
        "srinagar",
    }
)


def _deterministic_essentials(
    *,
    destination: dict[str, Any],
    trip: dict[str, Any],
    weather: dict[str, Any],
) -> dict[str, list[str]]:
    """Build grounded destination essentials, permits, safety, connectivity & money requirements."""
    country = str(destination.get("country") or "Destination")
    country_lower = country.lower()
    region_type = destination.get("region_type", "region")
    max_elev = int(destination.get("elevation_range_m", {}).get("max", 0) or 0)
    origin = str(trip.get("origin_location") or "").strip()
    is_india = "india" in country_lower
    is_nepal = "nepal" in country_lower

    permits = [
        f"{p['name']} ({p.get('authority', 'Local Authority')}): {p.get('notes', 'Carry ID copy and booking receipt.')}"
        for p in destination.get("permit_requirements", [])
    ]
    if not permits:
        permits = [
            "No restricted conservation pass listed; carry valid photo ID for monument counters, hotels, and transit checks."
        ]

    visa_entry = [
        "Carry government photo ID (or passport with 6+ months validity for international borders) plus printed and offline copies."
    ]
    if is_nepal:
        visa_entry.append("Indian citizens can enter Nepal with valid Passport or Voter ID; other nationalities obtain Visa-on-Arrival / e-Visa.")
    elif is_india:
        visa_entry.append("International visitors require valid Indian e-Visa or passport visa; domestic travelers need Aadhaar/Driver's License/Passport.")
    elif origin:
        visa_entry.append(f"Check embassy entry & transit visa requirements between {origin} and {country} prior to departure.")

    health_safety = [
        f"Current conditions: {weather.get('conditionsSummary', 'Seasonal climate')}. Hydrate consistently and pack oral rehydration salts.",
        "Use sealed or UV-purified drinking water; carry any personal prescription medication in original labeled strips.",
    ]
    if max_elev >= 2500 or region_type == "trek_corridor":
        health_safety.append(
            f"Altitude advisory (up to {max_elev}m): ascend gradually, monitor hydration, and confirm rescue/medical insurance."
        )

    if is_india:
        money = [
            "INR (₹) is used everywhere. UPI works broadly in cities; carry ₹2,000–₹4,000 cash for heritage bazaars, autos, and remote towns.",
            "Airport/city ATMs support Visa/Mastercard; notify your bank before international travel.",
        ]
        conn = [
            "4G/5G coverage via Airtel or Jio (airport SIM kiosk with passport copy); download offline OpenStreetMap tiles before excursions.",
            "Power plugs: Type C, D, and M (230V / 50Hz). Carry a 10,000+ mAh power bank.",
        ]
        emerg = ["All-in-One Emergency: 112", "Tourist Helpline (India): 1363", "Medical Ambulance: 108"]
    elif is_nepal:
        money = [
            "NPR (Nepalese Rupee) is legal tender; Indian ₹100 notes are widely accepted (₹500/₹2000 restrictions apply). Cash is essential outside Kathmandu/Pokhara.",
            "Keep small denomination cash for temple entries, cabs, and trailside teahouses.",
        ]
        conn = [
            "Ncell or Nepal Telecom tourist SIM/eSIM available at Tribhuvan Airport arrival hall (passport + photo required).",
            "Power plugs: Type C, D, and M (230V / 50Hz); load shedding backups vary in mountain hubs.",
        ]
        emerg = ["Nepal Police: 100", "Tourist Police: 1144", "Medical Ambulance: 102"]
    else:
        currency_hint = trip.get("currency_code", "USD")
        money = [
            f"Budget currency configured in {currency_hint}; keep a mix of contactless cards and local small bills for markets and transit.",
            "Withdraw cash from bank-affiliated ATMs rather than standalone tourist kiosks.",
        ]
        conn = [
            "Confirm local eSIM or airport prepaid SIM roaming before arrival and cache offline OpenStreetMap + Trip Kit.",
            "Pack a universal travel adapter and surge-safe power bank.",
        ]
        emerg = ["Local Police / Medical / Fire: verify 112 / 911 / regional helpline upon hotel check-in."]

    customs = [
        "Remove shoes and cover shoulders/knees at temples, shrines, and heritage mosques.",
        "Confirm photography rules before capturing religious rituals or local residents; carry a reusable bag to reduce single-use plastic.",
    ]

    return {
        "visaAndEntry": visa_entry,
        "permitsAndFees": permits,
        "healthAndSafety": health_safety,
        "moneyAndPayments": money,
        "connectivityAndPower": conn,
        "localCustomsAndRules": customs,
        "emergencyNumbers": emerg,
    }


async def build_essentials_section(
    *,
    destination: dict[str, Any],
    trip: dict[str, Any],
    weather: dict[str, Any],
    gateway: OpenRouterGateway,
) -> tuple[dict[str, list[str]], str]:
    det = _deterministic_essentials(destination=destination, trip=trip, weather=weather)
    if not gateway.is_available:
        return det, "stored_db"

    system_prompt = (
        f"Provide practical, factual travel requirements and destination essentials for {destination['name']}, {destination.get('country', '')}.\n"
        "Include concise bullet points (max 3-4 bullets per category, 1 sentence each) covering entry/IDs, permits, health/safety, "
        "local cash/card payments, SIM/eSIM/power plug specs, etiquette/rules, and official emergency numbers."
    )
    user_prompt = (
        f"Destination: {destination['name']}, {destination.get('country', '')} ({destination.get('region_type')})\n"
        f"Origin: {trip.get('origin_location') or 'Not specified'}, TravelerType: {trip.get('traveler_type')}\n"
        f"Weather: {weather.get('conditionsSummary')}, Permits: {[p.get('name') for p in destination.get('permit_requirements', [])]}"
    )
    llm_ess = await gateway.generate_structured(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        response_model=_LLMEssentialsSection,
        temperature=0.2,
        max_tokens=1500,
    )
    if llm_ess is None:
        return det, "stored_db"

    return {
        "visaAndEntry": llm_ess.visaAndEntry or det["visaAndEntry"],
        "permitsAndFees": llm_ess.permitsAndFees or det["permitsAndFees"],
        "healthAndSafety": llm_ess.healthAndSafety or det["healthAndSafety"],
        "moneyAndPayments": llm_ess.moneyAndPayments or det["moneyAndPayments"],
        "connectivityAndPower": llm_ess.connectivityAndPower or det["connectivityAndPower"],
        "localCustomsAndRules": llm_ess.localCustomsAndRules or det["localCustomsAndRules"],
        "emergencyNumbers": llm_ess.emergencyNumbers or det["emergencyNumbers"],
    }, "ai_estimate"


def _resolve_activity_coords(
    title: str,
    fallback_coords: list[float] | tuple[float, float],
    pois: list[dict[str, Any]],
    waypoints: list[dict[str, Any]],
) -> list[float]:
    """Match an activity title to the closest named POI or waypoint coordinate."""
    tokens = {
        tok
        for tok in re.findall(r"[a-z]{4,}", title.lower())
        if tok not in {"visit", "explore", "walk", "dinner", "lunch", "breakfast", "hotel", "local", "market", "tour"}
    }
    if tokens:
        best_score = 0
        best_coords: list[float] | None = None
        for entry in [*pois, *waypoints]:
            ename = str(entry.get("name") or "").lower()
            ecoords = entry.get("coords")
            if not ename or not isinstance(ecoords, (list, tuple)) or len(ecoords) != 2:
                continue
            overlap = sum(1 for tok in tokens if tok in ename)
            if overlap > best_score:
                best_score = overlap
                best_coords = [float(ecoords[0]), float(ecoords[1])]
        if best_coords is not None:
            return best_coords
    return [float(fallback_coords[0]), float(fallback_coords[1])]


def _haversine_km(c1: tuple[float, float] | list[float], c2: tuple[float, float] | list[float]) -> float:
    lon1, lat1 = float(c1[0]), float(c1[1])
    lon2, lat2 = float(c2[0]), float(c2[1])
    r = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lon = math.radians(lon2 - lon1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(d_lon / 2) ** 2
    )
    return round(2 * r * math.asin(min(1.0, math.sqrt(a))), 1)


def _interpolated_arc(
    c1: tuple[float, float] | list[float],
    c2: tuple[float, float] | list[float],
    steps: int = 8,
) -> list[list[float]]:
    """Build a subtle great-circle style curved path so air corridors are clearly distinct from road paths."""
    lon1, lat1 = float(c1[0]), float(c1[1])
    lon2, lat2 = float(c2[0]), float(c2[1])
    dist = _haversine_km((lon1, lat1), (lon2, lat2))
    arc_height = min(4.5, max(0.08, dist * 0.0009))
    pts: list[list[float]] = []
    for i in range(steps + 1):
        t = i / steps
        lon = lon1 + (lon2 - lon1) * t
        lat = lat1 + (lat2 - lat1) * t + math.sin(math.pi * t) * arc_height
        pts.append([round(lon, 5), round(lat, 5)])
    return pts


def _traveler_guidance(traveler_type: str, budget_tier: str = "moderate") -> dict[str, Any]:
    tier_stay_override = {
        "budget": "Hostel dorm, backpacker guesthouse, or budget homestay",
        "moderate": "Private budget hotel room or comfortable guesthouse",
        "comfort": "3-4 star quality hotel or spacious private suite",
        "luxury": "5-star heritage palace, boutique luxury lodge, or curated resort",
    }
    guidance_map: dict[str, dict[str, Any]] = {
        "solo_backpacker": {
            "stayHint": "Shared hostel dormitory, backpacker bunk, or homestay",
            "paceFactor": 1.1,
            "preferredModes": ["train", "road", "walking", "hiking_trail"],
            "focus": "public buses & sleeper rail, hostel beds, free neighborhood walks",
        },
        "couple": {
            "stayHint": "Boutique heritage room or cozy scenic private stay",
            "paceFactor": 0.95,
            "preferredModes": ["air", "train", "road", "walking"],
            "focus": "shared private room value, scenic viewpoints, balanced dining",
        },
        "family": {
            "stayHint": "Family suite or spacious multi-bed hotel near transit & clinics",
            "paceFactor": 0.85,
            "preferredModes": ["air", "train", "road"],
            "focus": "group-friendly stays, child amenities, low-stress transfers & rest breaks",
        },
        "friends_group": {
            "stayHint": "Multi-bed hostel room, group guesthouse, or shared cabin",
            "paceFactor": 1.05,
            "preferredModes": ["train", "road", "walking"],
            "focus": "split cab/stay costs across the group, lively local eateries & excursions",
        },
        "adventure": {
            "stayHint": "Basecamp lodge or outdoor camp near trailheads",
            "paceFactor": 1.15,
            "preferredModes": ["road", "hiking_trail", "walking"],
            "focus": "outdoor excursions, sunrise trailheads, required adventure permits & gear",
        },
        "trekker": {
            "stayHint": "Mountain teahouse, alpine refuge, or trailhead lodge",
            "paceFactor": 1.0,
            "preferredModes": ["road", "hiking_trail", "walking"],
            "focus": "acclimatization stages, permit compliance, mountain weather contingencies",
        },
        "budget": {
            "stayHint": "Clean dormitory bed, hostel, or local homestay",
            "paceFactor": 1.0,
            "preferredModes": ["train", "road", "walking"],
            "focus": "public transit, shared transfers, street food/local thalis, zero-fee walks",
        },
        "luxury": {
            "stayHint": "5-star heritage palace, luxury boutique hotel, or curated resort",
            "paceFactor": 0.85,
            "preferredModes": ["air", "road"],
            "focus": "private chauffeur transfers, premier dining, guided priority access",
        },
        "senior": {
            "stayHint": "Accessible elevator-equipped hotel with step-free entry & nearby medical aid",
            "paceFactor": 0.72,
            "preferredModes": ["air", "train", "road"],
            "focus": "gentle short walks, minimal stairs, comfortable door-to-door cabs",
        },
        "first_time": {
            "stayHint": "Central well-connected hotel with easy orientation",
            "paceFactor": 0.95,
            "preferredModes": ["air", "train", "road", "walking"],
            "focus": "landmark highlights, straightforward transit routes, reliable neighborhoods",
        },
    }
    base = dict(guidance_map.get(traveler_type or "solo_backpacker", guidance_map["solo_backpacker"]))
    if budget_tier in tier_stay_override and (traveler_type not in ("trekker", "senior") or budget_tier != "budget"):
        base["stayHint"] = tier_stay_override[budget_tier]
    return base


def build_overview_section(
    *,
    destination: dict[str, Any],
    trip: dict[str, Any],
    weather: dict[str, Any],
) -> dict[str, Any]:
    elev = destination.get("elevation_range_m", {"min": 0, "max": 0})
    traveler_type = trip.get("traveler_type", "solo_backpacker")
    group_size = int(trip.get("group_size", 1) or 1)
    guidance = _traveler_guidance(traveler_type)
    return {
        "destinationName": destination["name"],
        "country": destination["country"],
        "regionType": destination["region_type"],
        "difficultyLevel": destination.get("difficulty_level", "moderate"),
        "elevationRangeM": elev,
        "terrainTags": destination.get("terrain_tags", []),
        "originLocation": trip.get("origin_location") or "Not specified (generic departure assumed)",
        "durationDays": trip["duration_days"],
        "travelStyle": trip.get("travel_style", "balanced"),
        "travelerType": traveler_type,
        "groupSize": group_size,
        "waypoints": trip.get("waypoints", []),
        "preferredTransportModes": trip.get("preferred_transport_modes", guidance["preferredModes"]),
        "summary": destination["summary"],
        "suitabilityHighlights": [
            f"Tailored for: {traveler_type.replace('_', ' ').title()} ({group_size} traveler{'s' if group_size > 1 else ''}) — {guidance['focus']}.",
            f"Best seasons: {', '.join(destination.get('best_seasons', [])[:5]) or 'Year-round'}",
            f"Weather outlook: {weather.get('conditionsSummary', 'Seasonal baseline')}",
            *(weather.get("advisories", [])[:2]),
        ],
    }


def build_route_segments(
    *,
    destination: dict[str, Any],
    trip: dict[str, Any],
    origin_coords: tuple[float, float] | None = None,
    waypoint_coords: dict[str, tuple[float, float]] | None = None,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Construct honest multi-modal map segments (air, train, road, walking, hiking_trail) + unmapped stop list."""
    origin_label = (trip.get("origin_location") or "").strip()
    dest_name = destination["name"]
    dest_coords = tuple(destination["geo_coords"]["coordinates"])
    waypoints = destination.get("route_waypoints", [])
    custom_stops = trip.get("waypoints", []) or []
    preferred_modes = set(trip.get("preferred_transport_modes") or ["air", "train", "road", "walking"])
    traveler_type = trip.get("traveler_type", "solo_backpacker")
    profile = destination.get("connectivity_profile", {})
    intl_airports = profile.get("intl_airports", [])
    rail = profile.get("rail_stations", [])
    roads = profile.get("road_gateways", [])
    geo_map = waypoint_coords or {}
    unmapped_stops: list[str] = []

    segments: list[dict[str, Any]] = []

    # 1. Origin -> Destination corridor ONLY when authentic geocoded origin coordinates exist (never fabricate fake vectors)
    if origin_label and origin_coords is not None:
        from_c = [float(origin_coords[0]), float(origin_coords[1])]
        to_c = [float(dest_coords[0]), float(dest_coords[1])]
        dist_origin = max(5.0, _haversine_km(from_c, to_c))
        if dist_origin >= 8.0:
            if "air" in preferred_modes and (dist_origin >= 650 or "train" not in preferred_modes):
                long_haul_mode = "air"
            elif "train" in preferred_modes and rail:
                long_haul_mode = "train"
            elif "road" in preferred_modes:
                long_haul_mode = "road"
            else:
                long_haul_mode = "air" if "air" in preferred_modes else "train"

            speed_kmh = 720.0 if long_haul_mode == "air" else (72.0 if long_haul_mode == "train" else 48.0)
            hub_label = (
                intl_airports[0]
                if long_haul_mode == "air" and intl_airports
                else (rail[0] if long_haul_mode == "train" and rail else dest_name)
            )
            coords_poly = (
                _interpolated_arc(from_c, to_c) if long_haul_mode == "air" else [from_c, to_c]
            )
            segments.append(
                {
                    "id": "seg_origin_hub",
                    "mode": long_haul_mode,
                    "title": f"{long_haul_mode.title()} corridor: {origin_label} → {hub_label}",
                    "fromName": origin_label,
                    "toName": hub_label,
                    "fromCoords": from_c,
                    "toCoords": to_c,
                    "coordinates": coords_poly,
                    "distanceKm": dist_origin,
                    "estimatedHours": round(max(0.8, dist_origin / speed_kmh), 1),
                    "epistemicStatus": "assumed",
                    "geometryType": "endpoint_corridor",
                    "isAlternative": False,
                    "notes": (
                        f"Indicative great-circle air corridor into {hub_label}; actual flight paths and schedules vary."
                        if long_haul_mode == "air"
                        else f"Estimated {long_haul_mode} corridor (endpoint-to-endpoint estimate; confirm live timetable)."
                    ),
                }
            )
            # Alternative overland option when user starts overland or wants backup
            if long_haul_mode == "air" and ("train" in preferred_modes or "road" in preferred_modes):
                alt_mode = "train" if (rail and "train" in preferred_modes) else "road"
                alt_speed = 68.0 if alt_mode == "train" else 44.0
                segments.append(
                    {
                        "id": "seg_origin_alt",
                        "mode": alt_mode,
                        "title": f"Alternate overland ({alt_mode}): {origin_label} → {dest_name}",
                        "fromName": origin_label,
                        "toName": dest_name,
                        "fromCoords": from_c,
                        "toCoords": to_c,
                        "coordinates": [from_c, to_c],
                        "distanceKm": round(dist_origin * 1.18, 1),
                        "estimatedHours": round(max(1.5, (dist_origin * 1.18) / alt_speed), 1),
                        "epistemicStatus": "assumed",
                        "geometryType": "endpoint_indicative",
                        "isAlternative": True,
                        "notes": "Lower-fare overland alternative; approximate endpoint corridor without turn-by-turn routing.",
                    }
                )
    elif origin_label:
        unmapped_stops.append(f"Origin '{origin_label}' (could not be geocoded; corridor line omitted)")

    # 2. Local curated waypoints & geocoded custom intermediate stops
    is_trek = destination.get("region_type") == "trek_corridor"
    nodes: list[tuple[str, list[float]]] = []
    if origin_coords is not None and not custom_stops and not waypoints:
        pass
    nodes.append((dest_name, [float(dest_coords[0]), float(dest_coords[1])]))

    for stop_name in custom_stops[:5]:
        cleaned = str(stop_name).strip()
        if not cleaned:
            continue
        matched_c = geo_map.get(cleaned.lower())
        if matched_c is not None:
            nodes.append((cleaned, [float(matched_c[0]), float(matched_c[1])]))
        else:
            unmapped_stops.append(cleaned)

    for wp in waypoints[:6]:
        wp_name = wp.get("name")
        wp_c = wp.get("coords")
        if wp_name and isinstance(wp_c, (list, tuple)) and len(wp_c) == 2:
            c_pair = [float(wp_c[0]), float(wp_c[1])]
            if _haversine_km(c_pair, dest_coords) >= 0.4 or wp_name.lower() != dest_name.lower():
                if not any(n.lower() == wp_name.lower() for n, _ in nodes):
                    nodes.append((wp_name, c_pair))

    for idx in range(len(nodes) - 1):
        n_from, c_from = nodes[idx]
        n_to, c_to = nodes[idx + 1]
        leg_dist = max(0.8, _haversine_km(c_from, c_to))
        if is_trek or ("hiking_trail" in preferred_modes and traveler_type in ("trekker", "adventure") and leg_dist <= 22):
            leg_mode = "hiking_trail"
            speed = 3.2
        elif leg_dist <= 4.0 and "walking" in preferred_modes and traveler_type != "senior":
            leg_mode = "walking"
            speed = 4.2
        elif leg_dist > 140 and "train" in preferred_modes and rail:
            leg_mode = "train"
            speed = 65.0
        else:
            leg_mode = "road" if "road" in preferred_modes else ("train" if "train" in preferred_modes else "walking")
            speed = 34.0
        segments.append(
            {
                "id": f"seg_local_{idx + 1}",
                "mode": leg_mode,
                "title": f"{n_from} → {n_to}",
                "fromName": n_from,
                "toName": n_to,
                "fromCoords": c_from,
                "toCoords": c_to,
                "coordinates": [c_from, c_to],
                "distanceKm": leg_dist,
                "estimatedHours": round(max(0.25, leg_dist / speed), 1),
                "epistemicStatus": "estimated",
                "geometryType": "waypoint_sequence",
                "isAlternative": False,
                "notes": (
                    "Trail corridor segment between mapped waypoints; verify trail & daylight windows locally."
                    if leg_mode == "hiking_trail"
                    else "Walkable local segment; street routing available via OpenStreetMap directions."
                    if leg_mode == "walking"
                    else f"Estimated {leg_mode} leg between stops ({roads[0] if roads else 'regional corridor'})."
                ),
            }
        )

    return segments, unmapped_stops


async def build_connectivity_section(
    *,
    destination: dict[str, Any],
    trip: dict[str, Any],
    gateway: OpenRouterGateway,
    instructions: str | None = None,
    origin_coords: tuple[float, float] | None = None,
    waypoint_coords: dict[str, tuple[float, float]] | None = None,
) -> tuple[dict[str, Any], str]:
    profile = destination.get("connectivity_profile", {})
    origin = trip.get("origin_location") or "Not specified"
    currency = normalize_currency(trip.get("currency_code"), "USD")
    traveler_type = trip.get("traveler_type", "solo_backpacker")
    preferred_modes = trip.get("preferred_transport_modes") or ["air", "train", "road", "walking"]
    intl_airports = profile.get("intl_airports", [])
    dom_airports = profile.get("domestic_airports", [])
    rail = profile.get("rail_stations", [])
    roads = profile.get("road_gateways", [])

    route_segments, unmapped_stops = build_route_segments(
        destination=destination,
        trip=trip,
        origin_coords=origin_coords,
        waypoint_coords=waypoint_coords,
    )

    local_min = convert_amount(15.0, "USD", currency).amount
    local_max = convert_amount(85.0, "USD", currency).amount

    system_prompt = (
        "Summarize practical multi-leg travel routes using ONLY the provided airport, rail, and road hubs. "
        "Adapt recommendations to travelerType and preferredTransportModes. "
        "Do NOT invent live airline flight numbers, train schedules, or guaranteed ticket prices. "
        "Return JSON with primaryRoutes (list[str]), alternativeRoutes (list[str]), advisoryNote (str)."
    )
    user_prompt = (
        f"Origin: {wrap_untrusted_text('ORIGIN', origin, 150)}\n"
        f"Destination: {destination['name']}, {destination['country']}\n"
        f"TravelerType: {traveler_type}, PreferredModes: {preferred_modes}, Waypoints: {trip.get('waypoints', [])}\n"
        f"Intl Airports: {intl_airports}\nDomestic Airports: {dom_airports}\n"
        f"Rail Stations: {rail}\nRoad Gateways: {roads}\n"
        f"Instructions: {wrap_untrusted_text('INSTR', instructions or '', 300)}"
    )
    llm_conn = await gateway.generate_structured(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        response_model=_LLMConnectivitySection,
        temperature=0.2,
        max_tokens=700,
    )

    if llm_conn is not None:
        primary_routes = llm_conn.primaryRoutes
        alt_routes = llm_conn.alternativeRoutes
        advisory = llm_conn.advisoryNote
        source = "ai_estimate"
    else:
        primary_hub = (intl_airports or dom_airports or rail or ["Nearest regional hub"])[0]
        primary_routes = [
            f"Primary approach: {origin} → {primary_hub} ({', '.join(preferred_modes[:3])}; verify live carrier timetables).",
            *([f"Rail / Transit hub: {', '.join(rail[:3])}"] if rail else []),
            *(roads[:2] if roads else [f"Local transfer into central {destination['name']} (~30-75 mins)."]),
        ]
        alt_routes = [
            f"Alternate overland corridor via {(roads[-1] if roads else 'regional rail/highway coach')}."
        ]
        advisory = (
            "Multi-modal route geometry combines stored hubs with OpenStreetMap corridor coordinates; "
            "live carrier schedules and seasonal mountain closures are not queried directly."
        )
        source = "stored_db"

    return {
        "originLocation": origin,
        "intlAirports": intl_airports,
        "domesticAirports": dom_airports,
        "railStations": rail,
        "roadGateways": roads,
        "preferredTransportModes": preferred_modes,
        "routeSegments": route_segments,
        "unmappedStops": unmapped_stops,
        "primaryRoutes": primary_routes,
        "alternativeRoutes": alt_routes,
        "estimatedLocalTransferCost": {
            "min": local_min,
            "max": local_max,
            "currencyCode": currency,
            "epistemicStatus": "estimated",
        },
        "advisoryNote": advisory,
        "freshnessSource": source,
    }, source


_DETERMINISTIC_DAY_THEMES: tuple[tuple[str, list[tuple[str, str, str]]], ...] = (
    (
        "Old Quarter Arrival & Orientation",
        [
            ("09:30 AM", "{place} Historic Center Walk", "heritage"),
            ("01:15 PM", "Regional Street-Food & Traditional Lunch Tasting", "cuisine"),
            ("05:15 PM", "{place} Old Square & Sunset Promenade", "exploration"),
        ],
    ),
    (
        "Civic Landmarks & Cultural Monuments",
        [
            ("09:00 AM", "{place} Signature Palace & Monument Precinct", "culture"),
            ("01:30 PM", "Heritage Courtyard Lunch & Tea Pause", "cuisine"),
            ("04:45 PM", "Civic Museum & Architectural Quarter", "attraction"),
        ],
    ),
    (
        "Artisan Bazaars, Crafts & Living Culture",
        [
            ("09:15 AM", "{place} Traditional Market & Artisan Guild Quarter", "culture"),
            ("01:00 PM", "Neighborhood Cafe & Culinary Tasting", "cuisine"),
            ("05:00 PM", "Evening Cultural Performance or Folk Quarter", "exploration"),
        ],
    ),
    (
        "Parks, Gardens & Panoramic Viewpoints",
        [
            ("08:30 AM", "{place} Botanical Gardens & Scenic Overlook", "nature"),
            ("01:15 PM", "Garden Bistro & Midday Rest Window", "cuisine"),
            ("04:30 PM", "Hilltop / Lakeside Ridge Sunset Loop", "viewpoint"),
        ],
    ),
    (
        "Spiritual Sanctuaries & Neighborhood Discovery",
        [
            ("09:00 AM", "{place} Quiet Sanctuary & Sacred Precinct", "heritage"),
            ("01:30 PM", "Artisanal Bakery & Courtyard Dining", "cuisine"),
            ("04:30 PM", "Bookshop Alley & Slow Riverside Stroll", "exploration"),
        ],
    ),
    (
        "Scenic Outskirts & Slow Final Excursion",
        [
            ("08:45 AM", "{place} Countryside Rim & Morning Countryside Loop", "nature"),
            ("01:15 PM", "Farm-to-Table Outskirts Lunch", "cuisine"),
            ("04:45 PM", "Handicraft Souvenir Quarter & Farewell Dinner", "culture"),
        ],
    ),
)


def _build_deterministic_day_plans(
    *,
    destination: dict[str, Any],
    pois: list[dict[str, Any]],
    duration_days: int,
    currency_code: str,
    exclusions: list[str],
    traveler_type: str = "solo_backpacker",
    budget_tier: str | None = None,
) -> list[dict[str, Any]]:
    waypoints = destination.get("route_waypoints", [])
    base_coords = destination["geo_coords"]["coordinates"]
    attractions = [
        p
        for p in pois
        if p.get("poiType") in ("attraction", "cuisine_restaurant")
        and not is_travel_agency_or_commercial_spam(p.get("name", ""))
    ]
    indoor_pois = [
        p
        for p in pois
        if p.get("indoorFlag") and not is_travel_agency_or_commercial_spam(p.get("name", ""))
    ]
    excl_lower = {e.lower() for e in exclusions}
    resolved_tier = budget_tier or (
        "luxury" if traveler_type == "luxury" else "budget" if traveler_type in ("budget", "solo_backpacker") else "moderate"
    )
    guidance = _traveler_guidance(traveler_type, resolved_tier)

    used_poi_names: set[str] = set()
    poi_cursor = 0

    def _next_unused_poi(preferred_types: tuple[str, ...]) -> dict[str, Any] | None:
        nonlocal poi_cursor
        for candidate in attractions:
            cname = candidate.get("name", "").lower()
            if cname not in used_poi_names and candidate.get("poiType") in preferred_types:
                used_poi_names.add(cname)
                return candidate
        while poi_cursor < len(attractions):
            cand = attractions[poi_cursor]
            poi_cursor += 1
            cname = cand.get("name", "").lower()
            if cname not in used_poi_names:
                used_poi_names.add(cname)
                return cand
        return None

    day_plans: list[dict[str, Any]] = []
    stay_areas = ("Central Heritage Quarter", "Parkside & Quiet Lane", "Riverside Promenade", "Old Town Core")
    for day in range(1, duration_days + 1):
        if waypoints:
            wp_idx = min(len(waypoints) - 1, int((day - 1) * len(waypoints) / max(1, duration_days)))
            next_idx = min(len(waypoints) - 1, wp_idx + (1 if day < duration_days else 0))
            wp_start = waypoints[wp_idx]
            wp_end = waypoints[next_idx]
            start_name = wp_start["name"]
            end_name = wp_end["name"]
            day_coords = wp_end["coords"]
            elevation_m = wp_end.get("elevation_m")
            raw_dist = 12.0 if start_name != end_name else 4.5 + ((day % 3) * 1.5)
        else:
            start_name = destination["name"]
            end_name = destination["name"]
            day_coords = base_coords
            elevation_m = destination.get("elevation_range_m", {}).get("min")
            raw_dist = 5.0 + ((day % 4) * 1.8)

        distance_km = round(raw_dist * float(guidance["paceFactor"]), 1)
        theme_title, theme_slots = _DETERMINISTIC_DAY_THEMES[(day - 1) % len(_DETERMINISTIC_DAY_THEMES)]

        if resolved_tier == "budget" or traveler_type in ("budget", "solo_backpacker"):
            cost_mult = 0.45
        elif resolved_tier == "comfort":
            cost_mult = 1.25
        elif resolved_tier == "luxury" or traveler_type == "luxury":
            cost_mult = 1.75
        else:
            cost_mult = 0.9

        day_activities: list[dict[str, Any]] = []
        for s_idx, (slot_time, template_title, default_cat) in enumerate(theme_slots):
            wanted_types = ("cuisine_restaurant",) if default_cat == "cuisine" else ("attraction",)
            poi = _next_unused_poi(wanted_types)
            fallback_title = template_title.format(place=end_name)
            if day > len(_DETERMINISTIC_DAY_THEMES) and poi is None:
                fallback_title = f"{fallback_title} (Neighborhood Loop {day})"
            title = poi["name"] if poi else fallback_title
            p_coords = poi["coords"] if poi else day_coords
            cat = poi["poiType"] if poi else default_cat
            if any(ex in title.lower() or ex in cat.lower() for ex in excl_lower):
                title = f"Quiet Park & Scenic Walk in {end_name} (Day {day})"
                cat = "nature"
            base_act_usd = 2.0 if (resolved_tier == "budget" and s_idx != 1) else (6.5 if s_idx == 1 else 7.5)
            est_cost = convert_amount(base_act_usd * cost_mult, "USD", currency_code).amount
            note = (
                f"Low-stair gentle pace around {end_name}; private cab transfer recommended."
                if traveler_type == "senior"
                else f"Family-friendly schedule in {end_name} with afternoon rest break."
                if traveler_type == "family"
                else f"Day {day} highlight in {end_name}; estimated local entry/meal spend."
            )
            day_activities.append(
                {
                    "timeSlot": slot_time,
                    "title": title,
                    "category": cat,
                    "coords": p_coords,
                    "estimatedCost": est_cost,
                    "notes": note,
                }
            )

        backup_poi = indoor_pois[(day - 1) % len(indoor_pois)]["name"] if indoor_pois else None
        plan_b = [
            f"Weather/rest backup: {backup_poi}"
            if backup_poi
            else f"Indoor museum gallery or quiet cafe afternoon in {end_name} ({theme_title.lower()})."
        ]
        if destination.get("region_type") == "trek_corridor":
            plan_b.append("Altitude/weather contingency: add acclimatization rest or descend to lower roadhead.")
        if traveler_type in ("senior", "family"):
            plan_b.append("Step-free standby near main transit corridor and pharmacy.")

        stay_zone = stay_areas[(day - 1) % len(stay_areas)]
        day_plans.append(
            {
                "dayNumber": day,
                "title": f"Day {day}: {start_name} → {end_name} ({theme_title})"
                if start_name != end_name
                else f"Day {day}: {end_name} — {theme_title}",
                "startPoint": start_name,
                "endPoint": end_name,
                "elevationM": elevation_m,
                "distanceKm": distance_km,
                "coords": day_coords,
                "accommodationHint": f"{guidance['stayHint']} near {stay_zone}, {end_name}",
                "activities": day_activities,
                "planBOptions": plan_b,
            }
        )
    return day_plans


async def build_day_plans_section(
    *,
    destination: dict[str, Any],
    pois: list[dict[str, Any]],
    trip: dict[str, Any],
    weather: dict[str, Any],
    exclusions: list[str],
    gateway: OpenRouterGateway,
    target_day: int | None = None,
    existing_days: list[dict[str, Any]] | None = None,
    instructions: str | None = None,
) -> tuple[list[dict[str, Any]], str]:
    duration_days = int(trip["duration_days"])
    currency = normalize_currency(trip.get("currency_code"), "USD")
    traveler_type = trip.get("traveler_type", "solo_backpacker")
    deterministic_days = _build_deterministic_day_plans(
        destination=destination,
        pois=pois,
        duration_days=duration_days,
        currency_code=currency,
        exclusions=exclusions,
        traveler_type=traveler_type,
        budget_tier=trip.get("budget_tier"),
    )

    day_range_text = f"ONLY Day {target_day}" if target_day else f"ALL {duration_days} distinct days (dayNumber 1..{duration_days})"
    waypoints_hint = [w["name"] for w in destination.get("route_waypoints", [])]
    poi_names = [
        f"{p['name']} ({p['poiType']})"
        for p in pois
        if not is_travel_agency_or_commercial_spam(p.get("name", ""))
    ][:24]

    system_prompt = (
        f"Generate {day_range_text} of an authentic, non-repetitive travel itinerary for {destination['name']}, {destination.get('country', '')}.\n"
        f"CRITICAL QUALITY RULES:\n"
        f"1. Every single day MUST feature DIFFERENT real landmarks, historical sites, neighborhoods, markets, and dining areas specific to {destination['name']}. NEVER repeat the same activity title, day title, or Plan B across multiple days.\n"
        f"2. NEVER include travel agencies, tour operator offices, taxi companies, or visa shops as attractions or activities.\n"
        f"3. Tailor pacing, rest windows, transit, and stay areas specifically for travelerType='{traveler_type}' (groupSize={trip.get('group_size', 1)}, currency='{currency}').\n"
        f"4. Respect exclusions strictly: {exclusions}.\n"
        f"5. Include 3-4 well-paced activities per day and keep each activity's notes concise (under 18 words).\n"
        f"6. Set realistic PER-PERSON activity estimatedCost in '{currency}' matching budgetTier='{trip.get('budget_tier', 'moderate')}' (public walks/bazaars/views are 0; typical entry tickets & meals are modest local rates, NEVER full-trip totals).\n"
        f"7. Output JSON with root key 'dayPlans' containing list of objects with exact keys: "
        f"dayNumber (int), title (str), startPoint (str), endPoint (str), distanceKm (float), accommodationHint (str), "
        f"activities (list of {{timeSlot, title, category, estimatedCost, notes}}), planBOptions (list[str])."
    )
    user_prompt = (
        f"Destination: {destination['name']}, {destination.get('country', '')} ({destination['region_type']}), Difficulty: {destination.get('difficulty_level')}\n"
        f"Currency: {currency}, BudgetTier: {trip.get('budget_tier', 'moderate')}, Style: {trip.get('travel_style')}, Weather: {weather.get('conditionsSummary')}\n"
        f"Waypoints: {waypoints_hint}, CustomStops: {trip.get('waypoints', [])}\n"
        f"Known Authentic POIs: {poi_names}\n"
        f"Custom Instructions: {wrap_untrusted_text('ITIN_INSTR', instructions or '', 400)}"
    )

    token_budget = min(7000, max(3600, duration_days * 750))
    llm_res = await gateway.generate_structured(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        response_model=_LLMItinerarySection,
        temperature=0.35,
        max_tokens=token_budget,
    )

    if llm_res is None:
        if target_day and existing_days:
            merged = list(existing_days)
            for idx, d in enumerate(merged):
                if d.get("dayNumber") == target_day:
                    merged[idx] = deterministic_days[target_day - 1]
            return merged, "stored_db"
        return deterministic_days, "stored_db"

    base_coords = destination["geo_coords"]["coordinates"]
    dest_waypoints = destination.get("route_waypoints", [])

    def _sanitize_activities(acts: list[_LLMDayActivity], ref_day: dict[str, Any], seen_titles: set[str]) -> list[dict[str, Any]]:
        cleaned_list: list[dict[str, Any]] = []
        ref_acts = ref_day.get("activities", [])
        day_fallback_coords = ref_day.get("coords", base_coords)
        budget_tier_val = trip.get("budget_tier") or "moderate"
        max_ai_act_cost = (
            convert_amount(25.0, "USD", currency).amount
            if budget_tier_val == "budget"
            else convert_amount(150.0, "USD", currency).amount
        )
        for a_idx, a in enumerate(acts):
            act_title = a.title.strip()
            norm_key = act_title.lower()
            if is_travel_agency_or_commercial_spam(act_title) or norm_key in seen_titles:
                if a_idx < len(ref_acts):
                    fallback_act = dict(ref_acts[a_idx])
                    seen_titles.add(fallback_act["title"].lower())
                    cleaned_list.append(fallback_act)
                continue
            seen_titles.add(norm_key)
            matched_coords = _resolve_activity_coords(
                act_title, day_fallback_coords, pois, dest_waypoints
            )
            cleaned_list.append(
                {
                    "timeSlot": a.timeSlot,
                    "title": act_title,
                    "category": a.category,
                    "coords": matched_coords,
                    "estimatedCost": round(min(max(0.0, float(a.estimatedCost)), max_ai_act_cost), 2),
                    "notes": a.notes,
                }
            )
        return cleaned_list or ref_acts

    if target_day and existing_days:
        merged = list(existing_days)
        chosen = next((d for d in llm_res.dayPlans if d.dayNumber == target_day), llm_res.dayPlans[0])
        ref = deterministic_days[target_day - 1]
        seen_other = {
            act.get("title", "").lower()
            for d in merged
            if d.get("dayNumber") != target_day
            for act in d.get("activities", [])
        }
        formatted_day = {
            "dayNumber": target_day,
            "title": chosen.title,
            "startPoint": chosen.startPoint,
            "endPoint": chosen.endPoint,
            "elevationM": ref.get("elevationM"),
            "distanceKm": chosen.distanceKm,
            "coords": ref.get("coords", base_coords),
            "accommodationHint": chosen.accommodationHint,
            "activities": _sanitize_activities(chosen.activities, ref, seen_other),
            "planBOptions": chosen.planBOptions or ref["planBOptions"],
        }
        for idx, d in enumerate(merged):
            if d.get("dayNumber") == target_day:
                merged[idx] = formatted_day
        return merged, "ai_estimate"

    formatted_days: list[dict[str, Any]] = []
    seen_activity_titles: set[str] = set()
    for day_num in range(1, duration_days + 1):
        ref = deterministic_days[day_num - 1]
        match = next((d for d in llm_res.dayPlans if d.dayNumber == day_num), None)
        if match is None:
            formatted_days.append(ref)
        else:
            formatted_days.append(
                {
                    "dayNumber": day_num,
                    "title": match.title,
                    "startPoint": match.startPoint,
                    "endPoint": match.endPoint,
                    "elevationM": ref.get("elevationM"),
                    "distanceKm": match.distanceKm,
                    "coords": ref.get("coords", base_coords),
                    "accommodationHint": match.accommodationHint,
                    "activities": _sanitize_activities(match.activities, ref, seen_activity_titles),
                    "planBOptions": match.planBOptions or ref["planBOptions"],
                }
            )
    return formatted_days, "ai_estimate"


def _deterministic_backpack(
    *,
    destination: dict[str, Any],
    trip: dict[str, Any],
    weather: dict[str, Any],
) -> dict[str, list[dict[str, Any]]]:
    """Build context-aware 9-category backpack checklist tailored to climate, altitude, and traveler archetype."""
    max_elev = int(destination.get("elevation_range_m", {}).get("max", 0) or 0)
    temp_low = float(weather.get("tempLowC", 12.0))
    temp_high = float(weather.get("tempHighC", 24.0))
    precip = str(weather.get("precipLevel", "moderate"))
    traveler_type = trip.get("traveler_type", "solo_backpacker")
    duration = int(trip.get("duration_days", 5))
    is_cold = max_elev >= 2600 or temp_low <= 7.0
    is_warm = temp_high >= 28.0
    is_trek = destination.get("region_type") == "trek_corridor"

    def _item(iid: str, name: str, note: str, prov: str = "stored_db") -> dict[str, Any]:
        return {"id": iid, "item": name, "category_note": note, "checked": False, "provenance": prov}

    essential_documents = [
        _item("doc_id", "Government photo ID / Passport (6+ months validity)", "Carry digital + printed copies"),
        _item("doc_ins", "Travel & medical insurance policy card", f"Verify coverage up to {max(max_elev, 2000)}m altitude"),
        _item("doc_tickets", "Confirmed transit & accommodation vouchers", "Keep accessible in offline Trip Kit"),
    ]
    for idx, perm in enumerate(destination.get("permit_requirements", []), 1):
        essential_documents.append(
            _item(
                f"doc_perm_{idx}",
                f"{perm['name']} ({perm.get('authority', 'Local Authority')})",
                perm.get("notes") or "Required regional entry/trek permit",
                "stored_db",
            )
        )

    clothing = [
        _item("cl_base", f"{min(7, duration)}x breathable tops & quick-dry base layers", f"Temps {temp_low}C – {temp_high}C"),
        _item("cl_rain", "Lightweight windproof / waterproof rain jacket", f"Precipitation level: {precip}"),
    ]
    if is_cold:
        clothing.append(_item("cl_down", "Insulated down jacket, thermal innerwear & warm beanie", f"Cold/elevation up to {max_elev}m"))
    if is_warm:
        clothing.append(_item("cl_sun", "Loose UV-protective linen/cotton shirts & wide-brim hat", "Breathable daytime wear"))

    footwear = [
        _item(
            "fw_main",
            "Broken-in hiking boots" if (is_trek or traveler_type in ("trekker", "adventure")) else "Cushioned supportive walking shoes",
            "Essential for daily city walks or trail grip",
        ),
        _item("fw_socks", f"{min(6, duration)}x cushioned moisture-wicking socks", "Prevents blisters across multi-day routes"),
        _item("fw_sandal", "Lightweight slip-on sandals / room footwear", "For guesthouses, beaches, or temple visits"),
    ]

    personal_care = [
        _item("pc_spf", "SPF50+ broad-spectrum sunscreen & SPF lip balm", "High UV reflection in open air/elevation"),
        _item("pc_hygiene", "Biodegradable soap, travel toothbrush, quick-dry towel", "Compact airline/pack size"),
        _item("pc_sanitizer", "Alcohol hand sanitizer & pocket tissues", "Crucial on trains, buses, and rural stops"),
    ]

    electronics = [
        _item("el_pb", "10,000–20,000mAh power bank & braided charging cable", "Critical for offline navigation & camera use"),
        _item("el_plug", "Universal surge-protected travel adapter", f"Verify plug type for {destination['country']}"),
        _item("el_offline", "Smartphone loaded with Offline Trip Kit & emergency numbers", "Works without roaming signal"),
    ]

    first_aid = [
        _item("fa_meds", "Personal prescription medications (with doctor note)", "Keep in carry-on/daypack"),
        _item("fa_basic", "Blister plasters, antiseptic wipes, ORS hydration sachets", "Treats minor scrapes and fatigue"),
    ]
    if is_cold or max_elev >= 2800:
        first_aid.append(_item("fa_ams", "Altitude sickness guidance + doctor-consulted acetazolamide", "Monitor headaches & SpO2 above 2,800m"))
    if traveler_type == "senior":
        first_aid.append(_item("fa_senior", "Extra blood-pressure/chronic med buffer (+4 days) & knee sleeve", "Vital cushion for schedule delays"))

    trekking_adventure: list[dict[str, Any]] = []
    if is_trek or traveler_type in ("trekker", "adventure"):
        trekking_adventure.extend(
            [
                _item("ta_poles", "Collapsible trekking poles", "Reduces knee strain on steep descents"),
                _item("ta_headlamp", "Headlamp + spare batteries", "Pre-dawn starts & power outages"),
                _item("ta_filter", "Reusable water bottle + purification tablets/filter", "Safe hydration on remote routes"),
                _item("ta_bag", "Sleeping bag rated to -5C/-10C (or thermal liner)", "Unheated alpine huts/teahouses"),
            ]
        )
    else:
        trekking_adventure.append(
            _item("ta_daypack", "Packable 15–20L anti-theft daypack & reusable bottle", "For full-day neighborhood & museum loops", "ai_estimate")
        )

    destination_specific = [
        _item("ds_cash", f"Small local cash bills & local ATM/UPI backup in {destination['country']}", "Useful at markets, tolls, and small kiosks"),
        _item("ds_modest", "Scarf/shawl for heritage monuments, temples, or chilly evenings", "Covers shoulders/wind protection cleanly", "ai_estimate"),
    ]
    if traveler_type == "family":
        destination_specific.append(_item("ds_kids", "Child snacks, wet wipes, & lightweight travel card game", "Smooths train/flight waiting windows", "ai_estimate"))
    if traveler_type == "solo_backpacker":
        destination_specific.append(_item("ds_lock", "TSA hostel locker padlock & doorstop alarm", "Extra dorm/transit peace of mind", "ai_estimate"))

    optional_convenience = [
        _item("oc_ear", "Noise-canceling earplugs & sleep eye mask", "For overnight trains, hostels, or flights", "ai_estimate"),
        _item("oc_cubes", "Compression packing cubes & laundry dry-bag", "Keeps gear organized inside main pack", "ai_estimate"),
        _item("oc_journal", "Compact travel notebook or e-reader", "Field notes and quiet evenings", "ai_estimate"),
    ]

    return {
        "essential_documents": essential_documents,
        "clothing": clothing,
        "footwear": footwear,
        "personal_care": personal_care,
        "electronics": electronics,
        "first_aid_medication": first_aid,
        "trekking_adventure": trekking_adventure,
        "destination_specific": destination_specific,
        "optional_convenience": optional_convenience,
    }


async def build_backpack_section(
    *,
    destination: dict[str, Any],
    trip: dict[str, Any],
    weather: dict[str, Any],
    gateway: OpenRouterGateway,
    instructions: str | None = None,
) -> tuple[dict[str, list[dict[str, Any]]], str]:
    det = _deterministic_backpack(destination=destination, trip=trip, weather=weather)
    if not gateway.is_available:
        return det, "stored_db"

    traveler_type = trip.get("traveler_type", "solo_backpacker")
    system_prompt = (
        "Generate a practical 9-category travel packing checklist as JSON matching keys: "
        "essentialDocuments, clothing, footwear, personalCare, electronics, firstAidMedication, "
        "trekkingAdventure, destinationSpecific, optionalConvenience. "
        "Provide 4-6 tailored items per category, each {item, categoryNote} with concise 1-sentence notes. "
        "Adapt strictly to travelerType, climate, elevation, permits, and duration."
    )
    user_prompt = (
        f"Destination: {destination['name']} ({destination['region_type']}), Elevation: {destination.get('elevation_range_m')}, "
        f"Days: {trip['duration_days']}, TravelerType: {traveler_type}, Weather: {weather.get('conditionsSummary')}, "
        f"Permits: {[p['name'] for p in destination.get('permit_requirements', [])]}\n"
        f"Instructions: {wrap_untrusted_text('BP_INSTR', instructions or '', 300)}"
    )
    llm_bp = await gateway.generate_structured(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        response_model=_LLMBackpackSection,
        temperature=0.2,
        max_tokens=3200,
    )
    if llm_bp is None:
        return det, "stored_db"

    def _conv(prefix: str, src: list[_LLMBackpackItem], prov: str = "ai_estimate") -> list[dict[str, Any]]:
        return [
            {
                "id": f"{prefix}_{i}",
                "item": x.item,
                "category_note": x.categoryNote,
                "checked": False,
                "provenance": prov,
            }
            for i, x in enumerate(src, 1)
        ]

    return {
        "essential_documents": det["essential_documents"] + _conv("doc_ai", llm_bp.essentialDocuments)[:4],
        "clothing": _conv("cl", llm_bp.clothing) or det["clothing"],
        "footwear": _conv("fw", llm_bp.footwear) or det["footwear"],
        "personal_care": _conv("pc", llm_bp.personalCare) or det["personal_care"],
        "electronics": _conv("el", llm_bp.electronics) or det["electronics"],
        "first_aid_medication": _conv("fa", llm_bp.firstAidMedication) or det["first_aid_medication"],
        "trekking_adventure": _conv("ta", llm_bp.trekkingAdventure) or det["trekking_adventure"],
        "destination_specific": _conv("ds", llm_bp.destinationSpecific) or det["destination_specific"],
        "optional_convenience": _conv("oc", llm_bp.optionalConvenience) or det["optional_convenience"],
    }, "ai_estimate"


def _resolve_daily_cost_usd(
    costs: dict[str, Any],
    budget_tier: str,
) -> float:
    """Resolve daily ground cost in USD for budget / moderate / comfort / luxury."""
    src_curr = normalize_currency(costs.get("currency_code"), "USD")
    raw_budget = float(costs.get("budget") or 24.0)
    raw_moderate = float(costs.get("moderate") or raw_budget * 1.9)
    raw_luxury = float(costs.get("luxury") or raw_moderate * 2.2)

    if budget_tier == "budget":
        picked = raw_budget
    elif budget_tier == "comfort":
        picked = float(costs.get("comfort") or ((raw_moderate + raw_luxury) * 0.48))
    elif budget_tier == "luxury":
        picked = raw_luxury
    else:
        picked = raw_moderate
    return convert_amount(picked, src_curr, "USD").amount


def _tier_strategy(budget_tier: str, traveler_type: str) -> dict[str, Any]:
    """Differentiated accommodation, transit, food, and activity multipliers per tier & profile."""
    strategies: dict[str, dict[str, Any]] = {
        "budget": {
            "label": "Budget / Backpacker (Hostels, Dorms & Public Transit)",
            "stayLabel": "Hostel dorm bed / budget homestay",
            "stayMultiplier": 0.62,
            "lodgingShare": 0.36,
            "foodShare": 0.25,
            "airAllowedByDefault": False,
            "localTransitMult": 0.28,
            "roadMult": 0.32,
            "gearMult": 0.25,
            "contingencyPct": 0.10,
        },
        "moderate": {
            "label": "Moderate (Private Rooms, Guesthouses & Mixed Transit)",
            "stayLabel": "Budget hotel / private guesthouse room",
            "stayMultiplier": 1.0,
            "lodgingShare": 0.42,
            "foodShare": 0.28,
            "airAllowedByDefault": True,
            "localTransitMult": 0.65,
            "roadMult": 0.70,
            "gearMult": 0.55,
            "contingencyPct": 0.12,
        },
        "comfort": {
            "label": "Comfort (Quality Hotels & Flexible Dining/Transit)",
            "stayLabel": "3-4 star hotel / spacious private stay",
            "stayMultiplier": 1.05,
            "lodgingShare": 0.45,
            "foodShare": 0.29,
            "airAllowedByDefault": True,
            "localTransitMult": 1.15,
            "roadMult": 1.15,
            "gearMult": 0.85,
            "contingencyPct": 0.14,
        },
        "luxury": {
            "label": "Premium / Luxury (Heritage Resorts & Private Transfers)",
            "stayLabel": "Luxury resort / 5-star heritage suite",
            "stayMultiplier": 1.15,
            "lodgingShare": 0.48,
            "foodShare": 0.30,
            "airAllowedByDefault": True,
            "localTransitMult": 1.75,
            "roadMult": 1.65,
            "gearMult": 1.25,
            "contingencyPct": 0.15,
        },
    }
    base = dict(strategies.get(budget_tier or "moderate", strategies["moderate"]))
    # Adapt cleanly to traveler profile
    if traveler_type in ("budget", "solo_backpacker") and budget_tier == "moderate":
        base["stayMultiplier"] *= 0.85
        base["localTransitMult"] *= 0.7
    elif traveler_type == "family":
        base["roadMult"] *= 1.15
        base["foodShare"] = min(0.32, base["foodShare"] + 0.02)
    elif traveler_type == "senior":
        base["roadMult"] *= 1.35
        base["localTransitMult"] *= 1.25
        base["stayMultiplier"] *= 1.08
    elif traveler_type in ("trekker", "adventure"):
        base["gearMult"] = max(base["gearMult"], 0.65)
    return base


def build_budget_section(
    *,
    destination: dict[str, Any],
    trip: dict[str, Any],
    day_plans: list[dict[str, Any]],
    budget_tier: str = "moderate",
    origin_coords: tuple[float, float] | list[float] | None = None,
) -> dict[str, Any]:
    currency = normalize_currency(trip.get("currency_code"), "USD")
    duration_days = max(1, int(trip["duration_days"]))
    group_size = max(1, int(trip.get("group_size", 1) or 1))
    traveler_type = trip.get("traveler_type", "solo_backpacker")
    effective_tier = budget_tier or trip.get("budget_tier") or (
        "luxury" if traveler_type == "luxury" else "budget" if traveler_type in ("budget", "solo_backpacker") else "moderate"
    )
    strategy = _tier_strategy(effective_tier, traveler_type)
    preferred_modes = set(trip.get("preferred_transport_modes") or ["air", "train", "road", "walking"])
    budget_limit = float(trip["budget_limit"]) if trip.get("budget_limit") else None
    fx_snap = get_fx_snapshot()

    costs = destination.get("baseline_daily_costs", {})
    daily_tier_usd = _resolve_daily_cost_usd(costs, effective_tier)
    daily_budget_usd = _resolve_daily_cost_usd(costs, "budget")
    daily_base = convert_amount(daily_tier_usd, "USD", currency).amount
    # Regional purchasing power factor so India/Nepal costs scale locally instead of US rates
    region_scale = min(1.4, max(0.24, daily_budget_usd / 42.0))

    origin = (trip.get("origin_location") or "").strip()
    origin_lower = origin.lower()
    dest_country = destination["country"].split("—")[0].strip().lower()
    dest_coords = destination.get("geo_coords", {}).get("coordinates", [0.0, 0.0])
    distance_km = (
        _haversine_km(origin_coords, dest_coords)
        if isinstance(origin_coords, (list, tuple)) and len(origin_coords) == 2
        else None
    )
    same_country = (
        (dest_country in origin_lower)
        or (dest_country == "india" and any(hub in origin_lower for hub in _INDIA_HUB_NAMES))
    ) if origin else False
    is_nearby_regional = (distance_km is not None and distance_km <= 1800.0) or same_country or (
        "nepal" in dest_country and any(hub in origin_lower for hub in _INDIA_HUB_NAMES)
    )
    has_explicit_origin = bool(origin)

    # Distance-calibrated airfare: never charge $520 long-haul flights on domestic/regional or budget trips
    overland_available = bool(preferred_modes & {"train", "road"})
    if "air" not in preferred_modes or not has_explicit_origin:
        airfare_pp_usd = 0.0 if (effective_tier != "luxury" or not has_explicit_origin) else 85.0 * region_scale
    elif effective_tier == "budget":
        if is_nearby_regional or (overland_available and (distance_km is None or distance_km <= 2200.0)):
            airfare_pp_usd = 0.0
        else:
            airfare_pp_usd = 210.0 if (distance_km is not None and distance_km <= 4200.0) else 360.0
    else:
        tier_flight_mult = 1.55 if effective_tier == "luxury" else 1.2 if effective_tier == "comfort" else 1.0
        if distance_km is not None:
            if distance_km <= 350.0:
                airfare_pp_usd = 0.0
            elif distance_km <= 1600.0:
                airfare_pp_usd = round(72.0 * region_scale * tier_flight_mult, 2)
            elif distance_km <= 4500.0:
                airfare_pp_usd = round(215.0 * tier_flight_mult, 2)
            else:
                airfare_pp_usd = round(460.0 * tier_flight_mult, 2)
        elif is_nearby_regional:
            airfare_pp_usd = round(72.0 * region_scale * tier_flight_mult, 2)
        else:
            airfare_pp_usd = round(210.0 * tier_flight_mult, 2)

    train_pp_usd = (24.0 * region_scale) if ("train" in preferred_modes or airfare_pp_usd == 0.0) else 0.0
    road_grp_usd = (42.0 if destination.get("region_type") == "trek_corridor" else 28.0) * region_scale * strategy["roadMult"]
    local_transfers_usd = (14.0 * region_scale * strategy["localTransitMult"]) * group_size

    # Lodging unit calculation:
    # - Budget solo backpacker / student: single hostel dorm bed (~0.55 of private room)
    # - Couple / Family / Friends: shared twin/family rooms (~ceil(group_size / 2))
    if effective_tier == "budget" and traveler_type in ("solo_backpacker", "budget"):
        lodging_units = float(group_size)
        stay_mult = strategy["stayMultiplier"]
    else:
        lodging_units = float(max(1, math.ceil(group_size / 2))) if group_size > 1 else 1.0
        stay_mult = strategy["stayMultiplier"]

    lodging_amt = round(daily_base * strategy["lodgingShare"] * stay_mult * duration_days * lodging_units, 2)
    food_unit_scale = 0.85 if traveler_type == "family" else 1.0  # blended child + adult meals
    food_amt = round(daily_base * strategy["foodShare"] * food_unit_scale * duration_days * group_size, 2)

    permits_items: list[dict[str, Any]] = []
    for perm in destination.get("permit_requirements", []):
        fee_conv = round(
            convert_amount(float(perm.get("estimated_fee", 0.0)), perm.get("currency_code", "USD"), currency).amount
            * group_size,
            2,
        )
        permits_items.append(
            {
                "label": f"{perm['name']} ({group_size} pax)",
                "amount": fee_conv,
                "epistemic_status": "verified" if perm.get("verified_as_of") else "estimated",
                "note": perm.get("notes") or f"Authority: {perm.get('authority', 'Local authority')}",
            }
        )

    scheduled_activity_sum = round(
        sum(float(act.get("estimatedCost", 0.0)) for day in day_plans for act in day.get("activities", [])) * group_size,
        2,
    )

    equip_base_usd = (55.0 if destination.get("region_type") == "trek_corridor" else 18.0) * region_scale * strategy["gearMult"]
    equip_amt = round(convert_amount(equip_base_usd * group_size, "USD", currency).amount, 2)
    airfare_amt = round(convert_amount(airfare_pp_usd * group_size, "USD", currency).amount, 2)
    train_amt = round(convert_amount(train_pp_usd * group_size, "USD", currency).amount, 2)
    road_amt = round(convert_amount(road_grp_usd, "USD", currency).amount, 2)
    local_transfers_amt = round(convert_amount(local_transfers_usd, "USD", currency).amount, 2)

    air_note = (
        "Assumed round-trip economy airfare from origin hub; confirm live fares."
        if airfare_amt > 0
        else "Excluded for budget overland preference or omitted origin; add your booked flight quote via Verify."
    )
    categories: dict[str, list[dict[str, Any]]] = {
        "airfare": [
            {
                "label": f"Air travel ({group_size} traveler{'s' if group_size > 1 else ''})",
                "amount": airfare_amt,
                "epistemic_status": "assumed" if airfare_amt > 0 else "estimated",
                "note": air_note,
            }
        ],
        "train_tickets": [
            {
                "label": f"Intercity rail / sleeper / express ({group_size} pax)",
                "amount": train_amt,
                "epistemic_status": "estimated",
                "note": "Indicative sleeper/chair-car rail reserve; book ahead for lower fares.",
            }
        ],
        "road_transport": [
            {
                "label": (
                    "Public intercity bus / shared jeep (group)"
                    if effective_tier == "budget"
                    else "Highways, cabs & intercity transfers (group)"
                ),
                "amount": road_amt,
                "epistemic_status": "estimated",
                "note": f"Tailored for {traveler_type.replace('_', ' ')} under {effective_tier} tier.",
            }
        ],
        "local_transfers": [
            {
                "label": "Public metro, buses & local commutes",
                "amount": local_transfers_amt,
                "epistemic_status": "estimated",
                "note": "Scaled to local city transit rates.",
            }
        ],
        "accommodation": [
            {
                "label": f"{duration_days} nights · {strategy['stayLabel']} ({int(lodging_units)} unit{'s' if lodging_units > 1 else ''})",
                "amount": lodging_amt,
                "epistemic_status": "estimated",
                "note": f"{strategy['label']}. Grounded in catalog baseline.",
            }
        ],
        "food_cuisine": [
            {
                "label": f"{duration_days} days dining & hydration ({group_size} pax)",
                "amount": food_amt,
                "epistemic_status": "estimated",
                "note": (
                    "Local street eateries, hostels & tiffin cafes."
                    if effective_tier == "budget"
                    else "Regional restaurants, cafes & hydration buffer."
                ),
            }
        ],
        "activities_attractions": [
            {
                "label": "Sightseeing entries & guided experiences",
                "amount": scheduled_activity_sum,
                "epistemic_status": "estimated",
                "note": f"Aggregated from {duration_days}-day schedule across {group_size} traveler(s).",
            }
        ],
        "permits_fees": permits_items,
        "equipment_misc": [
            {
                "label": "Local SIM/eSIM, basic consumables & trip gear",
                "amount": equip_amt,
                "epistemic_status": "estimated",
                "note": "Trimmed to essentials on budget/city itineraries.",
            }
        ],
        "emergency_contingency": [],
    }

    contingency_pct = strategy["contingencyPct"]
    pre_contingency = sum(float(item["amount"]) for items in categories.values() for item in items)
    categories["emergency_contingency"].append(
        {
            "label": f"{int(round(contingency_pct * 100))}% Emergency & Disruption Buffer",
            "amount": round(pre_contingency * contingency_pct, 2),
            "epistemic_status": "assumed",
            "note": "Reserve for schedule shifts, weather rerouting, or minor medical needs.",
        }
    )

    # Constraint-aware optimization when explicit user maxBudget / budget_limit is present
    optimizations_applied: list[str] = []
    if budget_limit and budget_limit > 0:
        current_total = sum(float(it["amount"]) for items in categories.values() for it in items)
        if current_total > budget_limit and airfare_amt > 0:
            categories["airfare"][0]["amount"] = 0.0
            categories["airfare"][0]["note"] = (
                "Shifted from flight to overland train/bus to keep within your target budget."
            )
            optimizations_applied.append("Switched air leg to economical rail/bus transit")
            current_total = sum(float(it["amount"]) for items in categories.values() for it in items)

        if current_total > budget_limit and scheduled_activity_sum > 0:
            categories["activities_attractions"][0]["amount"] = round(scheduled_activity_sum * 0.35, 2)
            categories["activities_attractions"][0]["note"] = (
                "Prioritized free viewpoints, heritage walks & public parks to stay inside budget."
            )
            optimizations_applied.append("Prioritized zero-fee public sights over paid excursions")
            current_total = sum(float(it["amount"]) for items in categories.values() for it in items)

        if current_total > budget_limit and effective_tier != "budget":
            categories["accommodation"][0]["amount"] = round(lodging_amt * 0.65, 2)
            categories["accommodation"][0]["label"] = f"{duration_days} nights · Dormitory / budget homestay fallback"
            categories["road_transport"][0]["amount"] = round(road_amt * 0.55, 2)
            categories["local_transfers"][0]["amount"] = round(local_transfers_amt * 0.55, 2)
            optimizations_applied.append("Adjusted stay to hostel/homestay and public transit rates")

        if optimizations_applied:
            # Recompute compact 8% contingency after budget-conserving shifts
            categories["emergency_contingency"] = []
            new_pre = sum(float(it["amount"]) for items in categories.values() for it in items)
            categories["emergency_contingency"] = [
                {
                    "label": "8% Lean Contingency Reserve",
                    "amount": round(new_pre * 0.08, 2),
                    "epistemic_status": "assumed",
                    "note": "Lean emergency buffer aligned with explicit maximum budget cap.",
                }
            ]

    return recalculate_budget_totals(
        {
            "currency_code": currency,
            "group_size": group_size,
            "budget_tier": effective_tier,
            "tier_strategy_label": strategy["label"],
            "optimizations_applied": optimizations_applied,
            "categories": categories,
            "fx_reference_as_of": fx_snap["fxAsOf"],
            "fx_source": fx_snap["source"],
        },
        budget_limit=budget_limit,
        duration_days=duration_days,
    )


def recalculate_budget_totals(
    budget: dict[str, Any],
    *,
    budget_limit: float | None = None,
    duration_days: int | None = None,
) -> dict[str, Any]:
    """Deterministically recompute epistemic totals, category shares, feasibility & alternatives."""
    total_verified = 0.0
    total_estimated = 0.0
    total_assumed = 0.0
    cat_shares: list[dict[str, Any]] = []
    categories = budget.get("categories", {})

    for cat_key, items in categories.items():
        cat_sum = 0.0
        for item in items:
            amt = round(float(item.get("amount", 0.0)), 2)
            cat_sum += amt
            status_tag = item.get("epistemic_status", "estimated")
            if status_tag == "verified":
                total_verified += amt
            elif status_tag == "assumed":
                total_assumed += amt
            else:
                total_estimated += amt
        cat_shares.append({"categoryKey": cat_key, "amount": round(cat_sum, 2)})

    grand_total = round(total_verified + total_estimated + total_assumed, 2)
    for row in cat_shares:
        row["percentage"] = round((row["amount"] / grand_total) * 100, 1) if grand_total > 0 else 0.0

    group_size = max(1, int(budget.get("group_size", 1) or 1))
    within_limit = True if not budget_limit else (grand_total <= float(budget_limit))
    optimizations = list(budget.get("optimizations_applied") or [])

    alternatives: list[str] = []
    shortfall_amount = 0.0
    if not within_limit and budget_limit:
        shortfall_amount = round(grand_total - float(budget_limit), 2)
        feasibility_status = "over_budget"
        eff_days = max(1, int(duration_days or 5))
        fixed_verified = total_verified
        variable_total = max(1.0, grand_total - fixed_verified)
        per_day_variable = variable_total / eff_days
        if float(budget_limit) > fixed_verified and per_day_variable > 0:
            feasible_days = max(1, int((float(budget_limit) - fixed_verified) // per_day_variable))
            if feasible_days < eff_days:
                alternatives.append(
                    f"Shorten duration from {eff_days} days to {feasible_days} day(s) to stay near your {budget_limit:.0f} {budget.get('currency_code', '')} ceiling."
                )
        alternatives.extend(
            [
                "Choose hostel dormitories, community homestays, or overnight trains instead of hotels/flights.",
                "Focus on zero-entry scenic walks, public heritage districts, and local eateries instead of paid guided tours.",
                "Compare nearby regional destinations in Explore ordered by lowest daily cost.",
            ]
        )
    elif optimizations:
        feasibility_status = "optimized_within_budget"
    else:
        feasibility_status = "within_budget"

    budget["group_size"] = group_size
    budget["total_verified"] = round(total_verified, 2)
    budget["total_estimated"] = round(total_estimated, 2)
    budget["total_assumed"] = round(total_assumed, 2)
    budget["grand_total"] = grand_total
    budget["per_person_total"] = round(grand_total / group_size, 2)
    budget["within_limit"] = within_limit
    budget["feasibility_status"] = feasibility_status
    budget["shortfall_amount"] = shortfall_amount
    budget["alternatives"] = alternatives
    budget["category_shares"] = cat_shares
    return budget


def build_local_pois_summary(poi_result: dict[str, Any]) -> dict[str, Any]:
    """Group POIs into compact bounded buckets (< 15/category) for document-size safety."""
    grouped: dict[str, list[dict[str, Any]]] = {k: [] for k in ALLOWED_POI_TYPES}
    for poi in poi_result.get("pois", []):
        ptype = poi.get("poiType", "attraction")
        bucket = grouped.setdefault(ptype, [])
        if len(bucket) < 12:
            bucket.append(poi)

    return {
        "categories": grouped,
        "totalReturned": poi_result.get("totalReturned", 0),
        "freshnessSource": poi_result.get("freshnessSource", "stored_db"),
        "coverageNotice": poi_result.get("coverageNotice"),
    }


def make_freshness_record(source: str, note: str = "") -> dict[str, Any]:
    return {"source": source, "fetched_at": datetime.now(timezone.utc), "note": note}
