"""Shared Pydantic v2 response envelope and camelCase serialization base classes."""

from datetime import datetime, timezone
from typing import Annotated, Any, Generic, TypeVar

from bson import ObjectId
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field
from pydantic.alias_generators import to_camel

T = TypeVar("T")


def _coerce_object_id(value: Any) -> str:
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, str) and ObjectId.is_valid(value):
        return value
    raise ValueError("Invalid MongoDB ObjectId string")


PyObjectId = Annotated[str, BeforeValidator(_coerce_object_id)]


class CamelModel(BaseModel):
    """Base schema translating Python snake_case fields to camelCase JSON at API boundaries."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        from_attributes=True,
        str_strip_whitespace=True,
    )


class ResponseMeta(CamelModel):
    request_id: str
    freshness_meta: dict[str, Any] | None = None
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))


class SuccessEnvelope(CamelModel, Generic[T]):
    success: bool = True
    data: T
    meta: ResponseMeta | None = None


def camelize_dict_keys(obj: Any) -> Any:
    """Recursively transform snake_case dict keys into camelCase for API JSON responses."""
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, ObjectId):
        return str(obj)
    if isinstance(obj, list):
        return [camelize_dict_keys(item) for item in obj]
    if isinstance(obj, dict):
        return {
            (to_camel(k) if isinstance(k, str) and "_" in k else k): camelize_dict_keys(v) for k, v in obj.items()
        }
    return obj
