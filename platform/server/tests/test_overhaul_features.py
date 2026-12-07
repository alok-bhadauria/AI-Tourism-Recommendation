"""Tests covering Priority 1–3 upgrades: Live FX, AI Discovery, out-of-catalog research, archetypes, 9-cat backpack, 10-cat budget, markers & templates."""

from collections.abc import Generator
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.core.currency import ensure_live_fx_rates
from app.main import create_app


@pytest.fixture(scope="module")
def overhaul_client() -> Generator[tuple[TestClient, Any], None, None]:
    get_settings.cache_clear()
    base = get_settings()
    test_settings = Settings(
        APP_ENV="test",
        MONGODB_URI=base.get_mongodb_uri(),
        MONGODB_DATABASE="intelliwander_overhaul_test",
        JWT_SECRET_KEY=base.JWT_SECRET_KEY,
        CSRF_SECRET_KEY=base.CSRF_SECRET_KEY,
        GUEST_QUOTA_SECRET=base.GUEST_QUOTA_SECRET,
        ENABLE_AI=False,
        GUEST_DAILY_RECOMMENDATION_LIMIT=10,
        GUEST_DAILY_COMPARE_LIMIT=5,
        AUTH_RATE_LIMIT_PER_MINUTE=50,
    )
    app = create_app(test_settings)
    with TestClient(app) as client:
        yield client, app
        if app.state.db_manager.client is not None:
            client.portal.call(app.state.db_manager.client.drop_database, "intelliwander_overhaul_test")


def _csrf_headers(client: TestClient) -> dict[str, str]:
    token = client.cookies.get("iw_csrf_token")
    if not token:
        client.get("/api/v1/auth/csrf")
        token = client.cookies.get("iw_csrf_token", "")
    return {"X-CSRF-Token": token}


@pytest.mark.asyncio
async def test_live_fx_rates_frankfurter_and_fallback() -> None:
    mock_resp = MagicMock()
    mock_resp.json.return_value = {
        "amount": 1.0,
        "base": "USD",
        "date": "2026-12-04",
        "rates": {"INR": 92.5, "EUR": 0.93, "GBP": 0.78},
    }
    with patch("app.core.currency.request_with_retry", new=AsyncMock(return_value=mock_resp)):
        snap = await ensure_live_fx_rates(force=True)
    assert snap["source"] == "external_api"
    assert snap["fxAsOf"] == "2026-12-04"
    assert snap["rates"]["INR"] == 92.5
    # Verify NPR automatically tracks 1.6 * INR peg
    assert snap["rates"]["NPR"] == round(92.5 * 1.6, 4)

    # Graceful offline fallback when API fails and forced cache cleared
    with patch("app.core.currency.request_with_retry", side_effect=httpx.ConnectTimeout("timeout")):
        snap_fb = await ensure_live_fx_rates(force=False)
    assert "USD" in snap_fb["rates"]
    assert snap_fb["rates"]["INR"] > 0


def test_fx_rates_endpoint_returns_valid_envelope(overhaul_client: tuple[TestClient, Any]) -> None:
    client, _ = overhaul_client
    res = client.get("/api/v1/context/fx-rates")
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["base"] == "USD"
    assert "INR" in data["rates"]
    assert "fxAsOf" in data


