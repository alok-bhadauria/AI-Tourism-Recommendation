"""Audit regression tests: mandatory AI auth, cancellation (499), OSM EN normalization, & cost telemetry."""

from collections.abc import Generator
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.core.middleware import TelemetryRecorder
from app.integrations.openrouter import OpenRouterGateway
from app.integrations.osm import OSMService
from app.main import create_app


@pytest.fixture(scope="module")
def audit_integrity_client() -> Generator[tuple[TestClient, Any], None, None]:
    get_settings.cache_clear()
    base = get_settings()
    test_settings = Settings(
        APP_ENV="test",
        MONGODB_URI=base.get_mongodb_uri(),
        MONGODB_DATABASE="intelliwander_audit_integrity_test",
        JWT_SECRET_KEY=base.JWT_SECRET_KEY,
        CSRF_SECRET_KEY=base.CSRF_SECRET_KEY,
        GUEST_QUOTA_SECRET=base.GUEST_QUOTA_SECRET,
        ENABLE_AI=False,
        GUEST_DAILY_COMPARE_LIMIT=5,
        AUTH_RATE_LIMIT_PER_MINUTE=50,
    )
    app = create_app(test_settings)
    with TestClient(app) as client:
        yield client, app
        if app.state.db_manager.client is not None:
            client.portal.call(
                app.state.db_manager.client.drop_database, "intelliwander_audit_integrity_test"
            )


def _csrf_headers(client: TestClient) -> dict[str, str]:
    token = client.cookies.get("iw_csrf_token")
    if not token:
        client.get("/api/v1/auth/csrf")
        token = client.cookies.get("iw_csrf_token", "")
    return {"X-CSRF-Token": token}


def test_all_ai_endpoints_block_unauthenticated_guests_and_track_telemetry(
    audit_integrity_client: tuple[TestClient, Any],
) -> None:
    client, app = audit_integrity_client
    client.cookies.clear()

    before_blocked = app.state.telemetry.snapshot()["aiOperations"]["outcomes"]["guest_blocked"]

    ai_routes = [
        ("/api/v1/recommendations", {"queryText": "Pokhara trek", "currencyCode": "USD"}),
        ("/api/v1/discover/plan", {"queryText": "Pokhara trek", "currencyCode": "USD"}),
        ("/api/v1/preferences/parse", {"queryText": "7 day budget trek"}),
        ("/api/v1/trips/000000000000000000000000/generate", {}),
        ("/api/v1/itineraries/000000000000000000000000/sections/budget/regenerate", {}),
        ("/api/v1/itineraries/000000000000000000000000/regenerate-day", {"dayNumber": 1}),
    ]
    for path, payload in ai_routes:
        res = client.post(path, json=payload)
        assert res.status_code == 401, f"Expected 401 on guest POST {path}, got {res.status_code}"
        assert res.json()["error"]["code"] == "AUTH_SESSION_EXPIRED"

    after_blocked = app.state.telemetry.snapshot()["aiOperations"]["outcomes"]["guest_blocked"]
    assert after_blocked >= before_blocked + len(ai_routes)


