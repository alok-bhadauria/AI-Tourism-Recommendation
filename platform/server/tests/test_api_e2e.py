"""End-to-end API, security, Google OAuth, guest quota, trip generation, and admin tests."""

from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app


@pytest.fixture(scope="module")
def e2e_client() -> Generator[tuple[TestClient, object], None, None]:
    """Boot full FastAPI app against isolated intelliwander_test database on Atlas."""
    get_settings.cache_clear()
    base = get_settings()
    test_settings = Settings(
        APP_ENV="test",
        MONGODB_URI=base.get_mongodb_uri(),
        MONGODB_DATABASE="intelliwander_test",
        JWT_SECRET_KEY=base.JWT_SECRET_KEY,
        CSRF_SECRET_KEY=base.CSRF_SECRET_KEY,
        GUEST_QUOTA_SECRET=base.GUEST_QUOTA_SECRET,
        GOOGLE_CLIENT_ID="test-google-client-id.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET="test-google-client-secret",
        GOOGLE_REDIRECT_URI="http://127.0.0.1:8000/api/v1/auth/google/callback",
        GUEST_DAILY_RECOMMENDATION_LIMIT=3,
        GUEST_DAILY_COMPARE_LIMIT=2,
        AUTH_RATE_LIMIT_PER_MINUTE=50,
    )
    app = create_app(test_settings)
    with TestClient(app) as client:
        yield client, app
        if app.state.db_manager.client is not None:
            client.portal.call(app.state.db_manager.client.drop_database, "intelliwander_test")


def _csrf_headers(client: TestClient) -> dict[str, str]:
    token = client.cookies.get("iw_csrf_token")
    if not token:
        client.get("/api/v1/auth/csrf")
        token = client.cookies.get("iw_csrf_token", "")
    return {"X-CSRF-Token": token}


def test_guest_browse_and_quota_enforcement(e2e_client: tuple[TestClient, object]) -> None:
    client, _ = e2e_client
    client.cookies.clear()

    # 1. Public destination catalog browse & detail
    res_list = client.get("/api/v1/destinations?limit=50")
    assert res_list.status_code == 200
    items = res_list.json()["data"]["items"]
    assert len(items) >= 30

    res_detail = client.get("/api/v1/destinations/annapurna-circuit-nepal")
    assert res_detail.status_code == 200
    assert res_detail.json()["data"]["regionType"] == "trek_corridor"

    # 2. Surprise me
    res_surp = client.get("/api/v1/destinations/surprise")
    assert res_surp.status_code == 200

    # 3. Guest unauthenticated persistence & paid AI routes are denied cleanly with 401
    res_unauth = client.post("/api/v1/trips", json={"destId": "annapurna-circuit-nepal", "durationDays": 10})
    assert res_unauth.status_code == 401

    for ai_path, payload in (
        ("/api/v1/recommendations", {"queryText": "quiet mountain trekking in Nepal", "currencyCode": "USD"}),
        ("/api/v1/discover/plan", {"queryText": "5 day Pokhara trek", "currencyCode": "USD"}),
        ("/api/v1/preferences/parse", {"queryText": "10 day budget hike in October"}),
    ):
        r_guest = client.post(ai_path, json=payload)
        assert r_guest.status_code == 401
        assert r_guest.json()["error"]["code"] == "AUTH_SESSION_EXPIRED"

    # 4. Public non-AI compare enforces guest quota (limit=2 in test settings)
    compare_ids = [items[0]["id"], items[1]["id"]]
    for idx in range(2):
        r_cmp = client.post(
            "/api/v1/destinations/compare",
            json={"destinationIds": compare_ids, "currencyCode": "USD"},
        )
        assert r_cmp.status_code == 200
        assert r_cmp.json()["data"]["guestQuotaRemaining"] == 1 - idx

    r_exceeded = client.post(
        "/api/v1/destinations/compare",
        json={"destinationIds": compare_ids, "currencyCode": "USD"},
    )
    assert r_exceeded.status_code == 429
    assert r_exceeded.json()["error"]["code"] == "QUOTA_GUEST_EXCEEDED"


