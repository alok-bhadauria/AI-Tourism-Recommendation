"""Pydantic schemas for travel preferences and NL parsing."""

from typing import Any, Literal

from pydantic import Field, field_validator, model_validator

from app.core.currency import SUPPORTED_CURRENCIES
from app.core.responses import CamelModel
from app.database.models import TRAVELER_ARCHETYPES


class FollowUpQuestion(CamelModel):
    field: str
    question: str
    reason: str
    input_type: Literal["text", "number", "select"] = "text"
    suggested_options: list[str] = Field(default_factory=list)


class PreferenceSchema(CamelModel):
    interests: list[str] = Field(default_factory=list, max_length=20)
    exclusions: list[str] = Field(default_factory=list, max_length=20)
    budget_tier: Literal["budget", "moderate", "comfort", "luxury"] = "moderate"
    max_budget: float | None = Field(default=None, gt=0)
    currency_code: str = Field(default="USD", min_length=3, max_length=3)
    default_duration_days: int = Field(default=5, ge=1, le=30)
    preferred_seasons: list[str] = Field(default_factory=list, max_length=12)
    travel_style: Literal["relaxed", "balanced", "fast_paced"] = "balanced"
    traveler_type: Literal[
        "solo_backpacker",
        "couple",
        "family",
        "friends_group",
        "adventure",
        "trekker",
        "budget",
        "luxury",
        "senior",
        "first_time",
    ] = "solo_backpacker"
    group_size: int = Field(default=1, ge=1, le=20)
    transport_modes: list[Literal["air", "train", "road", "walking", "hiking_trail"]] = Field(
        default_factory=lambda: ["air", "train", "road", "walking"]
    )
    accessibility_needs: list[str] = Field(default_factory=list, max_length=15)
    target_destination: str | None = Field(default=None, max_length=150)
    home_origin: str | None = Field(default=None, max_length=150)

    @model_validator(mode="before")
    @classmethod
    def _coerce_null_defaults(cls, raw: Any) -> Any:
        """Drop explicit null values on defaulted non-nullable fields from LLM JSON outputs."""
        if not isinstance(raw, dict):
            return raw
        non_null_fields = (
            "interests",
            "exclusions",
            "budget_tier",
            "budgetTier",
            "currency_code",
            "currencyCode",
            "default_duration_days",
            "defaultDurationDays",
            "preferred_seasons",
            "preferredSeasons",
            "travel_style",
            "travelStyle",
            "traveler_type",
            "travelerType",
            "group_size",
            "groupSize",
            "transport_modes",
            "transportModes",
            "accessibility_needs",
            "accessibilityNeeds",
        )
        cleaned = dict(raw)
        for key in non_null_fields:
            if key in cleaned and cleaned[key] is None:
                del cleaned[key]
        for list_key in ("interests", "exclusions", "preferred_seasons", "preferredSeasons", "accessibility_needs", "accessibilityNeeds"):
            if isinstance(cleaned.get(list_key), list):
                cleaned[list_key] = [str(x).strip() for x in cleaned[list_key] if x]
        return cleaned

    @field_validator("currency_code", mode="before")
    @classmethod
    def _check_currency(cls, value: str | None) -> str:
        if not value:
            return "USD"
        upper = str(value).strip().upper()
        if upper not in SUPPORTED_CURRENCIES:
            return "USD"
        return upper

    @field_validator("traveler_type", mode="before")
    @classmethod
    def _norm_traveler_type(cls, value: str | None) -> str:
        if not value:
            return "solo_backpacker"
        cleaned = str(value).strip().lower().replace(" ", "_").replace("-", "_")
        return cleaned if cleaned in TRAVELER_ARCHETYPES else "solo_backpacker"


class PreferenceParseRequest(CamelModel):
    query_text: str = Field(min_length=3, max_length=1000)


class PreferenceParseResponse(CamelModel):
    preferences: PreferenceSchema
    parse_mode: Literal["llm_structured", "regex_fallback"]
    extracted_origin: str | None = None
    extracted_destination: str | None = None
    missing_fields: list[str] = Field(default_factory=list)
    follow_up_questions: list[FollowUpQuestion] = Field(default_factory=list)
