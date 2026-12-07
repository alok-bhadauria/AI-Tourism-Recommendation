"""Pydantic schemas for Trip CRUD and public read-only sharing."""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field, field_validator

from app.core.currency import SUPPORTED_CURRENCIES
from app.core.responses import CamelModel


class TripCreateRequest(CamelModel):
    dest_id: str
    title: str | None = Field(default=None, min_length=1, max_length=200)
    origin_location: str = Field(default="", max_length=150)
    start_date: datetime | None = None
    duration_days: int = Field(default=5, ge=1, le=30)
    currency_code: str = Field(default="USD", min_length=3, max_length=3)
    budget_limit: float | None = Field(default=None, gt=0.0)
    budget_tier: Literal["budget", "moderate", "comfort", "luxury"] | None = None
    travel_style: Literal["relaxed", "balanced", "fast_paced"] = "balanced"
    traveler_type: str = Field(default="solo_backpacker", max_length=40)
    group_size: int = Field(default=1, ge=1, le=20)
    waypoints: list[str] = Field(default_factory=list, max_length=10)
    preferred_transport_modes: list[Literal["air", "train", "road", "walking", "hiking_trail"]] = Field(
        default_factory=lambda: ["air", "train", "road", "walking"]
    )

    @field_validator("currency_code")
    @classmethod
    def _check_currency(cls, value: str) -> str:
        upper = value.strip().upper()
        if upper not in SUPPORTED_CURRENCIES:
            raise ValueError(f"Unsupported currency code '{upper}'.")
        return upper


class TripUpdateRequest(CamelModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    origin_location: str | None = Field(default=None, max_length=150)
    start_date: datetime | None = None
    duration_days: int | None = Field(default=None, ge=1, le=30)
    budget_limit: float | None = Field(default=None, gt=0.0)
    budget_tier: Literal["budget", "moderate", "comfort", "luxury"] | None = None
    travel_style: Literal["relaxed", "balanced", "fast_paced"] | None = None
    traveler_type: str | None = Field(default=None, max_length=40)
    group_size: int | None = Field(default=None, ge=1, le=20)
    waypoints: list[str] | None = Field(default=None, max_length=10)
    preferred_transport_modes: list[Literal["air", "train", "road", "walking", "hiking_trail"]] | None = None
    status: Literal["draft", "generated", "saved", "completed", "archived"] | None = None


class TripResponse(CamelModel):
    id: str
    dest_id: str
    destination_name: str
    destination_slug: str
    destination_source: str = "stored_db"
    title: str
    origin_location: str
    start_date: datetime | None = None
    duration_days: int
    currency_code: str
    budget_limit: float | None = None
    budget_tier: str = "moderate"
    estimated_total_cost: float | None = None
    travel_style: str
    traveler_type: str = "solo_backpacker"
    group_size: int = 1
    waypoints: list[str] = Field(default_factory=list)
    preferred_transport_modes: list[str] = Field(default_factory=lambda: ["air", "train", "road", "walking"])
    status: str
    share_token: str | None = None
    has_package: bool = False
    created_at: datetime
    updated_at: datetime


class TripDetailResponse(CamelModel):
    trip: TripResponse
    package: dict[str, Any] | None = None


class TripListResponse(CamelModel):
    items: list[TripResponse]
    total: int
    page: int
    limit: int


class ShareTripResponse(CamelModel):
    share_token: str
    share_url: str


class SharedTripPublicView(CamelModel):
    title: str
    destination_name: str
    country: str
    duration_days: int
    currency_code: str
    travel_style: str
    package: dict[str, Any]
