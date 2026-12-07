"""Pydantic schemas for destination discovery, detail, and side-by-side comparison."""

from typing import Any

from pydantic import Field, field_validator

from app.core.currency import SUPPORTED_CURRENCIES
from app.core.responses import CamelModel


class DestinationSummary(CamelModel):
    id: str
    slug: str
    name: str
    country: str
    region_type: str
    summary: str
    tags: list[str]
    terrain_tags: list[str]
    difficulty_level: str
    elevation_range_m: dict[str, int]
    recommended_days_range: dict[str, int]
    geo_coords: dict[str, Any]
    best_seasons: list[str]
    baseline_daily_costs: dict[str, Any]
    popularity_score: float
    data_source: str


class DestinationDetail(DestinationSummary):
    route_waypoints: list[dict[str, Any]] = Field(default_factory=list)
    monthly_climate: list[dict[str, Any]] = Field(default_factory=list)
    connectivity_profile: dict[str, Any] = Field(default_factory=dict)
    permit_requirements: list[dict[str, Any]] = Field(default_factory=list)


class DestinationListResponse(CamelModel):
    items: list[DestinationSummary]
    total: int
    page: int
    limit: int


class CompareDestinationsRequest(CamelModel):
    destination_ids: list[str] = Field(min_length=2, max_length=3)
    currency_code: str = Field(default="USD", min_length=3, max_length=3)

    @field_validator("currency_code")
    @classmethod
    def _validate_currency(cls, value: str) -> str:
        upper = value.strip().upper()
        if upper not in SUPPORTED_CURRENCIES:
            raise ValueError(f"Unsupported currency code '{upper}'.")
        return upper


class ComparedDestinationItem(CamelModel):
    destination: DestinationSummary
    converted_daily_costs: dict[str, float]
    currency_code: str
    weather_summary: dict[str, Any]
    poi_count: int
    permit_count: int
    connectivity_summary: dict[str, Any]


class CompareDestinationsResponse(CamelModel):
    items: list[ComparedDestinationItem]
    guest_quota_remaining: int | None = None
