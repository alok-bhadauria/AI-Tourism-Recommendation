"""Multi-currency FX conversion utilities using cached live ECB rates (Frankfurter) with curated fallback."""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

from app.core.middleware import TelemetryRecorder
from app.integrations.http_client import request_with_retry

logger = logging.getLogger(__name__)

FX_REFERENCE_AS_OF = "2026-12-01"
FX_CACHE_TTL_SECONDS = 6 * 3600  # 6 hours

# Baseline units per 1 USD (fallback when Frankfurter API is offline or unreachable)
_USD_BASE_RATES: dict[str, float] = {
    "USD": 1.0,
    "EUR": 0.92,
    "GBP": 0.79,
    "INR": 84.5,
    "NPR": 135.2,
    "JPY": 152.0,
    "THB": 34.5,
    "IDR": 15850.0,
    "AUD": 1.54,
    "CAD": 1.39,
    "SGD": 1.34,
    "AED": 3.67,
    "CHF": 0.88,
    "VND": 25400.0,
    "MYR": 4.45,
    "NZD": 1.68,
    "LKR": 295.0,
}

SUPPORTED_CURRENCIES: tuple[str, ...] = tuple(sorted(_USD_BASE_RATES.keys()))

_fx_cache: dict[str, Any] = {
    "rates": dict(_USD_BASE_RATES),
    "fx_as_of": FX_REFERENCE_AS_OF,
    "source": "curated_fallback",
    "fetched_at": None,
    "expires_mono": 0.0,
}


@dataclass(frozen=True)
class CurrencyConversionResult:
    amount: float
    from_currency: str
    to_currency: str
    fx_rate: float
    fx_as_of: str
    fx_source: str = "curated_fallback"


def normalize_currency(code: str | None, fallback: str = "USD") -> str:
    if not code:
        return fallback
    upper = code.strip().upper()
    return upper if upper in _USD_BASE_RATES else fallback


async def ensure_live_fx_rates(
    *,
    telemetry: TelemetryRecorder | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """Refresh USD-based FX snapshot from Frankfurter (ECB daily rates) when cache expires."""
    now_mono = time.monotonic()
    if not force and _fx_cache["expires_mono"] > now_mono and _fx_cache["source"] == "external_api":
        return get_fx_snapshot()

    target_symbols = ",".join(c for c in SUPPORTED_CURRENCIES if c != "USD")
    try:
        response = await request_with_retry(
            method="GET",
            url="https://api.frankfurter.dev/v1/latest",
            service_name="frankfurter_fx",
            timeout_seconds=5.0,
            max_retries=1,
            params={"base": "USD", "symbols": target_symbols},
            telemetry=telemetry,
        )
        payload = response.json()
        raw_rates = payload.get("rates") if isinstance(payload, dict) else None
        if isinstance(raw_rates, dict) and raw_rates:
            merged = dict(_USD_BASE_RATES)
            for code, val in raw_rates.items():
                norm = str(code).upper()
                if norm in merged and isinstance(val, (int, float)) and val > 0:
                    merged[norm] = float(val)
            # NPR maintains an official peg of 1.6 NPR = 1 INR when INR is fresh
            if "INR" in raw_rates and isinstance(raw_rates["INR"], (int, float)) and raw_rates["INR"] > 0:
                merged["NPR"] = round(float(raw_rates["INR"]) * 1.6, 4)

            _fx_cache["rates"] = merged
            _fx_cache["fx_as_of"] = str(payload.get("date") or FX_REFERENCE_AS_OF)
            _fx_cache["source"] = "external_api"
            _fx_cache["fetched_at"] = datetime.now(timezone.utc).isoformat()
            _fx_cache["expires_mono"] = now_mono + FX_CACHE_TTL_SECONDS
            return get_fx_snapshot()
    except Exception as exc:
        logger.debug("Live FX fetch skipped/failed; retaining cached fallback: %s", exc)

    # Extend negative cache briefly (5 min) so repeated requests do not hammer unreachable network
    if _fx_cache["expires_mono"] <= now_mono:
        _fx_cache["expires_mono"] = now_mono + 300
        if not _fx_cache["fetched_at"]:
            _fx_cache["fetched_at"] = datetime.now(timezone.utc).isoformat()
    return get_fx_snapshot()


def get_fx_snapshot() -> dict[str, Any]:
    """Return active FX rates, date stamp, and provenance metadata."""
    return {
        "base": "USD",
        "rates": dict(_fx_cache["rates"]),
        "fxAsOf": _fx_cache["fx_as_of"],
        "source": _fx_cache["source"],
        "fetchedAt": _fx_cache["fetched_at"],
        "supportedCurrencies": list(SUPPORTED_CURRENCIES),
        "disclaimer": (
            "Live European Central Bank reference rates via Frankfurter (pegged/curated currencies supplemented)."
            if _fx_cache["source"] == "external_api"
            else "Curated baseline reference exchange rates (live FX endpoint temporarily unavailable)."
        ),
    }


def convert_amount(amount: float, from_currency: str, to_currency: str) -> CurrencyConversionResult:
    """Convert an amount across supported ISO-4217 codes using cached active FX rates."""
    src = normalize_currency(from_currency)
    dst = normalize_currency(to_currency)
    rates: dict[str, float] = _fx_cache["rates"]
    fx_as_of = str(_fx_cache["fx_as_of"])
    fx_source = str(_fx_cache["source"])

    if src == dst:
        return CurrencyConversionResult(
            amount=round(amount, 2),
            from_currency=src,
            to_currency=dst,
            fx_rate=1.0,
            fx_as_of=fx_as_of,
            fx_source=fx_source,
        )

    usd_amount = amount / rates[src]
    converted = usd_amount * rates[dst]
    effective_rate = rates[dst] / rates[src]
    return CurrencyConversionResult(
        amount=round(converted, 2),
        from_currency=src,
        to_currency=dst,
        fx_rate=round(effective_rate, 6),
        fx_as_of=fx_as_of,
        fx_source=fx_source,
    )
