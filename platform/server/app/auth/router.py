"""Authentication routes: Argon2id email/password, Google OAuth 2.0, cookies, refresh, and logout."""

import json
import secrets
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlencode

import jwt
from bson import ObjectId
from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from pymongo.asynchronous.database import AsyncDatabase
from pymongo.errors import DuplicateKeyError

from app.auth.dependencies import (
    _validate_origin_if_present,
    enforce_auth_rate_limit,
    get_current_user,
    require_csrf,
)
from app.auth.oauth import (
    build_google_authorize_url,
    exchange_code_for_tokens,
    generate_pkce_pair,
    verify_google_id_token,
)
from app.auth.schemas import (
    AuthStatusResponse,
    AuthUserResponse,
    LoginRequest,
    RegisterRequest,
    UserPublic,
)
from app.auth.security import (
    OAUTH_STATE_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    clear_session_cookies,
    decode_jwt_token,
    generate_csrf_token,
    hash_password,
    set_session_cookies,
    sign_value,
    verify_password,
    verify_signed_value,
)
from app.core.exceptions import AppError, ErrorCode
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.database.models import OAuthProviderRecord, UserDocument

router = APIRouter()


async def build_user_public(user: dict[str, Any], db: AsyncDatabase[dict[str, Any]]) -> UserPublic:
    has_prefs = (await db["user_preferences"].count_documents({"user_id": user["_id"]}, limit=1)) > 0
    return UserPublic(
        id=str(user["_id"]),
        email=user["email"],
        first_name=user.get("first_name", ""),
        last_name=user.get("last_name", ""),
        role=user.get("role", "traveler"),
        preferred_currency=user.get("preferred_currency", "USD"),
        preferred_lang=user.get("preferred_lang", "en"),
        home_origin=user.get("home_origin"),
        has_password=bool(user.get("password_hash")),
        oauth_providers=[p.get("provider", "") for p in user.get("oauth_providers", [])],
        has_preferences=has_prefs,
        must_change_password=bool(user.get("must_change_password", False)),
    )


