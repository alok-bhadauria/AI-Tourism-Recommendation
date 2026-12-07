"""Pydantic schemas for user profile updates and password management."""

from pydantic import Field, field_validator

from app.auth.schemas import validate_password_strength
from app.core.currency import SUPPORTED_CURRENCIES
from app.core.responses import CamelModel


class UpdateProfileRequest(CamelModel):
    first_name: str | None = Field(default=None, min_length=1, max_length=100)
    last_name: str | None = Field(default=None, max_length=100)
    home_origin: str | None = Field(default=None, max_length=150)
    preferred_currency: str | None = Field(default=None, min_length=3, max_length=3)
    preferred_lang: str | None = Field(default=None, min_length=2, max_length=10)

    @field_validator("preferred_currency")
    @classmethod
    def _validate_currency(cls, value: str | None) -> str | None:
        if value is None:
            return None
        upper = value.strip().upper()
        if upper not in SUPPORTED_CURRENCIES:
            raise ValueError(f"Unsupported currency code '{upper}'.")
        return upper


class ChangePasswordRequest(CamelModel):
    current_password: str | None = Field(default=None, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("new_password")
    @classmethod
    def _check_pw(cls, value: str) -> str:
        return validate_password_strength(value)
