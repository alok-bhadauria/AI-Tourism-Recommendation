"""Schemas for role-protected admin overview, service health, telemetry, and CRUD."""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.core.responses import CamelModel


class AdminOverviewResponse(CamelModel):
    counts: dict[str, int]
    trip_status_breakdown: dict[str, int]
    uptime_seconds: float
    total_requests: int
    active_guest_quota_buckets: int
    days: int = 30
    analytics: dict[str, Any] = Field(default_factory=dict)


class AdminUserItem(CamelModel):
    id: str
    email: str
    first_name: str
    last_name: str
    role: str
    is_active: bool
    oauth_providers: list[str]
    created_at: datetime


class AdminUserUpdateRequest(CamelModel):
    is_active: bool | None = None
    role: Literal["traveler", "admin"] | None = None


class AdminDestinationUpsertRequest(CamelModel):
    slug: str = Field(min_length=2, max_length=120)
    name: str = Field(min_length=2, max_length=150)
    country: str = Field(min_length=2, max_length=120)
    region_type: Literal["city", "region", "trek_corridor", "island"]
    summary: str = Field(min_length=10)
    tags: list[str] = Field(default_factory=list)
    terrain_tags: list[str] = Field(default_factory=list)
    difficulty_level: Literal["easy", "moderate", "challenging", "strenuous"] = "moderate"
    elevation_range_m: dict[str, int] = Field(default_factory=lambda: {"min": 0, "max": 0})
    recommended_days_range: dict[str, int] = Field(default_factory=lambda: {"min": 2, "max": 7})
    geo_coords: dict[str, Any]
    route_waypoints: list[dict[str, Any]] = Field(default_factory=list)
    best_seasons: list[str] = Field(default_factory=list)
    monthly_climate: list[dict[str, Any]] = Field(default_factory=list)
    baseline_daily_costs: dict[str, Any] = Field(default_factory=dict)
    connectivity_profile: dict[str, Any] = Field(default_factory=dict)
    permit_requirements: list[dict[str, Any]] = Field(default_factory=list)
    popularity_score: float = Field(default=0.5, ge=0.0, le=1.0)


class AdminDestinationPatchRequest(CamelModel):
    name: str | None = Field(default=None, min_length=2, max_length=150)
    country: str | None = Field(default=None, min_length=2, max_length=120)
    region_type: Literal["city", "region", "trek_corridor", "island"] | None = None
    summary: str | None = Field(default=None, min_length=10)
    tags: list[str] | None = None
    terrain_tags: list[str] | None = None
    difficulty_level: Literal["easy", "moderate", "challenging", "strenuous"] | None = None
    elevation_range_m: dict[str, int] | None = None
    recommended_days_range: dict[str, int] | None = None
    best_seasons: list[str] | None = None
    baseline_daily_costs: dict[str, Any] | None = None
    connectivity_profile: dict[str, Any] | None = None
    permit_requirements: list[dict[str, Any]] | None = None
    popularity_score: float | None = Field(default=None, ge=0.0, le=1.0)