def test_request_disconnect_cancels_ai_cleanly_without_partial_db_writes(
    audit_integrity_client: tuple[TestClient, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, app = audit_integrity_client
    client.cookies.clear()

    reg = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Cancel",
            "lastName": "Tester",
            "email": "cancel.tester@example.com",
            "password": "StrongPassword!99",
        },
    )
    assert reg.status_code == 201
    headers = _csrf_headers(client)

    # Create a trip shell so we can verify /trips/{tripId}/generate cancellation saves 0 itinerary packages
    trip_res = client.post(
        "/api/v1/trips",
        headers=headers,
        json={
            "destId": "annapurna-circuit-nepal",
            "durationDays": 5,
            "currencyCode": "USD",
            "travelStyle": "balanced",
        },
    )
    assert trip_res.status_code == 201
    trip_id = trip_res.json()["data"]["id"]

    async def _always_disconnected(_self: Any) -> bool:
        return True

    before_cancelled = app.state.telemetry.snapshot()["aiOperations"]["outcomes"]["cancelled"]

    with patch("starlette.requests.Request.is_disconnected", new=_always_disconnected):
        res_disc = client.post(
            "/api/v1/discover/plan",
            headers=headers,
            json={"queryText": "5 day Pokhara lakeside trip", "currencyCode": "USD"},
        )
        res_gen = client.post(
            f"/api/v1/trips/{trip_id}/generate",
            headers=headers,
            json={},
        )

    assert res_disc.status_code == 499
    assert res_disc.json()["error"]["code"] == "AI_REQUEST_CANCELLED"
    assert res_gen.status_code == 499
    assert res_gen.json()["error"]["code"] == "AI_REQUEST_CANCELLED"

    # Zero partial saved_itineraries or recommendations persisted
    pkg_count = client.portal.call(
        app.state.db_manager.database["saved_itineraries"].count_documents,
        {"trip_id": trip_id},
    )
    assert pkg_count == 0
    after_cancelled = app.state.telemetry.snapshot()["aiOperations"]["outcomes"]["cancelled"]
    assert after_cancelled >= before_cancelled + 2


@pytest.mark.asyncio
async def test_osm_service_enforces_english_locale_and_strips_devanagari() -> None:
    base = get_settings()
    osm = OSMService(base)
    captured_params: dict[str, Any] = {}
    captured_headers: dict[str, Any] = {}

    async def _mock_nominatim(*, method: str, url: str, params: dict | None = None, headers: dict | None = None, **kwargs: Any):
        captured_params.update(params or {})
        captured_headers.update(headers or {})
        return httpx.Response(
            200,
            json=[
                {
                    "display_name": "नेपाल",
                    "name": "नेपाल",
                    "namedetails": {"name": "नेपाल", "name:en": "Nepal"},
                    "address": {"country": "Nepal", "country_code": "np"},
                    "lon": "85.324",
                    "lat": "27.7172",
                }
            ],
            request=httpx.Request(method, url),
        )

    with patch("app.integrations.osm.request_with_retry", side_effect=_mock_nominatim):
        geo = await osm.geocode_place("Nepal")

    assert captured_params.get("accept-language") == "en"
    assert captured_params.get("namedetails") == 1
    assert captured_headers.get("Accept-Language") == "en"
    assert geo is not None
    assert geo["canonicalEnglishName"] == "Nepal"
    assert geo["countryEnglishName"] == "Nepal"

    async def _mock_overpass(*, method: str, url: str, **kwargs: Any):
        return httpx.Response(
            200,
            json={
                "elements": [
                    {
                        "type": "node",
                        "id": 9001,
                        "lat": 27.7172,
                        "lon": 85.324,
                        "tags": {
                            "name": "काठमाडौँ",
                            "name:en": "Kathmandu Heritage Square",
                            "tourism": "attraction",
                        },
                    }
                ]
            },
            request=httpx.Request(method, url),
        )

    with patch("app.integrations.osm.request_with_retry", side_effect=_mock_overpass):
        pois = await osm._fetch_overpass_pois(
            lon=85.324,
            lat=27.7172,
            radius_m=8000,
            poi_types=["attraction"],
        )

    assert len(pois) == 1
    assert pois[0]["name"] == "Kathmandu Heritage Square"


