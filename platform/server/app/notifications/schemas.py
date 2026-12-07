"""Schemas for in-app notifications and reminders."""

from datetime import datetime
from typing import Literal

from pydantic import Field

from app.core.responses import CamelModel


class NotificationItem(CamelModel):
    id: str
    category: Literal["permit_reminder", "budget_advisory", "draft_trip", "upcoming_departure"]
    severity: Literal["info", "warning", "action"]
    title: str
    message: str
    trip_id: str | None = None
    action_path: str | None = None
    dismissed: bool = False
    created_at: datetime


class NotificationsListResponse(CamelModel):
    items: list[NotificationItem] = Field(default_factory=list)
    unread_count: int = 0
