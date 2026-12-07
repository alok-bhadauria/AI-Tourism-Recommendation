"""Centralized environment configuration and validation using pydantic-settings."""

from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import quote_plus

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# platform/server/app/core/config.py -> parents[4] is repository root
REPO_ROOT = Path(__file__).resolve().parents[4]
SERVER_ROOT = Path(__file__).resolve().parents[2]
ENV_LOCAL_PATH = REPO_ROOT / ".env.local"
ENV_FALLBACK_PATH = REPO_ROOT / ".env"

_PLACEHOLDER_PREFIXES = ("your_", "replace_", "changeme")


def _is_placeholder(value: str | None) -> bool:
    if not value:
        return True
    lowered = value.strip().lower()
    return lowered == "" or lowered.startswith(_PLACEHOLDER_PREFIXES) or ("<" in lowered and ">" in lowered)


class Settings(BaseSettings):
    """Validated runtime settings loaded from process env and `.env.local`."""

    model_config = SettingsConfigDict(
        env_file=[str(ENV_FALLBACK_PATH), str(ENV_LOCAL_PATH)],
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=True,
    )

    # 1. Application
    APP_NAME: str = "IntelliWander"
    APP_VERSION: str = "0.1.0"
    APP_ENV: Literal["development", "staging", "production", "test"] = "development"
    APP_DEBUG: bool = True
    APP_LOG_LEVEL: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = "INFO"
    API_V1_PREFIX: str = "/api/v1"
    SERVER_HOST: str = "127.0.0.1"
    SERVER_PORT: int = Field(default=8000, ge=1, le=65535)
    FRONTEND_BASE_URL: str = "http://localhost:5173"
    CORS_ORIGINS: str = "http://localhost:5173"

    # 2. MongoDB Atlas
    MONGODB_SRV_HOST: str = ""
    MONGODB_USER: str = ""
    MONGODB_PASSWORD: SecretStr = SecretStr("")
    MONGODB_DATABASE: str = "intelliwander"
    MONGODB_APP_NAME: str = "IntelliWander"
    MONGODB_URI: SecretStr = SecretStr("")
    MONGODB_SERVER_SELECTION_TIMEOUT_MS: int = Field(default=8000, ge=1000, le=60000)

    # 3. Authentication & Security
    JWT_SECRET_KEY: SecretStr
    JWT_ALGORITHM: Literal["HS256", "HS384", "HS512"] = "HS256"
    JWT_ACCESS_EXPIRE_MINUTES: int = Field(default=30, ge=5, le=1440)
    JWT_REFRESH_EXPIRE_DAYS: int = Field(default=7, ge=1, le=90)
    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: Literal["lax", "strict", "none"] = "lax"
    CSRF_SECRET_KEY: SecretStr
    GUEST_QUOTA_SECRET: SecretStr

    # 4. Google OAuth 2.0
    ENABLE_GOOGLE_LOGIN: bool = True
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: SecretStr = SecretStr("")
    GOOGLE_REDIRECT_URI: str = "http://localhost:8000/api/v1/auth/google/callback"

    # 5. AI & LLM (Gemini via OpenRouter)
    ENABLE_AI: bool = True
    OPENROUTER_API_KEY: SecretStr = SecretStr("")
    OPENROUTER_BASE_URL: str = "https://openrouter.ai/api/v1"
    OPENROUTER_MODEL: str = "google/gemini-2.5-flash-lite"
    OPENROUTER_TIMEOUT_SECONDS: int = Field(default=25, ge=1, le=120)
    OPENROUTER_MAX_RETRIES: int = Field(default=3, ge=0, le=5)

    # 6. Machine Learning & Weights
    ENABLE_TF_RERANKER: bool = False
    ML_WEIGHT_INTEREST: float = Field(default=0.40, ge=0.0, le=1.0)
    ML_WEIGHT_BUDGET: float = Field(default=0.25, ge=0.0, le=1.0)
    ML_WEIGHT_SEASON: float = Field(default=0.20, ge=0.0, le=1.0)
    ML_WEIGHT_DURATION: float = Field(default=0.15, ge=0.0, le=1.0)

    # 7. External Integrations
    OPENWEATHERMAP_API_KEY: SecretStr = SecretStr("")
    OPENWEATHERMAP_BASE_URL: str = "https://api.openweathermap.org/data/2.5"
    OPENWEATHERMAP_TIMEOUT_SECONDS: int = Field(default=8, ge=1, le=60)
    OSM_OVERPASS_URL: str = "https://overpass-api.de/api/interpreter"
    OSM_NOMINATIM_URL: str = "https://nominatim.openstreetmap.org"
    OSM_USER_AGENT: str = "IntelliWander/1.0 (contact@intelliwander.local)"
    OSM_TIMEOUT_SECONDS: int = Field(default=12, ge=1, le=60)

    # 8. Rate Limiting, Guest Quotas & Caching
    GUEST_DAILY_RECOMMENDATION_LIMIT: int = Field(default=10, ge=1, le=500)
    GUEST_DAILY_COMPARE_LIMIT: int = Field(default=5, ge=1, le=200)
    AUTH_RATE_LIMIT_PER_MINUTE: int = Field(default=10, ge=1, le=200)
    CONTEXT_CACHE_TTL_SECONDS: int = Field(default=1800, ge=60, le=86400)

    @field_validator("API_V1_PREFIX")
    @classmethod
    def _validate_api_prefix(cls, value: str) -> str:
        if not value.startswith("/"):
            raise ValueError("API_V1_PREFIX must start with '/'")
        return value.rstrip("/")

    @field_validator(
        "OPENROUTER_BASE_URL",
        "OPENWEATHERMAP_BASE_URL",
        "OSM_OVERPASS_URL",
        "OSM_NOMINATIM_URL",
    )
    @classmethod
    def _validate_https_url(cls, value: str) -> str:
        if not value.startswith("https://"):
            raise ValueError(f"External integration URL must use HTTPS: {value}")
        return value.rstrip("/")

    @field_validator("CORS_ORIGINS")
    @classmethod
    def _validate_cors(cls, value: str) -> str:
        origins = [o.strip().rstrip("/") for o in value.split(",") if o.strip()]
        if not origins:
            raise ValueError("CORS_ORIGINS must define at least one allowed origin")
        if "*" in origins:
            raise ValueError("Wildcard '*' CORS_ORIGINS is disallowed with credentialed cookies")
        return ",".join(origins)

    @field_validator("JWT_SECRET_KEY", "CSRF_SECRET_KEY", "GUEST_QUOTA_SECRET")
    @classmethod
    def _validate_secret_length(cls, secret: SecretStr) -> SecretStr:
        raw = secret.get_secret_value()
        if _is_placeholder(raw) or len(raw) < 32:
            raise ValueError(
                "Cryptographic secret must be set to a non-placeholder value of at least 32 characters"
            )
        return secret

    @model_validator(mode="after")
    def _validate_cross_fields(self) -> "Settings":
        # Validate MongoDB connection configuration
        explicit_uri = self.MONGODB_URI.get_secret_value().strip()
        if explicit_uri:
            if not explicit_uri.startswith(("mongodb://", "mongodb+srv://")) or _is_placeholder(explicit_uri):
                raise ValueError("MONGODB_URI must be a valid non-placeholder mongodb:// or mongodb+srv:// URI")
        else:
            if (
                _is_placeholder(self.MONGODB_SRV_HOST)
                or _is_placeholder(self.MONGODB_USER)
                or _is_placeholder(self.MONGODB_PASSWORD.get_secret_value())
            ):
                raise ValueError(
                    "Provide either a valid MONGODB_URI or non-placeholder "
                    "MONGODB_SRV_HOST, MONGODB_USER, and MONGODB_PASSWORD"
                )

        if not self.MONGODB_DATABASE.strip():
            raise ValueError("MONGODB_DATABASE must not be empty")

        # Validate ML weights sum to 1.0
        total_weight = (
            self.ML_WEIGHT_INTEREST + self.ML_WEIGHT_BUDGET + self.ML_WEIGHT_SEASON + self.ML_WEIGHT_DURATION
        )
        if abs(total_weight - 1.0) > 1e-6:
            raise ValueError(f"Recommendation ML weights must sum to 1.0 (got {total_weight:.4f})")

        # Cookie SameSite=none strictly requires Secure=true
        if self.COOKIE_SAMESITE == "none" and not self.COOKIE_SECURE:
            raise ValueError("COOKIE_SECURE must be True when COOKIE_SAMESITE is 'none'")

        # Strict production checks
        if self.APP_ENV == "production":
            if not self.COOKIE_SECURE:
                raise ValueError("COOKIE_SECURE must be True in production")
            if self.ENABLE_GOOGLE_LOGIN and (
                _is_placeholder(self.GOOGLE_CLIENT_ID)
                or _is_placeholder(self.GOOGLE_CLIENT_SECRET.get_secret_value())
            ):
                raise ValueError("Google OAuth credentials must be set in production when enabled")

        return self

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.CORS_ORIGINS.split(",") if o.strip()]

    @property
    def is_openrouter_configured(self) -> bool:
        return not _is_placeholder(self.OPENROUTER_API_KEY.get_secret_value())

    @property
    def is_weather_configured(self) -> bool:
        return not _is_placeholder(self.OPENWEATHERMAP_API_KEY.get_secret_value())

    @property
    def is_google_oauth_configured(self) -> bool:
        return (
            self.ENABLE_GOOGLE_LOGIN
            and not _is_placeholder(self.GOOGLE_CLIENT_ID)
            and not _is_placeholder(self.GOOGLE_CLIENT_SECRET.get_secret_value())
        )

    def get_mongodb_uri(self) -> str:
        """Build or return percent-encoded MongoDB connection URI cleanly."""
        explicit_uri = self.MONGODB_URI.get_secret_value().strip()
        if explicit_uri:
            return explicit_uri

        encoded_user = quote_plus(self.MONGODB_USER.strip())
        encoded_pass = quote_plus(self.MONGODB_PASSWORD.get_secret_value().strip())
        encoded_app = quote_plus(self.MONGODB_APP_NAME.strip() or self.APP_NAME)
        host = self.MONGODB_SRV_HOST.strip().rstrip("/")
        return (
            f"mongodb+srv://{encoded_user}:{encoded_pass}@{host}/"
            f"?retryWrites=true&w=majority&appName={encoded_app}"
        )


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached validated Settings instance."""
    return Settings()
