"""Shared async HTTP helper enforcing SSRF allowlists, timeouts, retries, and telemetry."""

import asyncio
import logging
from typing import Any
from urllib.parse import urlparse

import httpx

from app.core.middleware import TelemetryRecorder

logger = logging.getLogger(__name__)

ALLOWED_EXTERNAL_HOSTS: frozenset[str] = frozenset(
    {
        "openrouter.ai",
        "api.openweathermap.org",
        "overpass-api.de",
        "nominatim.openstreetmap.org",
        "oauth2.googleapis.com",
        "api.frankfurter.app",
        "api.frankfurter.dev",
    }
)

_RETRYABLE_STATUS_CODES: frozenset[int] = frozenset({429, 502, 503, 504})


def assert_allowed_external_url(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.hostname not in ALLOWED_EXTERNAL_HOSTS:
        raise ValueError(f"Blocked disallowed external target host: {parsed.hostname}")


async def request_with_retry(
    *,
    method: str,
    url: str,
    service_name: str,
    timeout_seconds: float,
    max_retries: int = 3,
    headers: dict[str, str] | None = None,
    params: dict[str, Any] | None = None,
    json_body: dict[str, Any] | None = None,
    data_body: dict[str, Any] | str | None = None,
    telemetry: TelemetryRecorder | None = None,
) -> httpx.Response:
    """Execute bounded-retry HTTPS request against allowlisted hosts."""
    assert_allowed_external_url(url)

    last_exc: Exception | None = None
    async with httpx.AsyncClient(timeout=timeout_seconds, follow_redirects=False) as client:
        for attempt in range(max_retries + 1):
            if telemetry:
                telemetry.record_service_event(service_name, "call")
            try:
                response = await client.request(
                    method=method,
                    url=url,
                    headers=headers,
                    params=params,
                    json=json_body,
                    data=data_body,
                )
                if response.status_code in _RETRYABLE_STATUS_CODES and attempt < max_retries:
                    await asyncio.sleep(0.4 * (2**attempt))
                    continue
                if response.status_code >= 400 and telemetry:
                    telemetry.record_service_event(service_name, "error")
                return response
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                last_exc = exc
                if telemetry:
                    telemetry.record_service_event(service_name, "error")
                logger.warning(
                    "External request error for %s (attempt %d/%d): %s",
                    service_name,
                    attempt + 1,
                    max_retries + 1,
                    type(exc).__name__,
                )
                if attempt < max_retries:
                    await asyncio.sleep(0.4 * (2**attempt))

    assert last_exc is not None
    raise last_exc
