"""Schemas for hybrid destination recommendations and AI dynamic discovery planning."""

from typing import Any, Literal

from pydantic import Field, field_validator

from app.core.currency import SUPPORTED_CURRENCIES
from app.core.responses import CamelModel
from app.destinations.schemas import DestinationSummary


class RecommendationRequest(CamelModel):
    query_text: str | None = Field(default=None, max_length=1000)
    interests: list[str] | None = Field(default=None, max_length=20)
    exclusions: list[str] | None = Field(default=None, max_length=20)
    budget_tier: Literal["budget", "moderate", "comfort", "luxury"] | None = None
    max_budget: float | None = Field(default=None, gt=0)
    currency_code: str = Field(default="USD", min_length=3, max_length=3)
    duration_days: int | None = Field(default=None, ge=1, le=30)
    target_season: str | None = Field(default=None, max_length=30)
    travel_style: Literal["relaxed", "balanced", "fast_paced"] | None = None
    traveler_type: str | None = Field(default=None, max_length=40)
    group_size: int | None = Field(default=None, ge=1, le=20)
    home_origin: str | None = Field(default=None, max_length=150)
    target_destination: str | None = Field(default=None, max_length=150)
    limit: int = Field(default=6, ge=1, le=20)

    @field_validator("currency_code")
    @classmethod
    def _norm_currency(cls, value: str) -> str:
        upper = value.strip().upper()
        if upper not in SUPPORTED_CURRENCIES:
            raise ValueError(f"Unsupported currency code '{upper}'.")
        return upper


class ScoreBreakdown(CamelModel):
    interest_alignment: float
    budget_compatibility: float
    seasonality_fit: float
    duration_pace_fit: float


class RankedDestinationItem(CamelModel):
    destination: DestinationSummary
    total_score: float
    estimated_ground_total: float
    currency_code: str
    score_breakdown: ScoreBreakdown
    explanation: str


class RecommendationResponse(CamelModel):
    ranked_destinations: list[RankedDestinationItem]
    effective_preferences: dict[str, Any]
    extracted_destination: str | None = None
    researched_destination: DestinationSummary | None = None
    missing_fields: list[str] = Field(default_factory=list)
    follow_up_questions: list[dict[str, Any]] = Field(default_factory=list)
    quick_preview: dict[str, Any] | None = None
    relaxed_constraints_applied: bool
    fallback_used: list[str] = Field(default_factory=list)
    guest_quota_remaining: int | None = None
