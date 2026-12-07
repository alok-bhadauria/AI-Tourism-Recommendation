"""Pydantic request and response schemas for authentication endpoints."""

import re

from pydantic import EmailStr, Field, field_validator

from app.core.responses import CamelModel

_PASSWORD_SPECIAL_RE = re.compile(r"[!@#$%^&*(),.?\":{}|<>_\-\[\]\\/+=~`;']")


def validate_password_strength(password: str) -> str:
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    if len(password) > 128:
        raise ValueError("Password must not exceed 128 characters.")
    if not re.search(r"[A-Z]", password):
        raise ValueError("Password must contain at least one uppercase letter.")
    if not re.search(r"[a-z]", password):
        raise ValueError("Password must contain at least one lowercase letter.")
    if not re.search(r"[0-9]", password):
        raise ValueError("Password must contain at least one numeric digit.")
    if not _PASSWORD_SPECIAL_RE.search(password):
        raise ValueError("Password must contain at least one special character.")
    return password


class RegisterRequest(CamelModel):
    first_name: str = Field(min_length=1, max_length=100)
    last_name: str = Field(default="", max_length=100)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def _norm_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("password")
    @classmethod
    def _check_pw(cls, value: str) -> str:
        return validate_password_strength(value)


class LoginRequest(CamelModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _norm_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()


class UserPublic(CamelModel):
    id: str
    email: str
    first_name: str
    last_name: str
    role: str
    preferred_currency: str
    preferred_lang: str
    home_origin: str | None = None
    has_password: bool = False
    oauth_providers: list[str] = Field(default_factory=list)
    has_preferences: bool = False
    must_change_password: bool = False


class AuthUserResponse(CamelModel):
    user: UserPublic


class AuthStatusResponse(CamelModel):
    status: str
    csrf_token: str | None = None
