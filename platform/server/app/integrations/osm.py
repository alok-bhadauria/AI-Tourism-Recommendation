"""OpenStreetMap Nominatim & Overpass adapter with rate limits, caching, and sparse-coverage handling."""

import asyncio
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any

import httpx
from cachetools import TTLCache
from pymongo.asynchronous.database import AsyncDatabase

from app.core.config import Settings
from app.core.middleware import TelemetryRecorder
from app.integrations.http_client import request_with_retry

logger = logging.getLogger(__name__)

ALLOWED_POI_TYPES: tuple[str, ...] = (
    "attraction",
    "accommodation",
    "cuisine_restaurant",
    "shop_service",
    "medical_pharmacy",
    "restroom",
    "water_refill",
    "atm_bank",
    "transit_hub",
)

# Fixed static Overpass filters (prevents Overpass QL injection from user inputs)
_OVERPASS_FILTERS: dict[str, list[str]] = {
    "attraction": ['"tourism"~"attraction|viewpoint|museum"', '"historic"'],
    "accommodation": ['"tourism"~"hotel|hostel|guest_house|alpine_hut|camp_site"'],
    "cuisine_restaurant": ['"amenity"~"restaurant|cafe|fast_food"'],
    "shop_service": ['"shop"~"supermarket|convenience|outdoor|clothes|laundry"'],
    "medical_pharmacy": ['"amenity"~"pharmacy|hospital|clinic|doctors"'],
    "restroom": ['"amenity"="toilets"'],
    "water_refill": ['"amenity"="drinking_water"'],
    "atm_bank": ['"amenity"~"atm|bank"'],
    "transit_hub": ['"aeroway"="aerodrome"', '"railway"="station"', '"amenity"="bus_station"'],
}


_DISALLOWED_OSM_CLASSES: frozenset[str] = frozenset(
    {"office", "shop", "amenity", "craft", "club", "healthcare"}
)
_DISALLOWED_OSM_TYPES: frozenset[str] = frozenset(
    {
        "travel_agent",
        "travel_agency",
        "tour_operator",
        "tourist_information",
        "information",
        "taxi",
        "car_rental",
        "company",
        "commercial",
    }
)
_PREFERRED_PLACE_TYPES: frozenset[str] = frozenset(
    {
        "country",
        "state",
        "region",
        "province",
        "district",
        "county",
        "city",
        "town",
        "village",
        "municipality",
        "suburb",
        "island",
        "archipelago",
        "national_park",
        "peak",
        "valley",
        "administrative",
    }
)
_AGENCY_SPAM_RE = re.compile(
    r"\b(?:"
    r"travels|"
    r"travel['\u2019]?s|"
    r"travel\s+agenc(?:y|ies)|"
    r"travel\s+agent|"
    r"tour\s*(?:&|and)?\s*travels?|"
    r"tour\s+operators?|"
    r"taxi\s+service|"
    r"cab\s+(?:hire|service)|"
    r"car\s+rental|"
    r"ticket\s+booking|"
    r"visa\s+service|"
    r"holiday\s+packages?|"
    r"pvt\.?\s*ltd\.?"
    r")\b",
    re.IGNORECASE,
)


def is_travel_agency_or_commercial_spam(name: str, tags: dict[str, Any] | None = None) -> bool:
    """Detect travel agencies, cab services, and commercial offices masquerading as tourist places."""
    if tags:
        if tags.get("office") in ("travel_agent", "company", "guide"):
            return True
        if tags.get("shop") in ("travel_agency", "ticket"):
            return True
        if tags.get("tourism") == "information":
            return True
        if tags.get("amenity") in ("taxi", "car_rental", "bureau_de_change"):
            return True
    return bool(name and _AGENCY_SPAM_RE.search(name))