def test_out_of_catalog_ai_discovery_followups_and_preview(
    overhaul_client: tuple[TestClient, Any],
) -> None:
    client, app = overhaul_client
    client.cookies.clear()

    # Authenticate first: paid AI discovery requires an authenticated session
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Riya",
            "lastName": "Discover",
            "email": "riya.discover@example.com",
            "password": "StrongPassword!99",
        },
    )
    assert reg.status_code == 201
    headers = _csrf_headers(client)

    nominatim_mock = {
        "displayName": "New Delhi, Delhi, India",
        "canonicalEnglishName": "New Delhi",
        "countryEnglishName": "India",
        "lon": 77.2090,
        "lat": 28.6139,
    }
    overpass_mock = [
        {"osm_id": "node/1001", "name": "Humayun's Tomb", "poi_type": "attraction", "geo_coords": {"type": "Point", "coordinates": [77.2507, 28.5933]}, "indoor_flag": False},
        {"osm_id": "node/1002", "name": "Red Fort Complex", "poi_type": "attraction", "geo_coords": {"type": "Point", "coordinates": [77.2410, 28.6562]}, "indoor_flag": False},
        {"osm_id": "node/1003", "name": "Karim's Old Delhi", "poi_type": "cuisine_restaurant", "geo_coords": {"type": "Point", "coordinates": [77.2336, 28.6502]}, "indoor_flag": True},
        {"osm_id": "node/1004", "name": "AIIMS New Delhi", "poi_type": "medical_pharmacy", "geo_coords": {"type": "Point", "coordinates": [77.2100, 28.5672]}, "indoor_flag": True},
    ]

    with (
        patch.object(app.state.osm_service, "geocode_place", new=AsyncMock(return_value=nominatim_mock)),
        patch.object(app.state.osm_service, "_fetch_overpass_pois", new=AsyncMock(return_value=overpass_mock)),
    ):
        res = client.post(
            "/api/v1/discover/plan",
            headers=headers,
            json={"queryText": "5 day Delhi plan in January", "currencyCode": "INR"},
        )

    assert res.status_code == 200
    body = res.json()["data"]
    assert body["extractedDestination"] == "Delhi"
    assert body["researchedDestination"] is not None
    assert body["researchedDestination"]["dataSource"] == "researched_api"
    assert "homeOrigin" in body["missingFields"]
    assert "maxBudget" in body["missingFields"]
    assert len(body["followUpQuestions"]) >= 2
    assert body["quickPreview"] is not None
    assert len(body["quickPreview"]["dayPlans"]) == 5
    # Without homeOrigin or waypoints on a single-point destination, no fabricated route lines are invented
    assert isinstance(body["quickPreview"]["routeSegments"], list)
    assert body["quickPreview"]["budgetSummary"]["currencyCode"] == "INR"

    # Confirm curated catalog 'destinations' stayed unpolluted while 'researched_destinations' holds it
    curated_delhi = client.portal.call(
        app.state.db_manager.database["destinations"].find_one,
        {"name": {"$regex": "^New Delhi", "$options": "i"}},
    )
    assert curated_delhi is None
    researched_doc = client.portal.call(
        app.state.db_manager.database["researched_destinations"].find_one,
        {"slug": body["researchedDestination"]["slug"]},
    )
    assert researched_doc is not None

    mumbai_geo = {
        "displayName": "Mumbai, India",
        "canonicalEnglishName": "Mumbai",
        "countryEnglishName": "India",
        "lon": 72.8777,
        "lat": 19.0760,
    }

    async def _geo_side_effect(q: str) -> dict[str, Any]:
        return mumbai_geo if "mumbai" in q.lower() else nominatim_mock

    # Refining with missing info resolves follow-up questions, draws Mumbai -> Delhi corridor & scales group budget
    with (
        patch.object(app.state.osm_service, "geocode_place", new=AsyncMock(side_effect=_geo_side_effect)),
        patch.object(app.state.osm_service, "_fetch_overpass_pois", new=AsyncMock(return_value=overpass_mock)),
    ):
        refined = client.post(
            "/api/v1/discover/plan",
            headers=headers,
            json={
                "queryText": "5 day Delhi plan in January",
                "homeOrigin": "Mumbai",
                "maxBudget": 40000,
                "travelerType": "family",
                "groupSize": 4,
                "currencyCode": "INR",
            },
        )
    assert refined.status_code == 200
    ref_body = refined.json()["data"]
    assert "homeOrigin" not in ref_body["missingFields"]
    assert ref_body["quickPreview"]["budgetSummary"]["groupSize"] == 4
    assert len(ref_body["quickPreview"]["routeSegments"]) >= 1
    assert len(ref_body["quickPreview"]["routeSegments"][0]["coordinates"]) >= 2


