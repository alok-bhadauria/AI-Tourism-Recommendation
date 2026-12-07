"""Middleware for request body limits, rate limiting, guest quotas, and real runtime telemetry."""

import time
from collections import Counter, defaultdict, deque
from threading import Lock
from typing import Any

from fastapi import Request, Response, status
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.exceptions import ErrorCode, build_error_payload

MAX_JSON_BODY_BYTES = 256 * 1024  # 256 KB boundary limit


class RequestSizeLimitMiddleware(BaseHTTPMiddleware):
    """Rejects oversized request payloads early to protect memory and validation pipelines."""

    def __init__(self, app, max_bytes: int = MAX_JSON_BODY_BYTES) -> None:
        super().__init__(app)
        self.max_bytes = max_bytes

    async def dispatch(self, request: Request, call_next) -> Response:
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > self.max_bytes:
                    request_id = getattr(request.state, "request_id", "req_unknown")
                    return JSONResponse(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        content=build_error_payload(
                            code=ErrorCode.VALID_SCHEMA_ERROR,
                            message="Request payload exceeds maximum allowed size (256 KB).",
                            recovery_hint="Reduce request payload size and retry.",
                            request_id=request_id,
                        ),
                    )
            except ValueError:
                pass
        return await call_next(request)


class SlidingWindowLimiter:
    """Thread-safe in-memory sliding window limiter (single-worker MVP baseline)."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._events: dict[str, deque[float]] = defaultdict(deque)

    def check_and_record(self, key: str, limit: int, window_seconds: int) -> tuple[bool, int, int]:
        """Return (allowed, remaining, retry_after_seconds)."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            dq = self._events[key]
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= limit:
                oldest = dq[0]
                retry_after = max(1, int(oldest + window_seconds - now) + 1)
                return False, 0, retry_after
            dq.append(now)
            remaining = max(0, limit - len(dq))
            return True, remaining, 0

    def remaining(self, key: str, limit: int, window_seconds: int) -> int:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            dq = self._events[key]
            while dq and dq[0] <= cutoff:
                dq.popleft()
            return max(0, limit - len(dq))

    def active_bucket_count(self) -> int:
        with self._lock:
            return len(self._events)


class TelemetryRecorder:
    """Records actual in-process API, AI outcome, token usage, and upstream telemetry."""

    def __init__(self) -> None:
        self._lock = Lock()
        self.started_at = time.time()
        self.total_requests = 0
        self.status_counts: Counter[str] = Counter()
        self.error_codes: Counter[str] = Counter()
        self.service_stats: dict[str, Counter[str]] = defaultdict(Counter)
        self.ai_outcomes: Counter[str] = Counter(
            {"successful": 0, "failed": 0, "cancelled": 0, "provider_error": 0, "guest_blocked": 0}
        )
        self.ai_operations_by_type: Counter[str] = Counter()
        self.ai_prompt_tokens = 0
        self.ai_completion_tokens = 0
        self.ai_total_tokens = 0
        self.ai_reported_cost_usd = 0.0
        self.ai_estimated_cost_usd = 0.0

    def record_request(self, status_code: int) -> None:
        bucket = f"{status_code // 100}xx"
        with self._lock:
            self.total_requests += 1
            self.status_counts[bucket] += 1

    def record_error_code(self, code: str) -> None:
        with self._lock:
            self.error_codes[code] += 1

    def record_service_event(self, service: str, event: str) -> None:
        """event examples: 'call', 'cache_hit', 'fallback', 'error'."""
        with self._lock:
            self.service_stats[service][event] += 1

    def record_ai_outcome(self, operation: str, outcome: str) -> None:
        """outcome examples: 'successful', 'failed', 'cancelled', 'provider_error', 'guest_blocked'."""
        with self._lock:
            self.ai_outcomes[outcome] += 1
            if operation:
                self.ai_operations_by_type[operation] += 1

    def record_ai_usage(
        self,
        *,
        prompt_tokens: int = 0,
        completion_tokens: int = 0,
        total_tokens: int = 0,
        cost_usd: float | None = None,
    ) -> None:
        """Record actual token counts returned by OpenRouter and reported/rate-card USD spend."""
        with self._lock:
            self.ai_prompt_tokens += max(0, int(prompt_tokens or 0))
            self.ai_completion_tokens += max(0, int(completion_tokens or 0))
            self.ai_total_tokens += max(0, int(total_tokens or 0))
            if cost_usd is not None and cost_usd >= 0:
                self.ai_reported_cost_usd += float(cost_usd)
                self.ai_estimated_cost_usd += float(cost_usd)
            elif prompt_tokens or completion_tokens:
                # Gemini Flash reference blended baseline when provider usage omits direct USD cost
                est = (prompt_tokens * 0.10 + completion_tokens * 0.40) / 1_000_000.0
                self.ai_estimated_cost_usd += est

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return {
                "uptimeSeconds": round(time.time() - self.started_at, 1),
                "totalRequests": self.total_requests,
                "statusBuckets": dict(self.status_counts),
                "errorCodes": dict(self.error_codes.most_common(20)),
                "externalServices": {svc: dict(counts) for svc, counts in self.service_stats.items()},
                "aiOperations": {
                    "outcomes": dict(self.ai_outcomes),
                    "byOperation": dict(self.ai_operations_by_type),
                    "tokens": {
                        "prompt": self.ai_prompt_tokens,
                        "completion": self.ai_completion_tokens,
                        "total": self.ai_total_tokens,
                    },
                    "reportedCostUsd": round(self.ai_reported_cost_usd, 6),
                    "estimatedCostUsd": round(self.ai_estimated_cost_usd, 6),
                },
            }