def _select_best_nominatim_place(results: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Rank Nominatim results toward real geographic places and exclude businesses/travel agencies."""
    if not results:
        return None

    scored: list[tuple[float, dict[str, Any]]] = []
    for res in results:
        osm_class = str(res.get("category") or res.get("class") or "").lower()
        osm_type = str(res.get("type") or "").lower()
        addresstype = str(res.get("addresstype") or "").lower()
        name = str(res.get("name") or "")
        display_name = str(res.get("display_name") or "")

        if osm_class in _DISALLOWED_OSM_CLASSES or osm_type in _DISALLOWED_OSM_TYPES:
            continue
        is_geo_boundary = osm_class in ("boundary", "place", "natural") or addresstype in _PREFERRED_PLACE_TYPES
        if not is_geo_boundary and is_travel_agency_or_commercial_spam(f"{name} {display_name}"):
            continue
        if is_travel_agency_or_commercial_spam(name) and addresstype not in _PREFERRED_PLACE_TYPES:
            continue

        score = float(res.get("importance") or 0.0)
        if osm_class in ("place", "boundary", "natural"):
            score += 2.0
        if addresstype in _PREFERRED_PLACE_TYPES or osm_type in _PREFERRED_PLACE_TYPES:
            score += 1.5
        if osm_type == "administrative":
            score += 0.5
        scored.append((score, res))

    if not scored:
        return None
    scored.sort(key=lambda item: item[0], reverse=True)
    return scored[0][1]


def _classify_osm_tags(tags: dict[str, Any]) -> str:
    amenity = tags.get("amenity", "")
    tourism = tags.get("tourism", "")
    if amenity in ("pharmacy", "hospital", "clinic", "doctors"):
        return "medical_pharmacy"
    if amenity == "toilets":
        return "restroom"
    if amenity == "drinking_water":
        return "water_refill"
    if amenity in ("atm", "bank"):
        return "atm_bank"
    if tags.get("aeroway") or tags.get("railway") or amenity == "bus_station":
        return "transit_hub"
    if tourism in ("hotel", "hostel", "guest_house", "alpine_hut", "camp_site"):
        return "accommodation"
    if amenity in ("restaurant", "cafe", "fast_food"):
        return "cuisine_restaurant"
    if tags.get("shop"):
        return "shop_service"
    return "attraction"


class OSMService:
    """Backend geospatial service querying MongoDB attractions + bounded Overpass/Nominatim."""

    def __init__(self, settings: Settings, telemetry: TelemetryRecorder | None = None) -> None:
        self.settings = settings
        self.telemetry = telemetry
        self._poi_cache: TTLCache[str, list[dict[str, Any]]] = TTLCache(
            maxsize=128,
            ttl=settings.CONTEXT_CACHE_TTL_SECONDS,
        )
        self._nominatim_lock = asyncio.Lock()
        self._last_nominatim_ts = 0.0

    async def geocode_place(
        self,
        query: str,
        *,
        viewbox: tuple[float, float, float, float] | None = None,
        bounded: bool = False,
        allow_poi: bool = False,
    ) -> dict[str, Any] | None:
        """Rate-limited (<= 1 req/s) Nominatim lookup for city/origin/landmark coordinates."""
        cleaned = query.strip()[:120]
        if not cleaned:
            return None

        async with self._nominatim_lock:
            elapsed = time.monotonic() - self._last_nominatim_ts
            if elapsed < 1.05:
                await asyncio.sleep(1.05 - elapsed)
            self._last_nominatim_ts = time.monotonic()

            params: dict[str, Any] = {
                "q": cleaned,
                "format": "jsonv2",
                "limit": 8,
                "accept-language": "en",
                "addressdetails": 1,
                "namedetails": 1,
            }
            if viewbox is not None:
                # Nominatim viewbox: left,top,right,bottom (min_lon, max_lat, max_lon, min_lat)
                params["viewbox"] = f"{viewbox[0]:.4f},{viewbox[1]:.4f},{viewbox[2]:.4f},{viewbox[3]:.4f}"
                if bounded:
                    params["bounded"] = 1

            try:
                resp = await request_with_retry(
                    method="GET",
                    url=f"{self.settings.OSM_NOMINATIM_URL}/search",
                    service_name="nominatim",
                    timeout_seconds=float(self.settings.OSM_TIMEOUT_SECONDS),
                    max_retries=1,
                    headers={
                        "User-Agent": self.settings.OSM_USER_AGENT,
                        "Accept-Language": "en",
                    },
                    params=params,
                    telemetry=self.telemetry,
                )
                if resp.status_code == 200:
                    results = resp.json()
                    cand_list = results if isinstance(results, list) else []
                    if allow_poi:
                        top = next(
                            (
                                item
                                for item in cand_list
                                if not is_travel_agency_or_commercial_spam(
                                    f"{item.get('name', '')} {item.get('display_name', '')}"
                                )
                                and str(item.get("type") or "").lower() not in _DISALLOWED_OSM_TYPES
                            ),
                            None,
                        )
                    else:
                        top = _select_best_nominatim_place(cand_list)
                    if top:
                        nd = top.get("namedetails") or {}
                        addr = top.get("address") or {}
                        addresstype = str(top.get("addresstype") or "").lower()
                        raw_eng = (
                            nd.get("name:en")
                            or nd.get("int_name")
                            or top.get("name")
                            or ""
                        ).strip()
                        if (
                            (not raw_eng or not re.search(r"[a-zA-Z]", raw_eng))
                            and re.search(r"[a-zA-Z]", cleaned)
                        ):
                            raw_eng = cleaned.title()
                        eng_name = raw_eng or cleaned
                        eng_country = (addr.get("country") or "").strip()
                        if not eng_country and addresstype == "country":
                            eng_country = eng_name
                        display_val = top.get("display_name", cleaned)
                        if eng_name and eng_country and eng_name.lower() != eng_country.lower():
                            display_val = f"{eng_name}, {eng_country}"
                        elif eng_name:
                            display_val = eng_name
                        return {
                            "displayName": display_val,
                            "canonicalEnglishName": eng_name,
                            "countryEnglishName": eng_country or eng_name or "Global",
                            "lat": float(top["lat"]),
                            "lon": float(top["lon"]),
                            "placeType": addresstype or str(top.get("type") or "place"),
                            "source": "external_api",
                        }
            except (httpx.HTTPError, ValueError, KeyError) as exc:
                logger.warning("Nominatim lookup failed (%s).", type(exc).__name__)
        return None

    async def _fetch_overpass_pois(
        self,
        *,
        lat: float,
        lon: float,
        radius_m: int,
        poi_types: list[str],
    ) -> list[dict[str, Any]]:
        safe_radius = min(max(radius_m, 1000), 6500)
        clauses: list[str] = []
        for ptype in poi_types:
            for expr in _OVERPASS_FILTERS.get(ptype, []):
                clauses.append(f'  node[{expr}]["name"](around:{safe_radius},{lat:.5f},{lon:.5f});')
                if ptype in ("attraction", "transit_hub"):
                    clauses.append(f'  way[{expr}]["name"](around:{safe_radius},{lat:.5f},{lon:.5f});')

        if not clauses:
            return []

        ql_body = "[out:json][timeout:7];\n(\n" + "\n".join(clauses) + "\n);\nout center 80;"
        try:
            resp = await request_with_retry(
                method="POST",
                url=self.settings.OSM_OVERPASS_URL,
                service_name="overpass",
                timeout_seconds=min(8.0, float(self.settings.OSM_TIMEOUT_SECONDS)),
                max_retries=0,
                headers={
                    "User-Agent": self.settings.OSM_USER_AGENT,
                    "Content-Type": "application/x-www-form-urlencoded",
                },
                data_body={"data": ql_body},
                telemetry=self.telemetry,
            )
            if resp.status_code != 200:
                if self.telemetry:
                    self.telemetry.record_service_event("overpass", "fallback")
                return []

            elements = resp.json().get("elements", [])
            parsed: list[dict[str, Any]] = []
            now = datetime.now(timezone.utc)
            for el in elements:
                tags = el.get("tags", {})
                el_lat = el.get("lat") or el.get("center", {}).get("lat")
                el_lon = el.get("lon") or el.get("center", {}).get("lon")
                if el_lat is None or el_lon is None:
                    continue
                poi_type = _classify_osm_tags(tags)
                name = (
                    tags.get("name:en")
                    or tags.get("int_name")
                    or tags.get("name")
                    or f"{poi_type.replace('_', ' ').title()} (OSM)"
                )
                if is_travel_agency_or_commercial_spam(name, tags):
                    continue
                parsed.append(
                    {
                        "osm_id": f"{el.get('type', 'node')}/{el.get('id')}",
                        "name": name[:180],
                        "poi_type": poi_type,
                        "geo_coords": {"type": "Point", "coordinates": [float(el_lon), float(el_lat)]},
                        "indoor_flag": poi_type
                        in ("accommodation", "cuisine_restaurant", "medical_pharmacy", "shop_service"),
                        "data_source": "external_api",
                        "fetched_at": now,
                    }
                )
            return parsed
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            logger.warning("Overpass fetch failed (%s); falling back to DB.", type(exc).__name__)
            if self.telemetry:
                self.telemetry.record_service_event("overpass", "fallback")
            return []

    async def get_destination_pois(
        self,
        destination: dict[str, Any],
        db: AsyncDatabase[dict[str, Any]],
        *,
        poi_type: str | None = None,
        limit: int = 50,
        allow_live_overpass: bool = True,
    ) -> dict[str, Any]:
        """Return normalized curated DB + TTL-cached OSM POIs with sparse-coverage warning."""
        dest_id = destination["_id"]
        query: dict[str, Any] = {"dest_id": dest_id}
        if poi_type and poi_type in ALLOWED_POI_TYPES:
            query["poi_type"] = poi_type

        db_pois = await db["attractions"].find(query).limit(limit).to_list(length=limit)
        formatted: list[dict[str, Any]] = [
            {
                "id": str(p["_id"]),
                "name": p["name"],
                "poiType": p["poi_type"],
                "coords": p["geo_coords"]["coordinates"],
                "elevationM": p.get("elevation_m"),
                "indoorFlag": p.get("indoor_flag", False),
                "dataSource": p.get("data_source", "stored_db"),
            }
            for p in db_pois
            if not is_travel_agency_or_commercial_spam(p.get("name", ""))
        ]

        freshness_source = "stored_db"
        if allow_live_overpass and len(formatted) < limit:
            target_types = [poi_type] if (poi_type and poi_type in ALLOWED_POI_TYPES) else list(ALLOWED_POI_TYPES)
            coords = destination.get("geo_coords", {}).get("coordinates", [0.0, 0.0])
            cache_key = f"{dest_id}:{','.join(target_types)}"

            if cache_key in self._poi_cache:
                if self.telemetry:
                    self.telemetry.record_service_event("overpass", "cache_hit")
                live_pois = self._poi_cache[cache_key]
                freshness_source = "external_api"
            else:
                live_pois = await self._fetch_overpass_pois(
                    lat=float(coords[1]),
                    lon=float(coords[0]),
                    radius_m=8000,
                    poi_types=target_types,
                )
                if live_pois:
                    self._poi_cache[cache_key] = live_pois
                    freshness_source = "external_api"
                    # Cache normalized entries cleanly in MongoDB attractions without duplicates
                    for item in live_pois[:25]:
                        await db["attractions"].update_one(
                            {"osm_id": item["osm_id"]},
                            {"$setOnInsert": {**item, "dest_id": dest_id}},
                            upsert=True,
                        )

            seen_names = {p["name"].lower() for p in formatted}
            for item in live_pois:
                if item["name"].lower() not in seen_names and len(formatted) < limit:
                    seen_names.add(item["name"].lower())
                    formatted.append(
                        {
                            "id": item["osm_id"],
                            "name": item["name"],
                            "poiType": item["poi_type"],
                            "coords": item["geo_coords"]["coordinates"],
                            "elevationM": None,
                            "indoorFlag": item["indoor_flag"],
                            "dataSource": "external_api",
                        }
                    )

        coverage_notice = None
        if len(formatted) < 5 or destination.get("region_type") == "trek_corridor":
            coverage_notice = (
                "OpenStreetMap coverage in remote or high-altitude trekking corridors can be sparse. "
                "Verify water refills, ATMs, medical posts, and lodging availability locally at gateway hubs."
            )

        return {
            "pois": formatted[:limit],
            "totalReturned": len(formatted[:limit]),
            "freshnessSource": freshness_source,
            "coverageNotice": coverage_notice,
        }

    async def enrich_destination_pois_via_nominatim(
        self,
        destination: dict[str, Any],
        named_candidates: list[tuple[str, str]],
        db: AsyncDatabase[dict[str, Any]],
        *,
        max_lookups: int = 8,
    ) -> list[dict[str, Any]]:
        """
        Bounded Nominatim POI resolver & DB cache used when Overpass is overloaded or sparse,
        turning scheduled landmarks, transit hubs, stays, and restaurants into real mappable pins.
        """
        dest_id = destination["_id"]
        coords = destination.get("geo_coords", {}).get("coordinates", [0.0, 0.0])
        lon, lat = float(coords[0]), float(coords[1])
        box = (lon - 0.25, lat + 0.25, lon + 0.25, lat - 0.25)

        existing_docs = await db["attractions"].find({"dest_id": dest_id}).to_list(length=60)
        seen_names = {d.get("name", "").lower() for d in existing_docs}
        added: list[dict[str, Any]] = []
        now = datetime.now(timezone.utc)
        generic_terms = {"hotel", "hospital", "restaurant", "atm", "pharmacy", "railway station"}
        skip_phrase_re = re.compile(
            r"\b(?:arrival|check[\s\-]?in|check[\s\-]?out|departure|lunch|dinner|breakfast|rooftop|shopping|souvenir|leisure|rest|relax)\b",
            re.IGNORECASE,
        )

        for raw_label, poi_type in named_candidates:
            if len(added) >= max_lookups:
                break
            label = re.sub(r"\s*\([^)]*\)", "", str(raw_label or "")).strip()
            if (
                not label
                or len(label) < 3
                or label.lower() in seen_names
                or (label.lower() not in generic_terms and skip_phrase_re.search(label))
                or is_travel_agency_or_commercial_spam(label)
            ):
                continue

            geo = await self.geocode_place(
                label,
                viewbox=box,
                bounded=True,
                allow_poi=True,
            )
            if geo is None:
                continue
            resolved_coords = [float(geo["lon"]), float(geo["lat"])]
            cand_name = str(geo.get("canonicalEnglishName") or "").strip()
            final_name = (
                cand_name
                if (label.lower() in generic_terms and cand_name and cand_name.lower() not in generic_terms)
                else label
            )
            if is_travel_agency_or_commercial_spam(final_name) or final_name.lower() in seen_names:
                continue
            seen_names.add(label.lower())
            seen_names.add(final_name.lower())
            osm_key = f"nom_{dest_id}_{re.sub(r'[^a-z0-9]+', '_', final_name.lower())[:40]}"
            doc_item = {
                "osm_id": osm_key,
                "dest_id": dest_id,
                "name": final_name[:160],
                "poi_type": poi_type if poi_type in ALLOWED_POI_TYPES else "attraction",
                "geo_coords": {"type": "Point", "coordinates": resolved_coords},
                "indoor_flag": poi_type in ("accommodation", "cuisine_restaurant", "medical_pharmacy", "shop_service"),
                "data_source": "external_api",
                "fetched_at": now,
            }
            await db["attractions"].update_one(
                {"osm_id": osm_key},
                {"$setOnInsert": doc_item},
                upsert=True,
            )
            added.append(
                {
                    "id": osm_key,
                    "name": doc_item["name"],
                    "poiType": doc_item["poi_type"],
                    "coords": resolved_coords,
                    "elevationM": None,
                    "indoorFlag": doc_item["indoor_flag"],
                    "dataSource": "external_api",
                }
            )

        return added
