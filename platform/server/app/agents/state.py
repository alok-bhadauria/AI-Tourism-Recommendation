"""Shared typed workflow state across the seven logical IntelliWander agents."""

from typing import Any, Literal, TypedDict


class TravelGraphState(TypedDict, total=False):
    request_id: str
    mode: Literal["discover", "full_package", "regenerate_section", "regenerate_day"]
    user_id: str | None
    target_section: str | None
    target_day_number: int | None
    instructions: str | None
    limit: int

    # Preferences & Intent
    raw_query: str | None
    saved_preferences: dict[str, Any] | None
    explicit_filters: dict[str, Any]
    preference_schema: dict[str, Any]
    extracted_destination: str | None
    missing_fields: list[str]
    follow_up_questions: list[dict[str, Any]]
    parse_mode: str

    # Context & Destinations
    candidate_destinations: list[dict[str, Any]]
    researched_destination: dict[str, Any] | None
    selected_destination: dict[str, Any] | None
    trip: dict[str, Any] | None
    attractions_and_pois: list[dict[str, Any]]
    pois_result: dict[str, Any]
    weather_context: dict[str, Any]

    # Outputs
    ranked_recommendations: list[dict[str, Any]]
    relaxed_constraints_applied: bool
    trip_package_draft: dict[str, Any] | None
    existing_package: dict[str, Any] | None

    # Validation & Resilience
    validation_passed: bool
    validation_errors: list[dict[str, str]]
    retry_count: int
    fallback_used: list[str]