@pytest.mark.asyncio
async def test_openrouter_usage_cost_telemetry_and_admin_endpoints(
    audit_integrity_client: tuple[TestClient, Any],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from pydantic import BaseModel

    class _MiniOut(BaseModel):
        place: str

    settings = Settings(
        _env_file=None,
        APP_ENV="test",
        MONGODB_SRV_HOST="test.example.mongodb.net",
        MONGODB_USER="u",
        MONGODB_PASSWORD="p",
        JWT_SECRET_KEY="a" * 40,
        CSRF_SECRET_KEY="b" * 40,
        GUEST_QUOTA_SECRET="c" * 40,
        ENABLE_AI=True,
        OPENROUTER_API_KEY="sk-or-test-key-1234567890",
        OPENROUTER_MAX_RETRIES=0,
    )
    telemetry = TelemetryRecorder()

    class _MockAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> "_MockAsyncClient":
            return self

        async def __aexit__(self, *args: Any) -> None:
            return None

        async def request(self, *, method: str, url: str, **kwargs: Any) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": '{"place": "Pokhara"}'}}],
                    "usage": {
                        "prompt_tokens": 120,
                        "completion_tokens": 45,
                        "total_tokens": 165,
                        "cost": 0.00025,
                    },
                },
                request=httpx.Request(method, url),
            )

    monkeypatch.setattr("app.integrations.http_client.httpx.AsyncClient", _MockAsyncClient)
    gw = OpenRouterGateway(settings, telemetry=telemetry)
    parsed = await gw.generate_structured(
        system_prompt="Return place",
        user_prompt="Nepal lakeside",
        response_model=_MiniOut,
    )
    assert parsed is not None and parsed.place == "Pokhara"

    snap = telemetry.snapshot()["aiOperations"]
    assert snap["tokens"]["prompt"] == 120
    assert snap["tokens"]["completion"] == 45
    assert snap["tokens"]["total"] == 165
    assert snap["reportedCostUsd"] == pytest.approx(0.00025, rel=1e-4)
    assert snap["estimatedCostUsd"] == pytest.approx(0.00025, rel=1e-4)

    # Also verify /admin/telemetry & /admin/health-services expose aiOperations cleanly
    client, app = audit_integrity_client
    client.cookies.clear()
    reg_admin = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Ops",
            "lastName": "Admin",
            "email": "ops.telemetry@example.com",
            "password": "StrongPassword!99",
        },
    )
    assert reg_admin.status_code == 201
    client.portal.call(
        app.state.db_manager.database["users"].update_one,
        {"email": "ops.telemetry@example.com"},
        {"$set": {"role": "admin"}},
    )

    t_res = client.get("/api/v1/admin/telemetry")
    assert t_res.status_code == 200
    assert "aiOperations" in t_res.json()["data"]
    assert "outcomes" in t_res.json()["data"]["aiOperations"]

    h_res = client.get("/api/v1/admin/health-services")
    assert h_res.status_code == 200
    assert "aiOperations" in h_res.json()["data"]


