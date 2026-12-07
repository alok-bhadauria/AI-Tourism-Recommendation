"""Backend-managed Google OAuth 2.0 Authorization Code + OIDC ID token verification."""

import base64
import hashlib
import secrets
from typing import Any
from urllib.parse import urlencode

import httpx
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token

from app.core.config import Settings
from app.core.exceptions import AppError, ErrorCode

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_SCOPES = "openid email profile"


def generate_pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


def build_google_authorize_url(settings: Settings, state: str, code_challenge: str) -> str:
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "response_type": "code",
        "scope": GOOGLE_SCOPES,
        "state": state,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


async def exchange_code_for_tokens(
    *,
    code: str,
    code_verifier: str,
    settings: Settings,
) -> dict[str, Any]:
    """Exchange Google authorization code server-to-server using backend client secret."""
    payload = {
        "code": code,
        "client_id": settings.GOOGLE_CLIENT_ID,
        "client_secret": settings.GOOGLE_CLIENT_SECRET.get_secret_value(),
        "redirect_uri": settings.GOOGLE_REDIRECT_URI,
        "grant_type": "authorization_code",
        "code_verifier": code_verifier,
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(GOOGLE_TOKEN_URL, data=payload)
    except httpx.HTTPError as exc:
        raise AppError(
            code=ErrorCode.AUTH_OAUTH_FAILED,
            message="Could not reach Google authentication servers.",
            status_code=502,
            recovery_hint="Please try signing in again.",
        ) from exc

    if resp.status_code != 200:
        raise AppError(
            code=ErrorCode.AUTH_OAUTH_FAILED,
            message="Google OAuth token exchange failed.",
            status_code=401,
            recovery_hint="Restart Google sign-in from the application login button.",
        )
    return resp.json()


def verify_google_id_token(raw_id_token: str, settings: Settings) -> dict[str, Any]:
    """Verify Google OIDC id_token cryptographic signature, audience, issuer, and expiry."""
    try:
        claims = google_id_token.verify_oauth2_token(
            raw_id_token,
            google_requests.Request(),
            audience=settings.GOOGLE_CLIENT_ID,
        )
    except Exception as exc:
        raise AppError(
            code=ErrorCode.AUTH_OAUTH_FAILED,
            message="Invalid Google identity token.",
            status_code=401,
            recovery_hint="Restart Google sign-in.",
        ) from exc

    if claims.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise AppError(
            code=ErrorCode.AUTH_OAUTH_FAILED,
            message="Untrusted Google token issuer.",
            status_code=401,
        )
    if not claims.get("sub") or not claims.get("email"):
        raise AppError(
            code=ErrorCode.AUTH_OAUTH_FAILED,
            message="Google account did not supply required identity claims.",
            status_code=401,
        )
    return claims
