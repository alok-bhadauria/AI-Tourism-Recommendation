"""Foundation verification tests covering settings validation, redaction, models, and endpoints."""

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings, get_settings
from app.core.logging import redact_text
from app.database.client import DatabaseManager
from app.database.models import (
    DestinationDocument,
    GeoJSONPoint,
    SavedItineraryDocument,
    UserDocument,
)
from app.main import create_app


def _valid_test_env() -> dict[str, str]:
    return {
        "APP_ENV": "test",
        "MONGODB_SRV_HOST": "test-cluster.example.mongodb.net",
        "MONGODB_USER": "user@name",
        "MONGODB_PASSWORD": "p@ss:word#123",
        "MONGODB_DATABASE": "intelliwander_test",
        "MONGODB_URI": "",
        "JWT_SECRET_KEY": "a" * 40,
        "CSRF_SECRET_KEY": "b" * 40,
        "GUEST_QUOTA_SECRET": "c" * 40,
        "OPENROUTER_API_KEY": "your_openrouter_api_key_here",
        "OPENWEATHERMAP_API_KEY": "your_openweathermap_api_key_here",
    }


def test_settings_rejects_placeholder_secrets() -> None:
    kwargs = _valid_test_env()
    kwargs["JWT_SECRET_KEY"] = "replace_with_a_strong_random_secret"
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **kwargs)


def test_settings_rejects_bad_ml_weight_sum() -> None:
    kwargs = _valid_test_env()
    kwargs["ML_WEIGHT_INTEREST"] = "0.80"
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **kwargs)


def test_settings_rejects_non_https_external_url() -> None:
    kwargs = _valid_test_env()
    kwargs["OPENROUTER_BASE_URL"] = "http://openrouter.ai/api/v1"
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **kwargs)


def test_settings_percent_encodes_mongodb_credentials() -> None:
    settings = Settings(_env_file=None, **_valid_test_env())
    uri = settings.get_mongodb_uri()
    assert "user%40name:p%40ss%3Aword%23123@" in uri
    assert uri.startswith("mongodb+srv://")


def test_log_redaction_scrubs_secrets() -> None:
    raw = (
        "Error connecting mongodb+srv://alice:mySecret123@cluster.mongodb.net/ "
        "with Bearer eyJhbGciOi.eyJzdWIi.sig123456"
    )
    scrubbed = redact_text(raw)
    assert "mySecret123" not in scrubbed
    assert "sig123456" not in scrubbed
    assert "***:***@" in scrubbed
    assert "[REDACTED_JWT]" in scrubbed


def test_database_document_validation_models() -> None:
    user = UserDocument(email=" Traveler@Example.com ", first_name="Asha")
    assert user.email == "traveler@example.com"
    assert user.role == "traveler"

    dest = DestinationDocument(
        slug="annapurna-circuit-nepal",
        name="Annapurna Circuit",
        country="Nepal",
        region_type="trek_corridor",
        summary="Classic high-altitude Himalayan circuit crossing Thorong La Pass.",
        geo_coords=GeoJSONPoint(coordinates=(83.95, 28.79)),
        difficulty_level="strenuous",
    )
    assert dest.geo_coords.coordinates == (83.95, 28.79)

    pkg = SavedItineraryDocument(trip_id=str(ObjectId()))
    assert pkg.validation_status == "validated"


def test_readiness_returns_503_when_db_unavailable() -> None:
    test_app = create_app(Settings(_env_file=None, **_valid_test_env()))
    with TestClient(test_app) as client:
        test_app.state.db_manager = DatabaseManager()  # disconnected stub
        res = client.get("/api/v1/health/ready")
        assert res.status_code == 503
        body = res.json()
        assert body["success"] is False
        assert body["error"]["code"] == "EXT_DB_UNAVAILABLE"


def test_live_health_and_readiness_with_local_env() -> None:
    """Runs against the configured local environment (.env.local) and Atlas cluster."""
    get_settings.cache_clear()
    live_app = create_app(get_settings())
    with TestClient(live_app) as client:
        res_health = client.get("/api/v1/health")
        assert res_health.status_code == 200
        body = res_health.json()
        assert body["success"] is True
        assert body["data"]["status"] == "ok"
        assert body["data"]["appName"] == "IntelliWander"
        assert "X-Content-Type-Options" in res_health.headers

        res_ready = client.get("/api/v1/health/ready")
        assert res_ready.status_code == 200
        ready_data = res_ready.json()["data"]
        assert ready_data["databaseConnected"] is True
        assert ready_data["presentCollectionsCount"] == 9
        assert ready_data["missingCollections"] == []