def test_admin_bootstrap_argon2id_idempotency_and_password_rotation(
    audit_integrity_client: tuple[TestClient, Any],
) -> None:
    from app.admin.bootstrap import generate_strong_password
    from app.auth.schemas import validate_password_strength
    from app.auth.security import hash_password, verify_password
    from app.database.models import UserDocument

    client, app = audit_integrity_client
    db = app.state.db_manager.database

    # Remove any prior test admins so we verify single-admin bootstrap behavior cleanly
    client.portal.call(db["users"].delete_many, {"role": "admin"})
    pw1 = generate_strong_password(20)
    validate_password_strength(pw1)
    pw_hash = client.portal.call(hash_password, pw1)
    assert pw_hash.startswith("$argon2id$")
    assert client.portal.call(verify_password, pw1, pw_hash)

    admin_doc = UserDocument(
        email="bootstrap.admin@intelliwander.app",
        first_name="Platform",
        last_name="Administrator",
        password_hash=pw_hash,
        role="admin",
        preferred_currency="USD",
        preferred_lang="en",
        must_change_password=True,
        is_active=True,
    ).model_dump(by_alias=True, exclude_none=True)
    client.portal.call(db["users"].insert_one, admin_doc)

    # Admin count strictly 1 & login succeeds with mustChangePassword=True
    assert client.portal.call(db["users"].count_documents, {"role": "admin"}) == 1

    client.cookies.clear()
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "bootstrap.admin@intelliwander.app", "password": pw1},
    )
    assert login_res.status_code == 200
    assert login_res.json()["data"]["user"]["role"] == "admin"
    assert login_res.json()["data"]["user"]["mustChangePassword"] is True

    # Rotate password via standard /users/me/password endpoint -> clears mustChangePassword
    pw2 = generate_strong_password(20)
    headers = _csrf_headers(client)
    rot_res = client.post(
        "/api/v1/users/me/password",
        headers=headers,
        json={"currentPassword": pw1, "newPassword": pw2},
    )
    assert rot_res.status_code == 200

    me_after = client.get("/api/v1/auth/me")
    assert me_after.status_code == 200
    assert me_after.json()["data"]["user"]["mustChangePassword"] is False

    # All 5 admin routes accessible for authenticated admin
    for path in (
        "/api/v1/admin/overview",
        "/api/v1/admin/health-services",
        "/api/v1/admin/telemetry",
        "/api/v1/admin/users",
    ):
        r = client.get(path)
        assert r.status_code == 200, f"Admin route {path} failed with {r.status_code}"

    ov_7 = client.get("/api/v1/admin/overview?days=7")
    assert ov_7.status_code == 200
    ov_data = ov_7.json()["data"]
    assert ov_data["days"] == 7
    assert len(ov_data["analytics"]["userGrowth"]) == 7
    assert len(ov_data["analytics"]["aiActivitySeries"]) == 7
    assert ov_data["analytics"]["userBreakdown"]["byRole"].get("admin", 0) >= 1
    assert isinstance(ov_data["analytics"]["topDestinations"], list)
    assert isinstance(ov_data["analytics"]["recentActivity"], list)

    filtered_users = client.get("/api/v1/admin/users?q=bootstrap&role=admin&is_active=true")
    assert filtered_users.status_code == 200
    assert filtered_users.json()["data"]["total"] >= 1
    assert all(u["role"] == "admin" for u in filtered_users.json()["data"]["items"])


def test_budget_intelligence_tiers_ceilings_personas_and_alternatives() -> None:
    from app.itineraries.builders import build_budget_section
    from app.preferences.service import deterministic_parse_preferences

    # 1. Student NLP extraction respects INR + per-person cap + budget tier + overland modes
    prefs, _ = deterministic_parse_preferences(
        "5 day student budget trip in Rishikesh under ₹10,000 per person for 2 people"
    )
    assert prefs.currency_code == "INR"
    assert prefs.budget_tier == "budget"
    assert prefs.max_budget == 20000.0
    assert "air" not in prefs.transport_modes

    dest = {
        "name": "Rishikesh",
        "country": "India",
        "region_type": "region",
        "geo_coords": {"type": "Point", "coordinates": [78.2676, 30.0869]},
        "baseline_daily_costs": {"currency_code": "INR", "budget": 1400.0, "moderate": 3200.0, "luxury": 8500.0},
        "permit_requirements": [],
    }
    sample_days = [
        {"dayNumber": i, "activities": [{"title": "Ganga Aarti Walk", "estimatedCost": 250.0}]}
        for i in range(1, 6)
    ]

    # 2. Student solo backpacker stays realistic under INR 10,000 for 5 days (NOT ₹50,000!)
    student_budget = build_budget_section(
        destination=dest,
        trip={
            "duration_days": 5,
            "currency_code": "INR",
            "group_size": 1,
            "traveler_type": "solo_backpacker",
            "budget_tier": "budget",
            "budget_limit": 10000.0,
            "preferred_transport_modes": ["train", "road", "walking"],
        },
        day_plans=sample_days,
        budget_tier="budget",
    )
    assert student_budget["within_limit"] is True
    assert student_budget["grand_total"] <= 10000.0
    assert student_budget["categories"]["airfare"][0]["amount"] == 0.0
    assert "hostel" in student_budget["categories"]["accommodation"][0]["label"].lower()

    # 3. Tier differentiation: budget < moderate < comfort < luxury
    tiers = {}
    for tier_name in ("budget", "moderate", "comfort", "luxury"):
        tiers[tier_name] = build_budget_section(
            destination=dest,
            trip={
                "duration_days": 5,
                "currency_code": "INR",
                "group_size": 2,
                "traveler_type": "couple",
                "budget_tier": tier_name,
                "origin_location": "Delhi, India",
                "preferred_transport_modes": ["air", "train", "road", "walking"],
            },
            day_plans=sample_days,
            budget_tier=tier_name,
        )["grand_total"]
    assert tiers["budget"] < tiers["moderate"] < tiers["comfort"] < tiers["luxury"]

    # 4. Infeasible tiny cap returns clear shortfall + practical alternatives cleanly
    infeasible = build_budget_section(
        destination=dest,
        trip={
            "duration_days": 5,
            "currency_code": "INR",
            "group_size": 1,
            "traveler_type": "budget",
            "budget_tier": "budget",
            "budget_limit": 500.0,
            "preferred_transport_modes": ["train", "road"],
        },
        day_plans=sample_days,
        budget_tier="budget",
    )
    assert infeasible["within_limit"] is False
    assert infeasible["feasibility_status"] == "over_budget"
    assert infeasible["shortfall_amount"] > 0
    assert len(infeasible["alternatives"]) >= 3


