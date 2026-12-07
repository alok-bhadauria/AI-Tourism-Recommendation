"""Unit tests for SSRF protection, FX conversion, ML scoring, NL parsing, and Validation Agent."""

import pytest

from app.core.currency import convert_amount, get_fx_snapshot
from app.integrations.http_client import assert_allowed_external_url
from app.integrations.openrouter import OpenRouterGateway
from app.itineraries.builders import build_budget_section, build_day_plans_section
from app.itineraries.validator import apply_deterministic_fallback_repairs, validate_trip_package
from app.ml.reranker import NoOpReranker
from app.ml.scorer import HybridRecommendationEngine, ScoringWeights
from app.preferences.service import deterministic_parse_preferences


def test_currency_conversion_multi_currency() -> None:
    snap = get_fx_snapshot()
    rates = snap["rates"]
    usd_to_npr = convert_amount(100.0, "USD", "NPR")
    assert usd_to_npr.amount == round(100.0 * rates["NPR"], 2)
    assert usd_to_npr.from_currency == "USD"
    assert usd_to_npr.to_currency == "NPR"
    same = convert_amount(42.5, "INR", "INR")
    assert same.amount == 42.5
    assert same.fx_rate == 1.0


def test_ssrf_allowlist_blocks_metadata_and_http() -> None:
    assert_allowed_external_url("https://overpass-api.de/api/interpreter")
    assert_allowed_external_url("https://openrouter.ai/api/v1/chat/completions")
    with pytest.raises(ValueError):
        assert_allowed_external_url("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(ValueError):
        assert_allowed_external_url("http://openrouter.ai/api/v1")


def test_deterministic_nl_preference_parser_annapurna() -> None:
    query = "Backpacker from California planning a 14-day Himalayan trekking trip in October under $1800 avoiding nightlife"
    prefs, origin = deterministic_parse_preferences(query)
    assert prefs.default_duration_days == 14
    assert prefs.currency_code == "USD"
    assert prefs.max_budget == 1800.0
    assert prefs.budget_tier == "budget"
    assert "trekking" in prefs.interests
    assert "october" in prefs.preferred_seasons
    assert "nightlife" in prefs.exclusions
    assert origin == "California"


def test_hybrid_ml_scoring_is_deterministic_and_enforces_exclusions() -> None:
    destinations = [
        {
            "_id": "1",
            "slug": "annapurna-circuit-nepal",
            "name": "Annapurna Circuit",
            "country": "Nepal",
            "region_type": "trek_corridor",
            "summary": "Himalayan mountain trekking corridor across high alpine passes.",
            "tags": ["trekking", "mountains", "backpacking"],
            "terrain_tags": ["himalayan"],
            "difficulty_level": "strenuous",
            "recommended_days_range": {"min": 10, "max": 18},
            "best_seasons": ["october", "autumn"],
            "baseline_daily_costs": {"currency_code": "USD", "budget": 32.0, "moderate": 58.0, "luxury": 120.0},
            "popularity_score": 0.94,
        },
        {
            "_id": "2",
            "slug": "party-island",
            "name": "Nightlife Bay",
            "country": "Testland",
            "region_type": "island",
            "summary": "Beach clubs and late night parties.",
            "tags": ["nightlife", "beaches"],
            "terrain_tags": ["coastal"],
            "difficulty_level": "easy",
            "recommended_days_range": {"min": 2, "max": 5},
            "best_seasons": ["october"],
            "baseline_daily_costs": {"currency_code": "USD", "budget": 50.0, "moderate": 100.0, "luxury": 250.0},
            "popularity_score": 0.99,
        },
    ]

    engine = HybridRecommendationEngine(ScoringWeights(), NoOpReranker())
    engine.fit_catalog(destinations)

    run1 = engine.rank(
        query_text="mountain trekking",
        interests=["trekking", "mountains"],
        exclusions=["nightlife"],
        budget_tier="budget",
        max_budget=2000.0,
        currency_code="USD",
        duration_days=12,
        preferred_seasons=["october"],
        travel_style="balanced",
    )
    run2 = engine.rank(
        query_text="mountain trekking",
        interests=["trekking", "mountains"],
        exclusions=["nightlife"],
        budget_tier="budget",
        max_budget=2000.0,
        currency_code="USD",
        duration_days=12,
        preferred_seasons=["october"],
        travel_style="balanced",
    )

    assert len(run1["results"]) == 1
    assert run1["results"][0]["destination"]["slug"] == "annapurna-circuit-nepal"
    assert run1["results"][0]["totalScore"] == run2["results"][0]["totalScore"]


@pytest.mark.asyncio
async def test_validation_agent_enforces_exclusions_and_budget_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.core.config import Settings

    settings = Settings(
        _env_file=None,
        APP_ENV="test",
        MONGODB_SRV_HOST="test.example.mongodb.net",
        MONGODB_USER="u",
        MONGODB_PASSWORD="p",
        JWT_SECRET_KEY="a" * 40,
        CSRF_SECRET_KEY="b" * 40,
        GUEST_QUOTA_SECRET="c" * 40,
    )
    gw = OpenRouterGateway(settings)
    dest = {
        "name": "Dharamshala",
        "country": "India",
        "region_type": "region",
        "geo_coords": {"type": "Point", "coordinates": [76.32, 32.22]},
        "baseline_daily_costs": {"currency_code": "USD", "budget": 24.0, "moderate": 48.0, "luxury": 100.0},
        "permit_requirements": [],
    }
    trip = {"duration_days": 3, "currency_code": "USD", "budget_limit": 200.0, "origin_location": "Delhi, India"}
    days, _ = await build_day_plans_section(
        destination=dest,
        pois=[],
        trip=trip,
        weather={"conditionsSummary": "Clear"},
        exclusions=["nightlife"],
        gateway=gw,
    )
    # Force an excluded activity + high cost to verify Validation Agent detection & deterministic fallback
    days[0]["activities"][0]["title"] = "Rooftop Nightlife Clubbing"
    days[0]["activities"][0]["estimatedCost"] = 500.0

    budget = build_budget_section(destination=dest, trip=trip, day_plans=days, budget_tier="budget")
    pkg = {"day_plans": days, "budget": budget, "local_pois_summary": {}}
    passed, violations, _ = validate_trip_package(
        package=pkg,
        duration_days=3,
        budget_limit=200.0,
        exclusions=["nightlife"],
    )
    assert passed is False
    codes = {v["code"] for v in violations}
    assert "VALID_EXCLUSION_VIOLATION" in codes
    assert "VALID_BUDGET_CONFLICT" in codes

    repaired, warnings = apply_deterministic_fallback_repairs(
        package=pkg,
        budget_limit=200.0,
        exclusions=["nightlife"],
    )
    assert repaired["validation_status"] == "adjusted_fallback"
    assert "Nightlife" not in repaired["day_plans"][0]["activities"][0]["title"]
    assert len(warnings) >= 1


@pytest.mark.asyncio
async def test_openrouter_retries_and_weather_live_and_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    import httpx
    from pydantic import BaseModel

    from app.core.config import Settings
    from app.core.middleware import TelemetryRecorder
    from app.integrations.weather import WeatherService

    class _SampleOut(BaseModel):
        tag: str

    settings = Settings(
        _env_file=None,
        APP_ENV="test",
        MONGODB_SRV_HOST="test.example.mongodb.net",
        MONGODB_USER="u",
        MONGODB_PASSWORD="p",
        JWT_SECRET_KEY="a" * 40,
        CSRF_SECRET_KEY="b" * 40,
        GUEST_QUOTA_SECRET="c" * 40,
        OPENROUTER_API_KEY="sk-or-test-key-1234567890",
        OPENROUTER_MAX_RETRIES=2,
        OPENWEATHERMAP_API_KEY="owm-test-key-123456",
    )
    telemetry = TelemetryRecorder()
    calls = {"n": 0}

    class _MockAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def request(self, *, method: str, url: str, **kwargs):
            calls["n"] += 1
            if calls["n"] < 2:
                return httpx.Response(429, request=httpx.Request(method, url))
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": '{"tag": "mountain"}'}}]},
                request=httpx.Request(method, url),
            )

    monkeypatch.setattr("app.integrations.http_client.httpx.AsyncClient", _MockAsyncClient)
    gw = OpenRouterGateway(settings, telemetry=telemetry)
    res = await gw.generate_structured(
        system_prompt="Return tag",
        user_prompt="trek",
        response_model=_SampleOut,
    )
    assert calls["n"] == 2
    assert res is not None and res.tag == "mountain"

    # Weather live mock
    async def _mock_weather(**kwargs):
        return httpx.Response(
            200,
            json={
                "list": [
                    {"main": {"temp": 14.5}, "weather": [{"description": "clear sky"}]},
                    {"main": {"temp": 18.2}, "weather": [{"description": "few clouds"}]},
                ]
            },
            request=httpx.Request("GET", kwargs["url"]),
        )

    monkeypatch.setattr("app.integrations.weather.request_with_retry", _mock_weather)
    ws = WeatherService(settings, telemetry=telemetry)
    dest = {
        "geo_coords": {"coordinates": [84.0, 28.6]},
        "elevation_range_m": {"min": 820, "max": 5416},
        "best_seasons": ["october"],
        "monthly_climate": [{"month": 10, "avg_low_c": 1.0, "avg_high_c": 15.0, "precip_level": "low"}],
    }
    live_w = await ws.get_weather_context(dest)
    assert live_w["source"] == "external_api"
    assert live_w["tempLowC"] == 14.5
    assert len(live_w["advisories"]) >= 1  # Altitude lapse-rate warning triggered!
