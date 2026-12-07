"""Comprehensive Prompt 07 audit, security regression, AI fallback, and E2E integration tests."""

from collections.abc import Generator
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.integrations.osm import OSMService
from app.main import create_app


@pytest.fixture(scope="module")
def audit_client() -> Generator[tuple[TestClient, Any], None, None]:
    get_settings.cache_clear()
    base = get_settings()
    test_settings = Settings(
        APP_ENV="test",
        MONGODB_URI=base.get_mongodb_uri(),
        MONGODB_DATABASE="intelliwander_audit_test",
        JWT_SECRET_KEY=base.JWT_SECRET_KEY,
        CSRF_SECRET_KEY=base.CSRF_SECRET_KEY,
        GUEST_QUOTA_SECRET=base.GUEST_QUOTA_SECRET,
        ENABLE_AI=False,  # deterministic offline/fallback verification for repeatable suite
        GUEST_DAILY_RECOMMENDATION_LIMIT=5,
        GUEST_DAILY_COMPARE_LIMIT=3,
        AUTH_RATE_LIMIT_PER_MINUTE=50,
    )
    app = create_app(test_settings)
    with TestClient(app) as client:
        yield client, app
        if app.state.db_manager.client is not None:
            client.portal.call(app.state.db_manager.client.drop_database, "intelliwander_audit_test")


def _csrf_headers(client: TestClient) -> dict[str, str]:
    token = client.cookies.get("iw_csrf_token")
    if not token:
        client.get("/api/v1/auth/csrf")
        token = client.cookies.get("iw_csrf_token", "")
    return {"X-CSRF-Token": token}


def test_nosql_injection_and_input_validation_blocked(audit_client: tuple[TestClient, Any]) -> None:
    client, _ = audit_client
    client.cookies.clear()

    # 1. Regex/NoSQL injection characters in catalog search must be escaped safely (200 empty, not 500)
    res_regex = client.get("/api/v1/destinations", params={"q": ".*($ne).*[abc", "limit": 50})
    assert res_regex.status_code == 200
    assert isinstance(res_regex.json()["data"]["items"], list)

    # 2. Enforcing max limit=50 query boundary (matching fixed AdminCatalogPage limit=50)
    res_limit_bad = client.get("/api/v1/destinations", params={"limit": 100})
    assert res_limit_bad.status_code == 422

    # 3. Attempting dict/operator injection inside JSON login email is rejected cleanly with 422
    res_inj = client.post("/api/v1/auth/login", json={"email": {"$ne": ""}, "password": "Password!123"})
    assert res_inj.status_code == 422


def test_refresh_cookie_requires_csrf_even_when_access_cookie_absent(
    audit_client: tuple[TestClient, Any],
) -> None:
    client, _ = audit_client
    client.cookies.clear()

    reg = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Aarav",
            "lastName": "Mehta",
            "email": "aarav.refresh@example.com",
            "password": "StrongPassword!99",
        },
    )
    assert reg.status_code == 201

    # Simulate browser state where access cookie expired/dropped while refresh cookie remains
    client.cookies.delete("iw_access_token")
    csrf_missing = client.post("/api/v1/auth/refresh")
    assert csrf_missing.status_code == 403
    assert csrf_missing.json()["error"]["code"] == "AUTH_CSRF_INVALID"

    # Valid double-submit CSRF header rotates session cookies cleanly
    refresh_ok = client.post("/api/v1/auth/refresh", headers=_csrf_headers(client))
    assert refresh_ok.status_code == 200
    assert "iw_access_token" in client.cookies