def test_auth_csrf_ownership_package_lifecycle_and_admin(e2e_client: tuple[TestClient, object]) -> None:
    client, app = e2e_client
    client.cookies.clear()

    # 1. Register User A
    reg_a = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Maya",
            "lastName": "Sierra",
            "email": "maya.test@example.com",
            "password": "StrongPassword!99",
        },
    )
    assert reg_a.status_code == 201
    user_a = reg_a.json()["data"]["user"]
    assert user_a["email"] == "maya.test@example.com"
    assert "iw_access_token" in client.cookies

    # Duplicate register fails with 409
    dup = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Maya",
            "lastName": "Sierra",
            "email": "maya.test@example.com",
            "password": "StrongPassword!99",
        },
    )
    assert dup.status_code == 409

    # 2. Cookie mutation without X-CSRF-Token must fail with 403 AUTH_CSRF_INVALID
    csrf_fail = client.put("/api/v1/preferences", json={"interests": ["trekking"]})
    assert csrf_fail.status_code == 403
    assert csrf_fail.json()["error"]["code"] == "AUTH_CSRF_INVALID"

    # 3. With valid CSRF token, save California backpacker preferences
    pref_res = client.put(
        "/api/v1/preferences",
        headers=_csrf_headers(client),
        json={
            "interests": ["trekking", "mountains", "backpacking"],
            "exclusions": ["nightlife", "crowded_resorts"],
            "budgetTier": "budget",
            "maxBudget": 2800,
            "currencyCode": "USD",
            "defaultDurationDays": 12,
            "preferredSeasons": ["october"],
            "travelStyle": "balanced",
            "homeOrigin": "San Francisco, California, USA",
        },
    )
    assert pref_res.status_code == 200
    assert pref_res.json()["data"]["homeOrigin"] == "San Francisco, California, USA"

    # 4. Create Annapurna Circuit trip & generate full Trip Knowledge Package
    trip_create = client.post(
        "/api/v1/trips",
        headers=_csrf_headers(client),
        json={
            "destId": "annapurna-circuit-nepal",
            "title": "Annapurna Autumn Backpack",
            "originLocation": "San Francisco, California, USA",
            "durationDays": 12,
            "currencyCode": "USD",
            "budgetLimit": 2800,
            "travelStyle": "balanced",
        },
    )
    assert trip_create.status_code == 201
    trip_id = trip_create.json()["data"]["id"]

    pkg_res = client.post(
        f"/api/v1/trips/{trip_id}/generate",
        headers=_csrf_headers(client),
    )
    assert pkg_res.status_code == 200
    pkg = pkg_res.json()["data"]
    itinerary_id = pkg["id"]
    assert len(pkg["dayPlans"]) == 12
    assert len(pkg["backpack"]["essentialDocuments"]) >= 2
    assert len(pkg["budget"]["categories"]) == 10
    assert pkg["budget"]["totalVerified"] > 0  # ACAP/TIMS permits verified in catalog!

    # 5. Single-day regeneration & checklist toggle & manual budget override
    day_regen = client.post(
        f"/api/v1/itineraries/{itinerary_id}/regenerate-day",
        headers=_csrf_headers(client),
        json={"dayNumber": 4, "instructions": "Include extra acclimatization pause"},
    )
    assert day_regen.status_code == 200
    assert len(day_regen.json()["data"]["dayPlans"]) == 12

    bp_item_id = pkg["backpack"]["essentialDocuments"][0]["id"]
    patch_res = client.patch(
        f"/api/v1/itineraries/{itinerary_id}",
        headers=_csrf_headers(client),
        json={
            "backpackUpdates": [{"bucket": "essentialDocuments", "id": bp_item_id, "checked": True}],
            "budgetOverrides": [
                {
                    "categoryKey": "airfare",
                    "label": "Booked SFO-KTM Flight",
                    "amount": 980,
                }
            ],
        },
    )
    assert patch_res.status_code == 200
    patched_pkg = patch_res.json()["data"]
    assert patched_pkg["backpack"]["essentialDocuments"][0]["checked"] is True
    assert any(
        x["label"] == "Booked SFO-KTM Flight" and x["epistemicStatus"] == "verified"
        for x in patched_pkg["budget"]["categories"]["airfare"]
    )

    # 6. Derived Notifications & Dismiss
    notif_res = client.get("/api/v1/notifications")
    assert notif_res.status_code == 200
    notif_items = notif_res.json()["data"]["items"]
    assert len(notif_items) >= 1
    first_nid = notif_items[0]["id"]
    dismiss_res = client.post(f"/api/v1/notifications/{first_nid}/dismiss", headers=_csrf_headers(client))
    assert dismiss_res.status_code == 200

    # 7. Share trip read-only & confirm PII stripped
    share_res = client.post(f"/api/v1/trips/{trip_id}/share", headers=_csrf_headers(client))
    assert share_res.status_code == 200
    share_token = share_res.json()["data"]["shareToken"]

    public_shared = client.get(f"/api/v1/trips/shared/{share_token}")
    assert public_shared.status_code == 200
    shared_json = public_shared.json()["data"]
    assert shared_json["title"] == "Annapurna Autumn Backpack"
    assert "maya.test@example.com" not in str(shared_json)

    # 8. Regular traveler blocked from admin endpoints (403)
    admin_blocked = client.get("/api/v1/admin/overview")
    assert admin_blocked.status_code == 403

    # Save User A access token before logging out to test User B isolation + token_version revocation
    old_cookie_val = client.cookies.get("iw_access_token")
    assert old_cookie_val

    # Logout rotates token_version
    logout_res = client.post("/api/v1/auth/logout", headers=_csrf_headers(client))
    assert logout_res.status_code == 200
    # Replaying old revoked JWT as Bearer fails cleanly with 401!
    replay_res = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {old_cookie_val}"})
    assert replay_res.status_code == 401

    # 9. Register User B -> ensure cross-user IDOR on User A trip returns 404
    client.cookies.clear()
    reg_b = client.post(
        "/api/v1/auth/register",
        json={
            "firstName": "Arjun",
            "lastName": "K",
            "email": "arjun.test@example.com",
            "password": "AnotherPassword!77",
        },
    )
    assert reg_b.status_code == 201
    idor_res = client.get(f"/api/v1/trips/{trip_id}")
    assert idor_res.status_code == 404

    # Cleanup User B + User A trips cleanly, and test Admin APIs by promoting Arjun in test DB directly
    client.portal.call(
        app.state.db_manager.database["users"].update_one,
        {"email": "arjun.test@example.com"},
        {"$set": {"role": "admin"}},
    )

    admin_ov = client.get("/api/v1/admin/overview")
    assert admin_ov.status_code == 200
    assert admin_ov.json()["data"]["counts"]["destinations"] >= 30

    admin_health = client.get("/api/v1/admin/health-services")
    assert admin_health.status_code == 200
    assert admin_health.json()["data"]["mongodbAtlas"]["connected"] is True

    # Test section regeneration (backpack) as Maya
    client.cookies.clear()
    login_maya = client.post(
        "/api/v1/auth/login",
        json={"email": "maya.test@example.com", "password": "StrongPassword!99"},
    )
    assert login_maya.status_code == 200
    bp_regen = client.post(
        f"/api/v1/itineraries/{itinerary_id}/sections/backpack/regenerate",
        headers=_csrf_headers(client),
        json={"instructions": "Focus on ultralight layers"},
    )
    assert bp_regen.status_code == 200
    assert "clothing" in bp_regen.json()["data"]["backpack"]