def test_multimodal_route_segments_and_honest_unmapped_stops() -> None:
    from app.itineraries.builders import build_route_segments

    dest = {
        "name": "Jaipur",
        "country": "India",
        "region_type": "city",
        "geo_coords": {"type": "Point", "coordinates": [75.7873, 26.9124]},
        "connectivity_profile": {
            "intl_airports": ["Jaipur International Airport (JAI)"],
            "rail_stations": ["Jaipur Junction (JP)"],
            "road_gateways": ["NH48"],
        },
        "route_waypoints": [
            {"name": "Amer Fort", "coords": [75.8513, 26.9855]},
        ],
    }
    segs, unmapped = build_route_segments(
        destination=dest,
        trip={
            "origin_location": "Mumbai",
            "waypoints": ["Ajmer", "UnknownFantasyStop999"],
            "preferred_transport_modes": ["air", "train", "road", "walking"],
            "traveler_type": "family",
        },
        origin_coords=(72.8777, 19.0760),
        waypoint_coords={"ajmer": (74.6399, 26.4499)},
    )
    air_seg = next(s for s in segs if s["mode"] == "air")
    assert len(air_seg["coordinates"]) > 2  # Curved air arc, not straight road line!
    assert any(s.get("isAlternative") for s in segs)  # Alternate overland option offered cleanly
    assert "UnknownFantasyStop999" in unmapped  # Never invents fake coords for unmapped stops