def test_section_regeneration_preserves_manual_verified_budget_and_schema_contracts(
    audit_client: tuple[TestClient, Any],
) -> None:
    client, _ = audit_client
    client.cookies.clear()

    reg = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Kiran",
            "lastName": "Rao",
            "email": "kiran.audit@example.com",
            "password": "StrongPassword!99",
        },
    )
    assert reg.status_code == 201

    # Preferences with exact UI enum values
    pref = client.put(
        "/api/v1/preferences",
        headers=_csrf_headers(client),
        json={
            "interests": ["trekking", "heritage"],
            "exclusions": ["nightlife"],
            "budgetTier": "moderate",
            "maxBudget": 65000,
            "currencyCode": "INR",
            "defaultDurationDays": 5,
            "preferredSeasons": ["autumn"],
            "travelStyle": "relaxed",
            "homeOrigin": "Pune",
        },
    )
    assert pref.status_code == 200

    # Dynamically pick an existing seeded destination slug
    dest_list = client.get("/api/v1/destinations", params={"limit": 1})
    assert dest_list.status_code == 200
    target_slug = dest_list.json()["data"]["items"][0]["slug"]

    # Create trip & generate package
    trip_res = client.post(
        "/api/v1/trips",
        headers=_csrf_headers(client),
        json={
            "destId": target_slug,
            "originLocation": "Pune",
            "durationDays": 4,
            "currencyCode": "INR",
            "budgetLimit": 65000,
            "travelStyle": "fast_paced",
        },
    )
    assert trip_res.status_code == 201
    trip_id = trip_res.json()["data"]["id"]

    gen_res = client.post(f"/api/v1/trips/{trip_id}/generate", headers=_csrf_headers(client))
    assert gen_res.status_code == 200
    pkg = gen_res.json()["data"]
    itin_id = pkg["id"]
    assert pkg["overview"]["suitabilityHighlights"]

    # Manual verified budget override
    patch_res = client.patch(
        f"/api/v1/itineraries/{itin_id}",
        headers=_csrf_headers(client),
        json={
            "budgetOverrides": [
                {
                    "categoryKey": "intlDomesticTransport",
                    "label": "Confirmed Pune-Delhi Flight",
                    "amount": 11500,
                }
            ]
        },
    )
    assert patch_res.status_code == 200

    # Single-day regeneration MUST keep the manually verified budget entry intact!
    day_regen = client.post(
        f"/api/v1/itineraries/{itin_id}/regenerate-day",
        headers=_csrf_headers(client),
        json={"dayNumber": 2, "instructions": "Include Solang meadow viewpoint"},
    )
    assert day_regen.status_code == 200
    day_regen_pkg = day_regen.json()["data"]
    assert any(
        x["label"] == "Confirmed Pune-Delhi Flight"
        and x["epistemicStatus"] == "verified"
        and x["amount"] == 11500
        for x in day_regen_pkg["budget"]["categories"]["airfare"]
    )

    # All remaining section regenerations succeed cleanly
    for sec in ("overview", "connectivity", "backpack", "budget", "localPois", "weatherContext"):
        sec_res = client.post(
            f"/api/v1/itineraries/{itin_id}/sections/{sec}/regenerate",
            headers=_csrf_headers(client),
        )
        assert sec_res.status_code == 200, f"Failed regenerating section {sec}: {sec_res.text}"

    # Verify status filtering by 'generated' works end-to-end
    filtered = client.get("/api/v1/trips", params={"status": "generated"})
    assert filtered.status_code == 200
    assert any(t["id"] == trip_id for t in filtered.json()["data"]["items"])


@pytest.mark.asyncio
async def test_osm_overpass_failure_falls_back_gracefully_with_coverage_notice() -> None:
    """When Overpass API times out or returns 5xx, OSMService must gracefully serve stored DB + notice."""
    base = get_settings()
    osm = OSMService(base)

    class _FakeCursor:
        def limit(self, _n: int) -> "_FakeCursor":
            return self

        async def to_list(self, length: int | None = None) -> list[Any]:
            return []

    class _FakeCollection:
        def find(self, *args: Any, **kwargs: Any) -> _FakeCursor:
            return _FakeCursor()

    class _FakeDB(dict):
        def __getitem__(self, key: str) -> Any:
            return _FakeCollection()

    dest = {
        "_id": "507f1f77bcf86cd799439011",
        "name": "Spiti Valley",
        "geo_coords": {"type": "Point", "coordinates": [78.0349, 32.2461]},
    }
    with patch(
        "app.integrations.osm.request_with_retry",
        side_effect=httpx.ConnectTimeout("Simulated Overpass timeout"),
    ):
        res = await osm.get_destination_pois(dest, _FakeDB(), allow_live_overpass=True)
    assert res["freshnessSource"] == "stored_db"
    assert res["coverageNotice"] is not None
    assert "sparse" in res["coverageNotice"].lower() or "partial" in res["coverageNotice"].lower()


def test_fastapi_docs_and_brand_favicon_routes(audit_client: tuple[TestClient, Any]) -> None:
    """Ensure FastAPI serves IntelliWander brand favicons rather than upstream FastAPI favicon."""
    client, _ = audit_client

    r_svg = client.get("/favicon.svg")
    assert r_svg.status_code == 200
    assert "image/svg+xml" in r_svg.headers.get("content-type", "")

    r_ico = client.get("/favicon.ico")
    assert r_ico.status_code == 200

    r_docs = client.get("/docs")
    assert r_docs.status_code == 200
    assert "/favicon.svg?v=iw2" in r_docs.text
    assert "fastapi.tiangolo.com/img/favicon.png" not in r_docs.text