@router.get(
    "/auth/csrf",
    response_model=SuccessEnvelope[AuthStatusResponse],
    summary="Issue or refresh a double-submit CSRF token cookie",
)
async def get_csrf_token(request: Request, response: Response) -> SuccessEnvelope[AuthStatusResponse]:
    settings = request.app.state.settings
    token = generate_csrf_token()
    response.set_cookie(
        key="iw_csrf_token",
        value=token,
        httponly=False,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=settings.JWT_REFRESH_EXPIRE_DAYS * 86400,
        path="/",
    )
    return SuccessEnvelope(
        data=AuthStatusResponse(status="ok", csrf_token=token),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/auth/register",
    status_code=status.HTTP_201_CREATED,
    response_model=SuccessEnvelope[AuthUserResponse],
    summary="Register a new traveler account with Argon2id hashing",
)
async def register_user(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthUserResponse]:
    settings = request.app.state.settings
    _validate_origin_if_present(request, settings)
    enforce_auth_rate_limit(request, "register")

    pw_hash = await hash_password(payload.password)
    doc_model = UserDocument(
        email=payload.email,
        first_name=payload.first_name,
        last_name=payload.last_name,
        password_hash=pw_hash,
        role="traveler",  # Hardcoded lowest privilege on self-registration
    )
    raw_doc = doc_model.model_dump(by_alias=True, exclude_none=True)

    try:
        insert_res = await db["users"].insert_one(raw_doc)
    except DuplicateKeyError as exc:
        raise AppError(
            code=ErrorCode.CONFLICT_RESOURCE,
            message="An account with this email address already exists.",
            status_code=status.HTTP_409_CONFLICT,
            recovery_hint="Sign in with your existing account or continue with Google.",
        ) from exc

    created_user = await db["users"].find_one({"_id": insert_res.inserted_id})
    assert created_user is not None

    set_session_cookies(
        response,
        user_id=str(created_user["_id"]),
        role=created_user["role"],
        token_version=created_user["token_version"],
        settings=settings,
    )
    return SuccessEnvelope(
        data=AuthUserResponse(user=await build_user_public(created_user, db)),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/auth/login",
    response_model=SuccessEnvelope[AuthUserResponse],
    summary="Authenticate via email and password",
)
async def login_user(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthUserResponse]:
    settings = request.app.state.settings
    _validate_origin_if_present(request, settings)
    enforce_auth_rate_limit(request, "login")

    user = await db["users"].find_one({"email": payload.email})
    if not user or not user.get("password_hash"):
        raise AppError(
            code=ErrorCode.AUTH_INVALID_CREDENTIALS,
            message="Invalid email or password.",
            status_code=status.HTTP_401_UNAUTHORIZED,
            recovery_hint="Verify your email and password, or use Google Sign-In if registered via Google.",
        )

    valid = await verify_password(payload.password, user["password_hash"])
    if not valid:
        raise AppError(
            code=ErrorCode.AUTH_INVALID_CREDENTIALS,
            message="Invalid email or password.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    if not user.get("is_active", False):
        raise AppError(
            code=ErrorCode.AUTH_FORBIDDEN,
            message="This account has been deactivated.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    set_session_cookies(
        response,
        user_id=str(user["_id"]),
        role=user["role"],
        token_version=user.get("token_version", 1),
        settings=settings,
    )
    return SuccessEnvelope(
        data=AuthUserResponse(user=await build_user_public(user, db)),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/auth/refresh",
    response_model=SuccessEnvelope[AuthStatusResponse],
    dependencies=[Depends(require_csrf)],
    summary="Rotate session access & refresh cookies",
)
async def refresh_session(
    request: Request,
    response: Response,
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthStatusResponse]:
    settings = request.app.state.settings
    raw_refresh = request.cookies.get(REFRESH_COOKIE_NAME)
    if not raw_refresh:
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Refresh session cookie is missing.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    try:
        payload = decode_jwt_token(raw_refresh, settings, expected_type="refresh")
    except jwt.PyJWTError as exc:
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Refresh session expired or invalid.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        ) from exc

    sub = payload.get("sub")
    if not sub or not ObjectId.is_valid(sub):
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Invalid refresh subject.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    user = await db["users"].find_one({"_id": ObjectId(sub)})
    if not user or not user.get("is_active", False) or user.get("token_version", 1) != payload.get("tv"):
        raise AppError(
            code=ErrorCode.AUTH_SESSION_EXPIRED,
            message="Session is no longer valid.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    csrf_token = set_session_cookies(
        response,
        user_id=str(user["_id"]),
        role=user["role"],
        token_version=user.get("token_version", 1),
        settings=settings,
    )
    return SuccessEnvelope(
        data=AuthStatusResponse(status="refreshed", csrf_token=csrf_token),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/auth/logout",
    response_model=SuccessEnvelope[AuthStatusResponse],
    dependencies=[Depends(require_csrf)],
    summary="Clear session cookies and revoke active session version",
)
async def logout_user(
    request: Request,
    response: Response,
    user: dict[str, Any] | None = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthStatusResponse]:
    settings = request.app.state.settings
    if user is not None:
        await db["users"].update_one(
            {"_id": user["_id"]},
            {"$inc": {"token_version": 1}, "$set": {"updated_at": datetime.now(timezone.utc)}},
        )
    clear_session_cookies(response, settings)
    return SuccessEnvelope(
        data=AuthStatusResponse(status="loggedOut"),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.get(
    "/auth/me",
    response_model=SuccessEnvelope[AuthUserResponse],
    summary="Return currently authenticated user profile",
)
async def get_me(
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthUserResponse]:
    return SuccessEnvelope(
        data=AuthUserResponse(user=await build_user_public(user, db)),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


def _sanitize_next_path(next_path: str | None) -> str:
    if next_path and next_path.startswith("/") and not next_path.startswith("//"):
        return next_path
    return "/explore"


@router.get(
    "/auth/google/login",
    summary="Initiate backend-managed Google OAuth 2.0 Authorization Code flow",
)
async def google_login(
    request: Request,
    next_path: str | None = Query(default="/explore", alias="next"),
) -> RedirectResponse:
    settings = request.app.state.settings
    if not settings.is_google_oauth_configured:
        raise AppError(
            code=ErrorCode.AUTH_OAUTH_FAILED,
            message="Google OAuth login is currently disabled or unconfigured.",
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            recovery_hint="Use email and password sign-in.",
        )

    state = secrets.token_urlsafe(32)
    verifier, challenge = generate_pkce_pair()
    safe_next = _sanitize_next_path(next_path)

    state_payload = json.dumps({"state": state, "verifier": verifier, "next": safe_next})
    signed_cookie = sign_value(state_payload, settings.CSRF_SECRET_KEY.get_secret_value())

    redirect = RedirectResponse(
        url=build_google_authorize_url(settings, state, challenge),
        status_code=status.HTTP_302_FOUND,
    )
    redirect.set_cookie(
        key=OAUTH_STATE_COOKIE_NAME,
        value=signed_cookie,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=300,
        path=f"{settings.API_V1_PREFIX}/auth",
    )
    return redirect


@router.get(
    "/auth/google/callback",
    summary="Verify Google OAuth callback, link/create user safely, and issue HttpOnly cookies",
)
async def google_callback(
    request: Request,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> RedirectResponse:
    settings = request.app.state.settings
    frontend_base = settings.FRONTEND_BASE_URL.rstrip("/")

    def _error_redirect(reason: str) -> RedirectResponse:
        qs = urlencode({"status": "error", "code": reason})
        resp = RedirectResponse(url=f"{frontend_base}/auth/callback?{qs}", status_code=302)
        resp.delete_cookie(key=OAUTH_STATE_COOKIE_NAME, path=f"{settings.API_V1_PREFIX}/auth")
        return resp

    if error or not code or not state:
        return _error_redirect("oauth_denied")

    raw_cookie = verify_signed_value(
        request.cookies.get(OAUTH_STATE_COOKIE_NAME),
        settings.CSRF_SECRET_KEY.get_secret_value(),
    )
    if not raw_cookie:
        return _error_redirect("oauth_state_missing")

    try:
        stored = json.loads(raw_cookie)
    except json.JSONDecodeError:
        return _error_redirect("oauth_state_corrupt")

    if not secrets.compare_digest(stored.get("state", ""), state):
        return _error_redirect("oauth_state_mismatch")

    try:
        tokens = await exchange_code_for_tokens(
            code=code,
            code_verifier=stored["verifier"],
            settings=settings,
        )
        raw_id_token = tokens.get("id_token")
        if not raw_id_token:
            return _error_redirect("oauth_no_id_token")
        claims = verify_google_id_token(raw_id_token, settings)
    except AppError:
        return _error_redirect("oauth_verification_failed")

    google_sub = claims["sub"]
    email = claims["email"].strip().lower()
    email_verified = bool(claims.get("email_verified", False))
    first_name = claims.get("given_name") or email.split("@", 1)[0]
    last_name = claims.get("family_name") or ""
    now = datetime.now(timezone.utc)

    # 1. Lookup by linked Google sub first
    user = await db["users"].find_one(
        {"oauth_providers": {"$elemMatch": {"provider": "google", "provider_user_id": google_sub}}}
    )

    if user is None:
        # 2. Safe account linking strictly requires Google verified email
        existing_by_email = await db["users"].find_one({"email": email})
        if existing_by_email is not None:
            if not email_verified:
                return _error_redirect("oauth_email_unverified")
            oauth_entry = OAuthProviderRecord(
                provider="google",
                provider_user_id=google_sub,
                email_verified=True,
                linked_at=now,
            ).model_dump()
            await db["users"].update_one(
                {"_id": existing_by_email["_id"]},
                {"$push": {"oauth_providers": oauth_entry}, "$set": {"updated_at": now}},
            )
            user = await db["users"].find_one({"_id": existing_by_email["_id"]})
        else:
            if not email_verified:
                return _error_redirect("oauth_email_unverified")
            new_user = UserDocument(
                email=email,
                first_name=first_name,
                last_name=last_name,
                password_hash=None,
                oauth_providers=[
                    OAuthProviderRecord(
                        provider="google",
                        provider_user_id=google_sub,
                        email_verified=True,
                        linked_at=now,
                    )
                ],
                role="traveler",
            ).model_dump(by_alias=True, exclude_none=True)
            insert_res = await db["users"].insert_one(new_user)
            user = await db["users"].find_one({"_id": insert_res.inserted_id})

    assert user is not None
    if not user.get("is_active", False):
        return _error_redirect("account_disabled")

    next_target = _sanitize_next_path(stored.get("next"))
    qs = urlencode({"status": "success", "next": next_target})
    resp = RedirectResponse(url=f"{frontend_base}/auth/callback?{qs}", status_code=302)
    resp.delete_cookie(key=OAUTH_STATE_COOKIE_NAME, path=f"{settings.API_V1_PREFIX}/auth")
    set_session_cookies(
        resp,
        user_id=str(user["_id"]),
        role=user["role"],
        token_version=user.get("token_version", 1),
        settings=settings,
    )
    return resp