def test_google_oauth_callback_security_and_mocked_flow(
    e2e_client: tuple[TestClient, object],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client, _ = e2e_client
    client.cookies.clear()

    # 1. Start OAuth login -> redirects to accounts.google.com with state + openid email profile
    login_resp = client.get("/api/v1/auth/google/login?next=/trips", follow_redirects=False)
    assert login_resp.status_code == 302
    loc = login_resp.headers["location"]
    assert "accounts.google.com" in loc
    assert "openid+email+profile" in loc

    from urllib.parse import parse_qs, urlparse

    # 2. Mismatched state is rejected cleanly (and single-use cookie is cleared)
    bad_state = client.get("/api/v1/auth/google/callback?code=fake&state=wrongstate", follow_redirects=False)
    assert bad_state.status_code == 302
    assert "oauth_state_mismatch" in bad_state.headers["location"]

    # 3. Re-initiate OAuth login for clean callback verification
    login_resp2 = client.get("/api/v1/auth/google/login?next=/trips", follow_redirects=False)
    state = parse_qs(urlparse(login_resp2.headers["location"]).query)["state"][0]

    # 3. Mock Google token exchange & ID token verification cleanly
    async def _fake_exchange(*, code: str, code_verifier: str, settings) -> dict:
        return {"id_token": "mock.google.id.token"}

    def _fake_verify(raw_id_token: str, settings) -> dict:
        return {
            "iss": "https://accounts.google.com",
            "sub": "google-sub-998877",
            "email": "oauth.traveler@example.com",
            "email_verified": True,
            "given_name": "Clara",
            "family_name": "OAuth",
        }

    monkeypatch.setattr("app.auth.router.exchange_code_for_tokens", _fake_exchange)
    monkeypatch.setattr("app.auth.router.verify_google_id_token", _fake_verify)

    ok_cb = client.get(f"/api/v1/auth/google/callback?code=authcode123&state={state}", follow_redirects=False)
    assert ok_cb.status_code == 302
    assert "status=success" in ok_cb.headers["location"]
    assert "iw_access_token" in client.cookies

    me_res = client.get("/api/v1/auth/me")
    assert me_res.status_code == 200
    assert me_res.json()["data"]["user"]["email"] == "oauth.traveler@example.com"
    assert "google" in me_res.json()["data"]["user"]["oauthProviders"]
