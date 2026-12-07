"""FastAPI dependencies for auth verification, CSRF checks, RBAC, and guest quotas."""

import secrets
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse

import jwt
from bson import ObjectId
from fastapi import Depends, Request, Response, status
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.security import (
    ACCESS_COOKIE_NAME,
    CSRF_COOKIE_NAME,
    GUEST_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    decode_jwt_token,
    hash_guest_id,
    sign_value,
    verify_signed_value,
)
from app.core.config import Settings
from app.core.exceptions import AppError, ErrorCode
from app.core.middleware import SlidingWindowLimiter
from app.database.client import get_database


@dataclass
class ActorContext:
    user: dict[str, Any] | None
    guest_session_hash: str | None
    guest_quota_remaining: int | None = None

    @property
    def is_authenticated(self) -> bool:
        return self.user is not None


def _get_settings(request: Request) -> Settings:
    return request.app.state.settings


def _extract_access_token(request: Request) -> tuple[str | None, bool]:
    """Return (token, came_from_cookie)."""
    cookie_token = request.cookies.get(ACCESS_COOKIE_NAME)
    if cookie_token:
        return cookie_token, True
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        return auth_header[7:].strip(), False
    return None, False


def _validate_origin_if_present(request: Request, settings: Settings) -> None:
    origin = request.headers.get("origin") or request.headers.get("referer")
    if not origin:
        return
    parsed = urlparse(origin)
    normalized = f"{parsed.scheme}://{parsed.netloc}" if parsed.scheme and parsed.netloc else ""
    self_origin = f"{request.url.scheme}://{request.url.netloc}"
    allowed = set(settings.cors_origin_list) | {self_origin, settings.FRONTEND_BASE_URL.rstrip("/")}
    if normalized and normalized not in allowed:
        raise AppError(
            code=ErrorCode.AUTH_CSRF_INVALID,
            message="Request origin is not permitted.",
            status_code=status.HTTP_403_FORBIDDEN,
        )


