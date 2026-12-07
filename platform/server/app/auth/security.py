"""Argon2id password hashing, JWT tokens, HttpOnly cookies, CSRF, and signed guest IDs."""

import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import anyio
import jwt
from fastapi import Response
from pwdlib import PasswordHash
from pwdlib.hashers.argon2 import Argon2Hasher

from app.core.config import Settings

_password_hash = PasswordHash((Argon2Hasher(),))

ACCESS_COOKIE_NAME = "iw_access_token"
REFRESH_COOKIE_NAME = "iw_refresh_token"
CSRF_COOKIE_NAME = "iw_csrf_token"
GUEST_COOKIE_NAME = "iw_guest_id"
OAUTH_STATE_COOKIE_NAME = "iw_oauth_state"


async def hash_password(plain_password: str) -> str:
    """Hash password with Argon2id on a worker thread so event loops never block."""
    return await anyio.to_thread.run_sync(_password_hash.hash, plain_password)


async def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify password against an Argon2id hash on a worker thread."""
    return await anyio.to_thread.run_sync(_password_hash.verify, plain_password, hashed_password)


def create_access_token(*, user_id: str, role: str, token_version: int, settings: Settings) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "role": role,
        "tv": token_version,
        "typ": "access",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=settings.JWT_ACCESS_EXPIRE_MINUTES)).timestamp()),
        "jti": secrets.token_hex(12),
    }
    return jwt.encode(
        payload,
        settings.JWT_SECRET_KEY.get_secret_value(),
        algorithm=settings.JWT_ALGORITHM,
    )


def create_refresh_token(*, user_id: str, token_version: int, settings: Settings) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "tv": token_version,
        "typ": "refresh",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(days=settings.JWT_REFRESH_EXPIRE_DAYS)).timestamp()),
        "jti": secrets.token_hex(12),
    }
    return jwt.encode(
        payload,
        settings.JWT_SECRET_KEY.get_secret_value(),
        algorithm=settings.JWT_ALGORITHM,
    )


def decode_jwt_token(token: str, settings: Settings, expected_type: str) -> dict[str, Any]:
    payload = jwt.decode(
        token,
        settings.JWT_SECRET_KEY.get_secret_value(),
        algorithms=[settings.JWT_ALGORITHM],
    )
    if payload.get("typ") != expected_type:
        raise jwt.InvalidTokenError("Unexpected JWT token type.")
    return payload


def generate_csrf_token() -> str:
    return secrets.token_urlsafe(32)


def sign_value(raw_value: str, secret: str) -> str:
    sig = hmac.new(secret.encode("utf-8"), raw_value.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{raw_value}.{sig}"


def verify_signed_value(signed: str | None, secret: str) -> str | None:
    if not signed or "." not in signed:
        return None
    raw_value, sig = signed.rsplit(".", 1)
    expected = hmac.new(secret.encode("utf-8"), raw_value.encode("utf-8"), hashlib.sha256).hexdigest()
    if hmac.compare_digest(sig, expected):
        return raw_value
    return None


def hash_guest_id(guest_id: str) -> str:
    return hashlib.sha256(guest_id.encode("utf-8")).hexdigest()[:24]


def set_session_cookies(
    response: Response,
    *,
    user_id: str,
    role: str,
    token_version: int,
    settings: Settings,
) -> str:
    access_token = create_access_token(
        user_id=user_id,
        role=role,
        token_version=token_version,
        settings=settings,
    )
    refresh_token = create_refresh_token(
        user_id=user_id,
        token_version=token_version,
        settings=settings,
    )
    csrf_token = generate_csrf_token()

    response.set_cookie(
        key=ACCESS_COOKIE_NAME,
        value=access_token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=settings.JWT_ACCESS_EXPIRE_MINUTES * 60,
        path="/",
    )
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=settings.JWT_REFRESH_EXPIRE_DAYS * 86400,
        path=f"{settings.API_V1_PREFIX}/auth",
    )
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        httponly=False,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=settings.JWT_REFRESH_EXPIRE_DAYS * 86400,
        path="/",
    )
    return csrf_token


def clear_session_cookies(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        key=ACCESS_COOKIE_NAME,
        path="/",
        samesite=settings.COOKIE_SAMESITE,
        secure=settings.COOKIE_SECURE,
    )
    response.delete_cookie(
        key=REFRESH_COOKIE_NAME,
        path=f"{settings.API_V1_PREFIX}/auth",
        samesite=settings.COOKIE_SAMESITE,
        secure=settings.COOKIE_SECURE,
    )
    response.delete_cookie(
        key=CSRF_COOKIE_NAME,
        path="/",
        samesite=settings.COOKIE_SAMESITE,
        secure=settings.COOKIE_SECURE,
    )
