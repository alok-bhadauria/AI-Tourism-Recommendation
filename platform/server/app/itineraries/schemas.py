"""Pydantic schemas for Trip Knowledge Package, custom markers, 9-category backpack & packing templates."""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.core.responses import CamelModel


class RegenerateSectionRequest(CamelModel):
    instructions: str | None = Field(default=None, max_length=500)


class RegenerateDayRequest(CamelModel):
    day_number: int = Field(ge=1, le=30)
    instructions: str | None = Field(default=None, max_length=500)


class PatchItineraryRequest(CamelModel):
    day_plans: list[dict[str, Any]] | None = None
    backpack_updates: list[dict[str, Any]] | None = None  # [{ action: 'toggle'|'add'|'edit'|'delete', bucket, id, item, categoryNote, checked }]
    budget_overrides: list[dict[str, Any]] | None = None  # [{ categoryKey, label, amount }]
    custom_markers: list[dict[str, Any]] | None = None
    group_size: int | None = Field(default=None, ge=1, le=20)


class CustomMarkerCreateRequest(CamelModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(default="custom_user", max_length=40)
    note: str = Field(default="", max_length=300)
    coords: tuple[float, float]  # [lon, lat]


class CustomMarkerPatchRequest(CamelModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    category: str | None = Field(default=None, max_length=40)
    note: str | None = Field(default=None, max_length=300)


class PackingTemplateCreateRequest(CamelModel):
    name: str = Field(min_length=1, max_length=120)
    traveler_type: str = Field(default="solo_backpacker", max_length=40)
    description: str = Field(default="", max_length=300)
    categories: dict[str, list[dict[str, Any]]] = Field(default_factory=dict)


class TripKnowledgePackageResponse(CamelModel):
    id: str
    trip_id: str
    overview: dict[str, Any]
    connectivity: dict[str, Any]
    route_segments: list[dict[str, Any]] = Field(default_factory=list)
    custom_markers: list[dict[str, Any]] = Field(default_factory=list)
    day_plans: list[dict[str, Any]]
    backpack: dict[str, Any]
    budget: dict[str, Any]
    local_pois_summary: dict[str, Any]
    weather_context: dict[str, Any]
    freshness_meta: dict[str, Any]
    validation_status: Literal["validated", "adjusted_fallback"]
    validation_warnings: list[str]
    updated_at: datetime