def test_parse_archetypes_custom_backpack_templates_markers_and_group_budget(
    overhaul_client: tuple[TestClient, Any],
) -> None:
    client, _ = overhaul_client
    client.cookies.clear()

    # 1. Register user first (required for AI preference parsing & multi-modal family trip)
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Dev",
            "lastName": "Kapoor",
            "email": "dev.overhaul@example.com",
            "password": "StrongPassword!99",
        },
    )
    assert reg.status_code == 201
    headers = _csrf_headers(client)

    # 2. Preference parsing extracts traveler archetype & group size
    parse_res = client.post(
        "/api/v1/preferences/parse",
        headers=headers,
        json={"queryText": "7 day Jaipur trip in November for a family of 4 by train"},
    )
    assert parse_res.status_code == 200
    pdata = parse_res.json()["data"]
    assert pdata["preferences"]["travelerType"] == "family"
    assert pdata["preferences"]["groupSize"] == 4
    assert "train" in pdata["preferences"]["transportModes"]

    dests = client.get("/api/v1/destinations", params={"limit": 5}).json()["data"]["items"]
    dest_slug = dests[0]["slug"]

    trip_res = client.post(
        "/api/v1/trips",
        headers=headers,
        json={
            "destId": dest_slug,
            "originLocation": "Delhi",
            "waypoints": ["Agra"],
            "durationDays": 4,
            "currencyCode": "INR",
            "travelStyle": "relaxed",
            "travelerType": "senior",
            "groupSize": 3,
            "preferredTransportModes": ["train", "road", "walking"],
        },
    )
    assert trip_res.status_code == 201
    trip_id = trip_res.json()["data"]["id"]

    pkg = client.post(f"/api/v1/trips/{trip_id}/generate", headers=headers).json()["data"]
    itin_id = pkg["id"]

    # Verify 9-category backpack & 10-category budget with group scaling & route segments
    assert len(pkg["backpack"]) == 9
    assert "firstAidMedication" in pkg["backpack"]
    assert len(pkg["budget"]["categories"]) == 10
    assert pkg["budget"]["groupSize"] == 3
    assert abs(pkg["budget"]["perPersonTotal"] * 3 - pkg["budget"]["grandTotal"]) < 5.0
    assert len(pkg["routeSegments"]) >= 1

    # 3. Custom Backpack item Add -> Edit -> Delete
    bp_add = client.patch(
        f"/api/v1/itineraries/{itin_id}",
        headers=headers,
        json={
            "backpackUpdates": [
                {
                    "action": "add",
                    "bucket": "firstAidMedication",
                    "item": "Knee Compression Sleeve",
                    "categoryNote": "For senior walking comfort",
                }
            ]
        },
    )
    assert bp_add.status_code == 200
    added_items = bp_add.json()["data"]["backpack"]["firstAidMedication"]
    custom_item = next(x for x in added_items if x["item"] == "Knee Compression Sleeve")

    bp_edit = client.patch(
        f"/api/v1/itineraries/{itin_id}",
        headers=headers,
        json={
            "backpackUpdates": [
                {
                    "action": "edit",
                    "bucket": "firstAidMedication",
                    "id": custom_item["id"],
                    "item": "Thermal Knee Brace",
                    "checked": True,
                }
            ]
        },
    )
    assert bp_edit.status_code == 200
    assert any(
        x["item"] == "Thermal Knee Brace" and x["checked"] is True
        for x in bp_edit.json()["data"]["backpack"]["firstAidMedication"]
    )

    bp_del = client.patch(
        f"/api/v1/itineraries/{itin_id}",
        headers=headers,
        json={
            "backpackUpdates": [
                {"action": "delete", "bucket": "firstAidMedication", "id": custom_item["id"]}
            ]
        },
    )
    assert bp_del.status_code == 200
    assert not any(
        x["id"] == custom_item["id"] for x in bp_del.json()["data"]["backpack"]["firstAidMedication"]
    )

    # 4. Reusable Packing Templates CRUD
    tpl_create = client.post(
        "/api/v1/packing-templates",
        headers=headers,
        json={
            "name": "Senior Heritage Kit",
            "travelerType": "senior",
            "description": "Easy-walking template",
            "categories": bp_del.json()["data"]["backpack"],
        },
    )
    assert tpl_create.status_code == 201
    tpl_id = tpl_create.json()["data"]["id"]

    tpl_list = client.get("/api/v1/packing-templates")
    assert tpl_list.status_code == 200
    assert any(t["id"] == tpl_id for t in tpl_list.json()["data"])

    tpl_del = client.delete(f"/api/v1/packing-templates/{tpl_id}", headers=headers)
    assert tpl_del.status_code == 200

    # 5. Custom Map Marker CRUD + Invalid Coordinate Rejection
    bad_marker = client.post(
        f"/api/v1/itineraries/{itin_id}/markers",
        headers=headers,
        json={"name": "Bad Point", "coords": [250.0, 95.0]},
    )
    assert bad_marker.status_code == 422

    m_add = client.post(
        f"/api/v1/itineraries/{itin_id}/markers",
        headers=headers,
        json={"name": "Tea Stop", "note": "Sunset terrace", "coords": [77.21, 28.61]},
    )
    assert m_add.status_code == 201
    marker_id = m_add.json()["data"]["customMarkers"][-1]["id"]

    m_patch = client.patch(
        f"/api/v1/itineraries/{itin_id}/markers/{marker_id}",
        headers=headers,
        json={"name": "Chai Corner", "note": "Morning view"},
    )
    assert m_patch.status_code == 200
    assert any(m["name"] == "Chai Corner" for m in m_patch.json()["data"]["customMarkers"])

    m_del = client.delete(f"/api/v1/itineraries/{itin_id}/markers/{marker_id}", headers=headers)
    assert m_del.status_code == 200
    assert not any(m["id"] == marker_id for m in m_del.json()["data"]["customMarkers"])

    # 6. Dynamic Group Size scaling + verified budget override
    gs_patch = client.patch(
        f"/api/v1/itineraries/{itin_id}",
        headers=headers,
        json={
            "groupSize": 5,
            "budgetOverrides": [
                {"categoryKey": "trainTickets", "label": "Shatabdi Tickets", "amount": 7500}
            ],
        },
    )
    assert gs_patch.status_code == 200
    gs_budget = gs_patch.json()["data"]["budget"]
    assert gs_budget["groupSize"] == 5
    assert any(
        x["label"] == "Shatabdi Tickets" and x["epistemicStatus"] == "verified"
        for x in gs_budget["categories"]["trainTickets"]
    )
