"""In-app notification endpoints."""

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from pymongo.asynchronous.database import AsyncDatabase

from app.auth.dependencies import get_current_user, require_csrf
from app.auth.schemas import AuthStatusResponse
from app.core.responses import ResponseMeta, SuccessEnvelope
from app.database.client import get_database
from app.notifications.schemas import NotificationsListResponse
from app.notifications.service import build_user_notifications

router = APIRouter()


@router.get(
    "/notifications",
    response_model=SuccessEnvelope[NotificationsListResponse],
    summary="List active preparation reminders and advisories for the current traveler",
)
async def list_notifications(
    request: Request,
    include_dismissed: bool = Query(default=False, alias="includeDismissed"),
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[NotificationsListResponse]:
    data = await build_user_notifications(user, db, include_dismissed=include_dismissed)
    return SuccessEnvelope(data=data, meta=ResponseMeta(request_id=request.state.request_id))


@router.post(
    "/notifications/{notification_id}/dismiss",
    response_model=SuccessEnvelope[AuthStatusResponse],
    dependencies=[Depends(require_csrf)],
    summary="Dismiss an in-app trip reminder",
)
async def dismiss_notification(
    notification_id: str,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
    db: AsyncDatabase[dict[str, Any]] = Depends(get_database),
) -> SuccessEnvelope[AuthStatusResponse]:
    await db["users"].update_one(
        {"_id": user["_id"]},
        {"$addToSet": {"dismissed_notifications": notification_id[:120]}},
    )
    return SuccessEnvelope(
        data=AuthStatusResponse(status="dismissed"),
        meta=ResponseMeta(request_id=request.state.request_id),
    )
