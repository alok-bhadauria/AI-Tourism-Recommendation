"""Pydantic v2 document validation models matching docs/database-schema.md."""

from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

from app.core.responses import PyObjectId

TRAVELER_ARCHETYPES: tuple[str, ...] = (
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
)

TRANSPORT_MODES: tuple[str, ...] = ("air", "train", "road", "walking", "hiking_trail")

BACKPACK_CATEGORY_KEYS: tuple[str, ...] = (
    "essential_documents",
    "clothing",
    "footwear",
    "personal_care",
    "electronics",
    "first_aid_medication",
    "trekking_adventure",
    "destination_specific",
    "optional_convenience",
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


class MongoDocumentModel(BaseModel):
    """Base schema for persisted MongoDB documents using snake_case storage fields."""

    model_config = ConfigDict(
        populate_by_name=True,
        str_strip_whitespace=True,
        extra="forbid",
    )


class GeoJSONPoint(MongoDocumentModel):
    type: Literal["Point"] = "Point"
    coordinates: tuple[float, float]  # [longitude, latitude]

    @field_validator("coordinates")
    @classmethod
    def _validate_coords(cls, value: tuple[float, float]) -> tuple[float, float]:
        lon, lat = value
        if not (-180.0 <= lon <= 180.0):
            raise ValueError("Longitude must be within [-180, 180]")
        if not (-90.0 <= lat <= 90.0):
            raise ValueError("Latitude must be within [-90, 90]")
        return value


class OAuthProviderRecord(MongoDocumentModel):
    provider: Literal["google"]
    provider_user_id: str = Field(min_length=1, max_length=255)
    email_verified: bool
    linked_at: datetime = Field(default_factory=_utc_now)


class UserDocument(MongoDocumentModel):
    id: PyObjectId | None = Field(default=None, alias="_id")
    email: EmailStr
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(default="", max_length=100)
    password_hash: str | None = None
    oauth_providers: list[OAuthProviderRecord] = Field(default_factory=list)
    role: Literal["traveler", "admin"] = "traveler"
    token_version: int = Field(default=1, ge=1)
    home_origin: str | None = Field(default=None, max_length=150)
    preferred_currency: str = Field(default="USD", min_length=3, max_length=3)
    preferred_lang: str = Field(default="en", min_length=2, max_length=10)
    dismissed_notifications: list[str] = Field(default_factory=list)
    must_change_password: bool = False
    is_active: bool = True
    created_at: datetime = Field(default_factory=_utc_now)
    updated_at: datetime = Field(default_factory=_utc_now)

    @field_validator("email")
    @classmethod
    def _normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("preferred_currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        return value.upper()


class UserPreferenceDocument(MongoDocumentModel):
    id: PyObjectId | None = Field(default=None, alias="_id")
    user_id: PyObjectId
    interests: list[str] = Field(default_factory=list)
    exclusions: list[str] = Field(default_factory=list)
    budget_tier: Literal["budget", "moderate", "comfort", "luxury"] = "moderate"
    max_budget: float | None = Field(default=None, gt=0)
    currency_code: str = Field(default="USD", min_length=3, max_length=3)
    default_duration_days: int = Field(default=5, ge=1, le=30)
    preferred_seasons: list[str] = Field(default_factory=list)
    travel_style: Literal["relaxed", "balanced", "fast_paced"] = "balanced"
    traveler_type: str = "solo_backpacker"
    group_size: int = Field(default=1, ge=1, le=20)
    transport_modes: list[str] = Field(default_factory=lambda: ["air", "train", "road", "walking"])
    accessibility_needs: list[str] = Field(default_factory=list)
    updated_at: datetime = Field(default_factory=_utc_now)


class RouteWaypoint(MongoDocumentModel):
    name: str
    coords: tuple[float, float]
    elevation_m: int | None = None


class MonthlyClimateEntry(MongoDocumentModel):
    month: int = Field(ge=1, le=12)
    avg_low_c: float
    avg_high_c: float
    precip_level: Literal["low", "moderate", "high"]


class PermitRequirement(MongoDocumentModel):
    name: str
    estimated_fee: float = Field(ge=0)
    currency_code: str = Field(min_length=3, max_length=3)
    authority: str
    notes: str = ""
    verified_as_of: datetime | None = None


class DestinationDocument(MongoDocumentModel):
    id: PyObjectId | None = Field(default=None, alias="_id")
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
    geo_coords: GeoJSONPoint
    route_waypoints: list[RouteWaypoint] = Field(default_factory=list)
    best_seasons: list[str] = Field(default_factory=list)
    monthly_climate: list[MonthlyClimateEntry] = Field(default_factory=list)
    baseline_daily_costs: dict[str, Any] = Field(default_factory=dict)
    connectivity_profile: dict[str, Any] = Field(default_factory=dict)
    permit_requirements: list[PermitRequirement] = Field(default_factory=list)
    popularity_score: float = Field(default=0.5, ge=0.0, le=1.0)
    data_source: Literal["stored_db", "external_api", "researched_api"] = "stored_db"
    updated_at: datetime = Field(default_factory=_utc_now)


class ResearchedDestinationDocument(DestinationDocument):
    """Out-of-catalog researched destination stored cleanly with TTL expiration."""

    query_origin: str = ""
    fetched_at: datetime = Field(default_factory=_utc_now)


class AttractionDocument(MongoDocumentModel):
    id: PyObjectId | None = Field(default=None, alias="_id")
    dest_id: PyObjectId
    osm_id: str | None = None
    poi_type: Literal[
        "attraction",
        "accommodation",
        "cuisine_restaurant",
        "shop_service",
        "medical_pharmacy",
        "restroom",
        "water_refill",
        "atm_bank",
        "transit_hub",
    ]
    name: str = Field(min_length=1, max_length=200)
    category_tags: list[str] = Field(default_factory=list)
    geo_coords: GeoJSONPoint
    elevation_m: int | None = None
    estimated_cost: float = Field(default=0.0, ge=0.0)
    currency_code: str = Field(default="USD", min_length=3, max_length=3)
    avg_visit_hours: float | None = Field(default=None, gt=0.0)
    indoor_flag: bool = False
    data_source: Literal["stored_db", "external_api"] = "stored_db"
    fetched_at: datetime = Field(default_factory=_utc_now)


class RecommendationDocument(MongoDocumentModel):
    id: PyObjectId | None = Field(default=None, alias="_id")
    user_id: PyObjectId | None = None
    guest_session_hash: str | None = None
    dest_id: PyObjectId
    query_snapshot: dict[str, Any] = Field(default_factory=dict)
    ml_similarity_score: float = Field(ge=0.0, le=1.0)
    constraint_score: float = Field(ge=0.0, le=1.0)
    context_score: float = Field(ge=0.0, le=1.0)
    total_score: float = Field(ge=0.0, le=1.0)
    explanation: str
    created_at: datetime = Field(default_factory=_utc_now)


class TripDocument(MongoDocumentModel):
    id: PyObjectId | None = Field(default=None, alias="_id")
    user_id: PyObjectId
    dest_id: PyObjectId
    title: str = Field(min_length=1, max_length=200)
    origin_location: str = ""
    start_date: datetime | None = None
    duration_days: int = Field(ge=1, le=30)
    currency_code: str = Field(default="USD", min_length=3, max_length=3)
    budget_limit: float | None = Field(default=None, gt=0.0)
    budget_tier: Literal["budget", "moderate", "comfort", "luxury"] = "moderate"
    estimated_total_cost: float | None = Field(default=None, ge=0.0)
    travel_style: Literal["relaxed", "balanced", "fast_paced"] = "balanced"
    traveler_type: str = "solo_backpacker"
    group_size: int = Field(default=1, ge=1, le=20)
    waypoints: list[str] = Field(default_factory=list)
    preferred_transport_modes: list[str] = Field(default_factory=lambda: ["air", "train", "road", "walking"])
    destination_source: Literal["stored_db", "researched_api"] = "stored_db"
    status: Literal["draft", "generated", "saved", "completed", "archived"] = "draft"
    share_token: str | None = None
    created_at: datetime = Field(default_factory=_utc_now)
    updated_at: datetime = Field(default_factory=_utc_now)


class BudgetLineItem(MongoDocumentModel):
    label: str
    amount: float = Field(ge=0.0)
    epistemic_status: Literal["verified", "estimated", "assumed"]
    note: str = ""


class BackpackChecklistItem(MongoDocumentModel):
    id: str
    item: str
    category_note: str = ""
    checked: bool = False
    provenance: Literal["stored_db", "external_api", "ai_estimate"] = "ai_estimate"


class BackpackSection(MongoDocumentModel):
    essential_documents: list[BackpackChecklistItem] = Field(default_factory=list)
    clothing: list[BackpackChecklistItem] = Field(default_factory=list)
    footwear: list[BackpackChecklistItem] = Field(default_factory=list)
    personal_care: list[BackpackChecklistItem] = Field(default_factory=list)
    electronics: list[BackpackChecklistItem] = Field(default_factory=list)
    first_aid_medication: list[BackpackChecklistItem] = Field(default_factory=list)
    trekking_adventure: list[BackpackChecklistItem] = Field(default_factory=list)
    destination_specific: list[BackpackChecklistItem] = Field(default_factory=list)
    optional_convenience: list[BackpackChecklistItem] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _upgrade_legacy_5_buckets(cls, data: Any) -> Any:
        if not isinstance(data, dict):
            return data
        legacy_map = {
            "documents_permits_essentials": "essential_documents",
            "must_carry": "clothing",
            "recommended": "personal_care",
            "destination_specific_equipment": "trekking_adventure",
            "optional": "optional_convenience",
        }
        migrated = dict(data)
        for old_k, new_k in legacy_map.items():
            if old_k in migrated:
                old_val = migrated.pop(old_k) or []
                migrated[new_k] = list(migrated.get(new_k) or []) + list(old_val)
        return migrated


class FreshnessRecord(MongoDocumentModel):
    source: Literal["external_api", "stored_db", "ai_estimate", "researched_api"]
    fetched_at: datetime = Field(default_factory=_utc_now)
    note: str = ""


class SavedItineraryDocument(MongoDocumentModel):
    id: PyObjectId | None = Field(default=None, alias="_id")
    trip_id: PyObjectId
    overview: dict[str, Any] = Field(default_factory=dict)
    connectivity: dict[str, Any] = Field(default_factory=dict)
    route_segments: list[dict[str, Any]] = Field(default_factory=list)
    custom_markers: list[dict[str, Any]] = Field(default_factory=list)
    day_plans: list[dict[str, Any]] = Field(default_factory=list)
    backpack: BackpackSection = Field(default_factory=BackpackSection)
    budget: dict[str, Any] = Field(default_factory=dict)
    local_pois_summary: dict[str, Any] = Field(default_factory=dict)
    weather_context: dict[str, Any] = Field(default_factory=dict)
    freshness_meta: dict[str, FreshnessRecord] = Field(default_factory=dict)
    validation_status: Literal["validated", "adjusted_fallback"] = "validated"
    validation_warnings: list[str] = Field(default_factory=list)
    updated_at: datetime = Field(default_factory=_utc_now)


class PackingTemplateDocument(MongoDocumentModel):
    id: PyObjectId | None = Field(default=None, alias="_id")
    user_id: PyObjectId
    name: str = Field(min_length=1, max_length=120)
    traveler_type: str = "solo_backpacker"
    description: str = Field(default="", max_length=300)
    categories: dict[str, list[dict[str, Any]]] = Field(default_factory=dict)
    created_at: datetime = Field(default_factory=_utc_now)
    updated_at: datetime = Field(default_factory=_utc_now)
