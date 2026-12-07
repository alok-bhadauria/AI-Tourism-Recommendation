"""OpenWeatherMap integration with seasonal baseline fallback & elevation lapse-rate advisories."""

import logging
from datetime import datetime, timezone
from typing import Any

import httpx
from cachetools import TTLCache

from app.core.config import Settings
from app.core.middleware import TelemetryRecorder
from app.integrations.http_client import request_with_retry

logger = logging.getLogger(__name__)


class WeatherService:
    """Provides live OWM forecast when within horizon/configured, else curated climate baselines."""

    def __init__(self, settings: Settings, telemetry: TelemetryRecorder | None = None) -> None:
        self.settings = settings
        self.telemetry = telemetry
        self._cache: TTLCache[str, dict[str, Any]] = TTLCache(
            maxsize=256,
            ttl=settings.CONTEXT_CACHE_TTL_SECONDS,
        )

    def _select_month_baseline(
        self,
        destination: dict[str, Any],
        target_month: int,
    ) -> dict[str, Any]:
        for entry in destination.get("monthly_climate", []):
            if entry.get("month") == target_month:
                return entry
        return {"month": target_month, "avg_low_c": 12.0, "avg_high_c": 24.0, "precip_level": "moderate"}

    def _compute_altitude_advisories(
        self,
        destination: dict[str, Any],
        baseline_low_c: float,
        target_month: int,
    ) -> list[str]:
        advisories: list[str] = []
        elev = destination.get("elevation_range_m", {})
        max_elev = int(elev.get("max", 0) or 0)
        if max_elev >= 3000:
            advisories.append(
                f"High-altitude exposure up to {max_elev}m: schedule gradual acclimatization days and monitor altitude sickness symptoms."
            )
            est_pass_c = round(baseline_low_c - 8.0, 1)
            advisories.append(
                f"High passes (~{max_elev}m) run roughly 6-10C colder than gateway towns (estimated lows near {est_pass_c}C)."
            )
        if target_month in (6, 7, 8) and "monsoon_avoid" in destination.get("best_seasons", []):
            advisories.append(
                "Monsoon season carries heavy rainfall and landslide risk; confirm local trail/road status."
            )
        return advisories

    async def get_weather_context(
        self,
        destination: dict[str, Any],
        *,
        start_date: datetime | None = None,
    ) -> dict[str, Any]:
        coords = destination.get("geo_coords", {}).get("coordinates", [0.0, 0.0])
        lon, lat = float(coords[0]), float(coords[1])
        now = datetime.now(timezone.utc)
        target_dt = start_date or now
        if target_dt.tzinfo is None:
            target_dt = target_dt.replace(tzinfo=timezone.utc)
        target_month = target_dt.month
        days_ahead = (target_dt - now).days

        baseline = self._select_month_baseline(destination, target_month)
        advisories = self._compute_altitude_advisories(destination, baseline["avg_low_c"], target_month)

        cache_key = f"{round(lat, 2)}:{round(lon, 2)}:{target_month}"
        use_live = self.settings.is_weather_configured and (-1 <= days_ahead <= 5)

        if use_live and cache_key in self._cache:
            if self.telemetry:
                self.telemetry.record_service_event("openweathermap", "cache_hit")
            cached = dict(self._cache[cache_key])
            cached["advisories"] = advisories
            return cached

        if use_live:
            url = f"{self.settings.OPENWEATHERMAP_BASE_URL}/forecast"
            params = {
                "lat": lat,
                "lon": lon,
                "appid": self.settings.OPENWEATHERMAP_API_KEY.get_secret_value(),
                "units": "metric",
                "cnt": 16,
            }
            try:
                resp = await request_with_retry(
                    method="GET",
                    url=url,
                    service_name="openweathermap",
                    timeout_seconds=float(self.settings.OPENWEATHERMAP_TIMEOUT_SECONDS),
                    max_retries=2,
                    params=params,
                    telemetry=self.telemetry,
                )
                if resp.status_code == 200:
                    data = resp.json()
                    slots = data.get("list", [])
                    temps = [s["main"]["temp"] for s in slots if "main" in s]
                    conds = list(dict.fromkeys(s["weather"][0]["description"] for s in slots if s.get("weather")))
                    payload = {
                        "source": "external_api",
                        "fetchedAt": now.isoformat(),
                        "forecastHorizonUsed": True,
                        "tempLowC": round(min(temps), 1) if temps else baseline["avg_low_c"],
                        "tempHighC": round(max(temps), 1) if temps else baseline["avg_high_c"],
                        "precipLevel": baseline["precip_level"],
                        "conditionsSummary": ", ".join(conds[:3]) or "Live forecast retrieved",
                        "advisories": advisories,
                        "note": "Live 5-day OpenWeatherMap forecast at destination reference coordinates.",
                    }
                    self._cache[cache_key] = payload
                    return payload
            except httpx.HTTPError as exc:
                logger.warning("OpenWeatherMap error (%s); falling back to climate baseline.", type(exc).__name__)

        if self.telemetry:
            self.telemetry.record_service_event("openweathermap", "fallback")

        reason = (
            "Trip dates are beyond the live 5-day OpenWeatherMap forecast horizon; showing curated monthly climate baseline."
            if days_ahead > 5 and self.settings.is_weather_configured
            else "Live weather API unconfigured or unavailable; showing curated monthly climate baseline."
        )
        return {
            "source": "stored_db",
            "fetchedAt": now.isoformat(),
            "forecastHorizonUsed": False,
            "tempLowC": baseline["avg_low_c"],
            "tempHighC": baseline["avg_high_c"],
            "precipLevel": baseline["precip_level"],
            "conditionsSummary": f"Typical Month {target_month} climate ({baseline['precip_level']} precipitation)",
            "advisories": advisories,
            "note": reason,
        }