def test_location_extraction_agency_filtering_and_non_repeating_itineraries() -> None:
    from app.integrations.osm import _select_best_nominatim_place, is_travel_agency_or_commercial_spam
    from app.itineraries.builders import _build_deterministic_day_plans, _LLMItinerarySection
    from app.preferences.schemas import PreferenceSchema
    from app.preferences.service import deterministic_parse_preferences

    # 1. Preference extraction handles lowercase & strips "travel"/"trip" noise
    for query, expected_place in (
        ("Assam travel", "Assam"),
        ("Lucknow travel", "Lucknow"),
        ("plan a 5 day trip to rishikesh", "Rishikesh"),
        ("explore jaipur for 4 days", "Jaipur"),
    ):
        prefs, _ = deterministic_parse_preferences(query)
        assert prefs.target_destination == expected_place

    # 2. PreferenceSchema tolerates null optional fields from LLM JSON responses
    parsed = PreferenceSchema.model_validate(
        {
            "targetDestination": "Assam",
            "interests": [],
            "exclusions": [],
            "budgetTier": None,
            "maxBudget": None,
            "currencyCode": None,
            "defaultDurationDays": None,
            "preferredSeasons": [],
            "travelStyle": None,
            "travelerType": None,
            "groupSize": None,
            "transportModes": [],
            "accessibilityNeeds": [],
            "homeOrigin": None,
        }
    )
    assert parsed.target_destination == "Assam"
    assert parsed.budget_tier == "moderate"
    assert parsed.currency_code == "USD"
    assert parsed.default_duration_days == 5

    # 3. Nominatim selection rejects travel agencies/cab companies and picks real places
    assert is_travel_agency_or_commercial_spam("Zulnoor Travel's") is True
    assert is_travel_agency_or_commercial_spam(
        "Madhurima Travels - Best taxi service in Lucknow | Cab hire in Lucknow | Travel Agency Lucknow"
    ) is True
    chosen = _select_best_nominatim_place(
        [
            {
                "category": "office",
                "type": "travel_agent",
                "name": "Madhurima Travels - Travel Agency Lucknow",
                "display_name": "Madhurima Travels, Lucknow",
                "importance": 0.9,
            },
            {
                "category": "boundary",
                "type": "administrative",
                "addresstype": "city",
                "name": "Lucknow",
                "display_name": "Lucknow, Uttar Pradesh, India",
                "importance": 0.72,
            },
        ]
    )
    assert chosen is not None
    assert chosen["name"] == "Lucknow"

    # 4. Deterministic day plans NEVER repeat activity titles across days even with 0 POIs
    days = _build_deterministic_day_plans(
        destination={
            "name": "Jaipur",
            "country": "India",
            "region_type": "city",
            "geo_coords": {"type": "Point", "coordinates": [75.7873, 26.9124]},
        },
        pois=[],
        duration_days=5,
        currency_code="INR",
        exclusions=[],
        traveler_type="couple",
        budget_tier="moderate",
    )
    assert len(days) == 5
    all_titles = [act["title"] for d in days for act in d["activities"]]
    assert len(all_titles) == 15
    assert len(set(all_titles)) == 15
    assert len({d["title"] for d in days}) == 5

    # 5. _LLMItinerarySection coerces morning/afternoon/evening schema slips cleanly
    coerced = _LLMItinerarySection.model_validate(
        {
            "dayPlans": [
                {
                    "day": 1,
                    "morning": {"activity": "Amber Fort ascent", "distance": "11 km", "planB": "Albert Hall Museum"},
                    "afternoon": {"activity": "City Palace courtyard", "distance": "3 km"},
                    "evening": {"activity": "Johari Bazaar walk", "distance": "1.5 km"},
                }
            ]
        }
    )
    assert len(coerced.dayPlans) == 1
    assert coerced.dayPlans[0].dayNumber == 1
    assert len(coerced.dayPlans[0].activities) == 3

    # 6. Domestic Mumbai -> Jaipur budget trip avoids fake $520 international airfare and builds full essentials
    from app.itineraries.builders import _deterministic_essentials, build_budget_section

    jaipur_dest = {
        "name": "Jaipur",
        "country": "India",
        "region_type": "city",
        "geo_coords": {"type": "Point", "coordinates": [75.7873, 26.9124]},
        "baseline_daily_costs": {"currency_code": "INR", "budget": 1800.0, "moderate": 4200.0, "luxury": 11500.0},
        "permit_requirements": [],
    }
    budget_jaipur = build_budget_section(
        destination=jaipur_dest,
        trip={
            "duration_days": 5,
            "currency_code": "INR",
            "group_size": 1,
            "origin_location": "Mumbai",
            "traveler_type": "solo_backpacker",
            "budget_tier": "budget",
            "preferred_transport_modes": ["air", "train", "road", "walking"],
        },
        day_plans=days,
        budget_tier="budget",
        origin_coords=(72.8777, 19.0760),
    )
    assert budget_jaipur["categories"]["airfare"][0]["amount"] == 0.0
    assert budget_jaipur["grand_total"] < 20000.0

    essentials = _deterministic_essentials(
        destination=jaipur_dest,
        trip={"origin_location": "Mumbai", "currency_code": "INR"},
        weather={"conditionsSummary": "Warm desert winter"},
    )
    assert essentials["visaAndEntry"]
    assert essentials["moneyAndPayments"]
    assert essentials["connectivityAndPower"]
    assert essentials["emergencyNumbers"]
