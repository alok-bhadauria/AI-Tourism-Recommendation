"""User profile and account settings routes."""

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, Request, Response, status
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user, require_csrf
from app.auth.router import build_user_public
from app.auth.schemas import AuthStatusResponse, AuthUserResponse
from app.auth.security import hash_password, set_session_cookies, verify_password
from app.core.exceptions import AppError, ErrorCode
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.users.schemas import ChangePasswordRequest, UpdateProfileRequest

router = APIRouter()


@router.get(
    "/users/me",
    response_model=SuccessEnvelope[AuthUserResponse],
    summary="Retrieve authenticated user account settings",
)
async def get_profile(
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthUserResponse]:
    return SuccessEnvelope(
        data=AuthUserResponse(user=await build_user_public(user, db)),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.patch(
    "/users/me",
    response_model=SuccessEnvelope[AuthUserResponse],
    dependencies=[Depends(require_csrf)],
    summary="Update authenticated user's profile, currency, or home origin",
)
async def update_profile(
    payload: UpdateProfileRequest,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthUserResponse]:
    updates = payload.model_dump(exclude_none=True, by_alias=False)
    if updates:
        updates["updated_at"] = datetime.now(timezone.utc)
        await db["users"].update_one({"_id": user["_id"]}, {"$set": updates})
    refreshed = await db["users"].find_one({"_id": user["_id"]})
    assert refreshed is not None
    return SuccessEnvelope(
        data=AuthUserResponse(user=await build_user_public(refreshed, db)),
        meta=ResponseMeta(request_id=request.state.request_id),
    )


@router.post(
    "/users/me/password",
    response_model=SuccessEnvelope[AuthStatusResponse],
    dependencies=[Depends(require_csrf)],
    summary="Set or update account password via Argon2id and rotate session version",
)
async def update_password(
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthStatusResponse]:
    existing_hash = user.get("password_hash")
    if existing_hash:
        if not payload.current_password:
            raise AppError(
                code=ErrorCode.VALID_SCHEMA_ERROR,
                message="Current password is required to change your password.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )
        if not await verify_password(payload.current_password, existing_hash):
            raise AppError(
                code=ErrorCode.AUTH_INVALID_CREDENTIALS,
                message="Current password is incorrect.",
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

    new_hash = await hash_password(payload.new_password)
    new_tv = user.get("token_version", 1) + 1
    await db["users"].update_one(
        {"_id": user["_id"]},
        {
            "$set": {
                "password_hash": new_hash,
                "token_version": new_tv,
                "must_change_password": False,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    csrf_token = set_session_cookies(
        response,
        user_id=str(user["_id"]),
        role=user["role"],
        token_version=new_tv,
        settings=request.app.state.settings,
    )
    return SuccessEnvelope(
        data=AuthStatusResponse(status="passwordUpdated", csrf_token=csrf_token),
        meta=ResponseMeta(request_id=request.state.request_id),
    )