def require_csrf(request: Request) -> None:
    """Enforce CSRF Origin + double-submit token protection on cookie-authenticated mutations."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return

    settings = _get_settings(request)
    _validate_origin_if_present(request, settings)

    # Bearer-header API calls (without session cookies) are immune to browser CSRF
    _, from_cookie = _extract_access_token(request)
    has_refresh_cookie = bool(request.cookies.get(REFRESH_COOKIE_NAME))
    if not from_cookie and not has_refresh_cookie:
        return

    cookie_csrf = request.cookies.get(CSRF_COOKIE_NAME)
    header_csrf = request.headers.get("X-CSRF-Token")
    if not cookie_csrf or not header_csrf or not secrets.compare_digest(cookie_csrf, header_csrf):
        raise AppError(
            code=ErrorCode.AUTH_CSRF_INVALID,
            message="Missing or invalid CSRF verification token.",
            status_code=status.HTTP_403_FORBIDDEN,
            recovery_hint="Refresh the page and retry the action.",
        )


async def _load_user_from_token(
    token: str,
    settings: Settings,
    db: AsyncDatabase[dict[str, Any]],
) -> dict[str, Any]:
    try:
        payload = decode_jwt_token(token, settings, expected_type="access")
    except jwt.PyJWTError as exc:
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Authentication session is invalid or expired.",
            status_code=status.HTTP_401_UNAUTHORIZED,
            recovery_hint="Please sign in again.",
        ) from exc

    sub = payload.get("sub")
    if not sub or not ObjectId.is_valid(sub):
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Malformed session subject.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    user = await db["users"].find_one({"_id": ObjectId(sub)})
    if not user or not user.get("is_active", False):
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Account is inactive or no longer exists.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    if user.get("token_version", 1) != payload.get("tv"):
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Session has been invalidated.",
            status_code=status.HTTP_401_UNAUTHORIZED,
            recovery_hint="Sign in again to start a new session.",
        )
    return user


_PAID_AI_PATH_MARKERS = (
    "/recommendations",
    "/discover/plan",
    "/preferences/parse",
    "/generate",
    "/regenerate",
)


async def get_current_user(
    request: Request,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> dict[str, Any]:
    token, _ = _extract_access_token(request)
    if not token:
        path = request.url.path or ""
        telemetry = getattr(request.app.state, "telemetry", None)
        if telemetry is not None and any(marker in path for marker in _PAID_AI_PATH_MARKERS):
            telemetry.record_ai_outcome("auth_gate", "guest_blocked")
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Authentication is required to access personalised AI travel planning.",
            status_code=status.HTTP_401_UNAUTHORIZED,
            recovery_hint="Sign in or create a free traveller account to continue.",
        )
    return await _load_user_from_token(token, _get_settings(request), db)


def enforce_user_ai_rate_limit(request: Request, user: dict[str, Any], action: str) -> None:
    """Protect upstream AI spend against excessive burst scripts even from signed-in accounts."""
    limiter = _get_limiter(request)
    key = f"user_ai:{action}:{user['_id']}"
    allowed, _, retry_after = limiter.check_and_record(
        key,
        limit=30,
        window_seconds=60,
    )
    if not allowed:
        raise AppError(
            code=ErrorCode.RATE_LIMIT_EXCEEDED,
            message="AI planning request rate limit reached temporarily.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            recovery_hint=f"Please wait {retry_after} seconds before starting another AI plan.",
            details={"retryAfterSeconds": retry_after},
        )


async def get_optional_user(
    request: Request,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> dict[str, Any] | None:
    token, _ = _extract_access_token(request)
    if not token:
        return None
    try:
        return await _load_user_from_token(token, _get_settings(request), db)
    except AppError:
        return None


def require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user.get("role") != "admin":
        raise AppError(
            code=ErrorCode.AUTH_FORBIDDEN,
            message="Administrator privileges are required.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    return user


def _get_limiter(request: Request) -> SlidingWindowLimiter:
    return request.app.state.rate_limiter


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "127.0.0.1"


def enforce_auth_rate_limit(request: Request, action: str) -> None:
    settings = _get_settings(request)
    limiter = _get_limiter(request)
    key = f"auth:{action}:{_client_ip(request)}"
    allowed, _, retry_after = limiter.check_and_record(
        key,
        limit=settings.AUTH_RATE_LIMIT_PER_MINUTE,
        window_seconds=60,
    )
    if not allowed:
        raise AppError(
            code=ErrorCode.RATE_LIMIT_EXCEEDED,
            message="Too many authentication attempts. Please wait before retrying.",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            recovery_hint=f"Wait approximately {retry_after} seconds before retrying.",
            details={"retryAfterSeconds": retry_after},
        )


def resolve_or_enforce_guest_quota(
    request: Request,
    response: Response,
    user: dict[str, Any] | None,
    action: str,
) -> ActorContext:
    """Allow authenticated users freely; enforce signed daily guest quota on anonymous callers."""
    if user is not None:
        return ActorContext(user=user, guest_session_hash=None, guest_quota_remaining=None)

    settings = _get_settings(request)
    secret = settings.GUEST_QUOTA_SECRET.get_secret_value()
    raw_guest = verify_signed_value(request.cookies.get(GUEST_COOKIE_NAME), secret)
    if not raw_guest:
        raw_guest = f"gst_{secrets.token_hex(16)}"
        signed = sign_value(raw_guest, secret)
        response.set_cookie(
            key=GUEST_COOKIE_NAME,
            value=signed,
            httponly=True,
            secure=settings.COOKIE_SECURE,
            samesite=settings.COOKIE_SAMESITE,
            max_age=86400,
            path="/",
        )

    limit = (
        settings.GUEST_DAILY_COMPARE_LIMIT if action == "compare" else settings.GUEST_DAILY_RECOMMENDATION_LIMIT
    )
    limiter = _get_limiter(request)
    # Key combines signed guest cookie and IP bucket to deter simple cookie wiping
    bucket_key = f"guest:{action}:{raw_guest}:{_client_ip(request)}"
    allowed, remaining, retry_after = limiter.check_and_record(
        bucket_key,
        limit=limit,
        window_seconds=86400,
    )
    if not allowed:
        telemetry = getattr(request.app.state, "telemetry", None)
        if telemetry:
            telemetry.record_service_event("guest_quota", "exceeded")
        raise AppError(
            code=ErrorCode.QUOTA_GUEST_EXCEEDED,
            message=f"Guest limit reached ({limit} {action} requests per 24 hours).",
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            recovery_hint="Create a free IntelliWander account or sign in for unlimited discovery and full Trip Knowledge Packages.",
            details={"retryAfterSeconds": retry_after, "action": action, "limit": limit},
        )

    return ActorContext(
        user=None,
        guest_session_hash=hash_guest_id(raw_guest),
        guest_quota_remaining=remaining,
    )
