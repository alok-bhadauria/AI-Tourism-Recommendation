# IntelliWander — REST API Specification (`/api/v1`)

> **Document Status:** Updated Implementation Reference  
> **Base Path:** `/api/v1` | **Format:** JSON (`camelCase` fields) | **Interactive Docs:** Swagger UI (`/docs`) & ReDoc (`/redoc`)

---

## 1. Conventions, Envelope & Error Contract

### 1.1 Request & Response Envelopes
- All API JSON keys use **`camelCase`** (e.g., `firstName`, `budgetLimit`, `currencyCode`, `durationDays`, `freshnessMeta`).
- Success responses use a uniform envelope so the Axios client interceptor can unwrap `data` while retaining metadata when present:

```json
{
  "success": true,
  "data": { "...": "..." },
  "meta": {
    "requestId": "req_9f2a4c",
    "freshnessMeta": {}
  }
}
```

- All error responses return standardized HTTP status codes with this structure:

```json
{
  "success": false,
  "error": {
    "code": "QUOTA_GUEST_EXCEEDED",
    "message": "You have reached the guest recommendation limit.",
    "recoveryHint": "Create a free account or sign in to continue generating recommendations.",
    "details": {},
    "requestId": "req_9f2a4c"
  }
}
```

### 1.2 Standardized Internal Error Code Registry

| Code Prefix | Examples | HTTP Status | Meaning & Client Recovery |
| :--- | :--- | :--- | :--- |
| `AUTH_*` | `AUTH_INVALID_CREDENTIALS`, `AUTH_SESSION_EXPIRED`, `AUTH_OAUTH_FAILED`, `AUTH_FORBIDDEN`, `AUTH_CSRF_INVALID` | `401` / `403` | Clear invalid session / prompt re-login or show contextual auth modal |
| `QUOTA_*` | `QUOTA_GUEST_EXCEEDED` | `429` | Trigger contextual "Register to unlock full comparison quotas" prompt on public non-AI compare |
| `RATE_*` | `RATE_LIMIT_EXCEEDED` | `429` | Respect `Retry-After` header and offer delayed retry (applies to auth & per-user AI rate limits) |
| `VALID_*` | `VALID_SCHEMA_ERROR`, `VALID_BUDGET_CONFLICT`, `VALID_EXCLUSION_VIOLATION` | `400` / `422` | Highlight exact invalid fields (`details.fieldErrors`) |
| `NOT_FOUND_*` | `NOT_FOUND_DESTINATION`, `NOT_FOUND_TRIP`, `NOT_FOUND_SHARE_TOKEN` | `404` | Render Empty/NotFound state with navigation recovery |
| `AI_*` | `AI_PROVIDER_UNAVAILABLE`, `AI_VALIDATION_FALLBACK`, `AI_REQUEST_CANCELLED` | `200` (degraded) / `499` (cancelled) / `503` | Surface fallback banner cleanly; `499` confirms client-aborted AI operation was stopped prior to persistence |
| `EXT_*` | `EXT_WEATHER_UNAVAILABLE`, `EXT_OSM_RATE_LIMITED` | `200` (cached/fallback) / `502` | Fall back to `stored_db` baseline and show freshness indicator |

---

## 2. Authentication & Session Endpoints (`/api/v1/auth`)

Auth uses **`HttpOnly`, `SameSite=Lax`, `Secure` (prod) cookies** for browser sessions alongside CSRF Origin/double-submit protection.

| Method | Endpoint | Access | Request / Notes | Response (`data`) |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/auth/register` | Public | `{ firstName, lastName, email, password }` — hashes password via Argon2id, sets session cookies | `{ user: UserPublic }` |
| `POST` | `/auth/login` | Public | `{ email, password }` — verifies Argon2id hash, sets session cookies | `{ user: UserPublic }` |
| `POST` | `/auth/refresh` | Cookie | Rotates short-lived access cookie if `tokenVersion` matches | `{ status: "refreshed" }` |
| `POST` | `/auth/logout` | Cookie | Revokes session, increments/clears cookie server-side | `{ status: "loggedOut" }` |
| `GET` | `/auth/me` | Auth | Reads current authenticated user profile (`id`, `firstName`, `lastName`, `email`, `role`, `preferredCurrency`, `hasPreferences`) | `{ user: UserPublic }` |
| `GET` | `/auth/google/login` | Public | Generates cryptographic `state` (+ PKCE), stores in short-lived `HttpOnly` cookie, redirects `302` to Google (`openid email profile` only) | `302` Redirect |
| `GET` | `/auth/google/callback` | Public | Validates `state`, exchanges `code` via `GOOGLE_CLIENT_SECRET`, verifies Google `id_token` (`aud`, `iss`, `exp`, `email_verified`), creates or safely links user, sets app session cookies, redirects to frontend | `302` Redirect to client `/auth/callback` or error code |

---

## 3. Preferences Endpoints (`/api/v1/preferences`)

| Method | Endpoint | Access | Description & Contract |
| :--- | :--- | :--- | :--- |
| `GET` | `/preferences` | Auth | Fetch saved `PreferenceSchema` (`interests`, `exclusions`, `budgetTier`, `maxBudget`, `currencyCode`, `defaultDurationDays`, `preferredSeasons`, `travelStyle`, `travelerType`, `groupSize`, `transportModes`, `accessibilityNeeds`, `targetDestination`, `homeOrigin`). |
| `PUT` | `/preferences` | Auth | Upsert structured `PreferenceSchema` owned by `currentUser.id`. |
| `POST` | `/preferences/parse` | Auth | `{ queryText }` -> invokes Preference Agent (authenticated only, `401` for guests) returning previewed `PreferenceSchema`, `extractedDestination`, `missingFields`, and `followUpQuestions`. |

---

## 4. Destination Discovery Endpoints (`/api/v1/destinations`)

| Method | Endpoint | Access | Description & Contract |
| :--- | :--- | :--- | :--- |
| `GET` | `/destinations` | Public (Guest/Auth) | Query params: `q`, `country`, `regionType`, `difficulty`, `budgetTier`, `season`, `tag`, `page`, `limit` (`<= 50`). Returns paginated destination summaries. |
| `GET` | `/destinations/{slugOrId}` | Public | Full destination detail including climate baseline, terrain/elevation, permits, curated connectivity profile, and coordinates. |
| `GET` | `/destinations/surprise` | Public (Guest/Auth) | Returns 1 random/weighted destination matching non-excluded criteria (`excludeIds` / user exclusions respected). |
| `POST` | `/destinations/compare` | Public (Guest Quota) / Auth | `{ destinationIds: [id1, id2, (id3)], currencyCode? }` -> side-by-side matrix comparing cost tiers, difficulty, climate/weather, terrain, and POI counts. |

---

## 5. Recommendations & Context Endpoints (`/api/v1/recommendations`, `/api/v1/context`)

| Method | Endpoint | Access | Description & Contract |
| :--- | :--- | :--- | :--- |
| `POST` | `/discover/plan` | Auth | Interactive AI Travel Discovery (authenticated + CSRF required; `401` for guests): parses NL query, matches catalog or dynamically researches out-of-catalog places via English-localized Nominatim/Overpass/OWM (`researched_destinations`), supports request cancellation (`499`), and returns `quickPreview`. |
| `POST` | `/recommendations` | Auth | `{ queryText?, interests?, exclusions?, budgetTier?, maxBudget?, currencyCode?, durationDays?, travelStyle?, travelerType?, groupSize?, targetSeason?, limit? }` -> authenticated Hybrid ML Scorer + Context Agent + out-of-catalog researcher. |
| `GET` | `/context/fx-rates` | Public | Optional `?refresh=true`. Returns live 6h-cached ECB exchange rates via Frankfurter (`api.frankfurter.dev/v1/latest`) with INR-pegged NPR and curated fallback (`fxAsOf`, `source`, `rates`). |
| `GET` | `/context/weather/{destId}` | Public | Optional `?startDate=YYYY-MM-DD`. Returns live OWM forecast (if within 5–8 day horizon) or `stored_db` monthly baseline + altitude advisory + `freshnessMeta`. |
| `GET` | `/context/pois/{destId}` | Public | Optional `?poiType=medical_pharmacy\|water_refill\|...&limit=50`. Returns normalized curated + TTL-cached OSM POIs with `coverageNotice` when sparse. |

---

## 6. Trips & Trip Knowledge Package Endpoints (`/api/v1/trips`, `/api/v1/itineraries`)

> All mutation, generation, and private read routes below require authentication (`401` for guests) and enforce `trip.user_id == currentUser.id`.

| Method | Endpoint | Access | Description & Contract |
| :--- | :--- | :--- | :--- |
| `GET` | `/trips` | Auth (Owner) | List user's saved, draft, and completed trips (`page`, `status` filter). |
| `POST` | `/trips` | Auth | Create a trip shell (`{ destId, title?, originLocation?, waypoints?, startDate?, durationDays, budgetLimit?, currencyCode, travelStyle, travelerType?, groupSize?, preferredTransportModes? }`). Accepts curated or researched destinations. |
| `GET` | `/trips/{tripId}` | Auth (Owner) | Fetch full `trip` + attached `saved_itineraries` Trip Knowledge Package. |
| `PATCH` | `/trips/{tripId}` | Auth (Owner) | Update trip title, dates, status (`draft`/`generated`/`saved`/`completed`/`archived`), `originLocation`, `waypoints`, `preferredTransportModes`, `travelerType`, `groupSize`, or `budgetLimit`. |
| `DELETE` | `/trips/{tripId}` | Auth (Owner) | Delete trip and linked `saved_itineraries` document. |
| `POST` | `/trips/{tripId}/generate` | Auth (Owner) | Invoke 7-Agent LangGraph pipeline to construct & deterministically validate the complete **Trip Knowledge Package** (multi-modal `routeSegments`, day plans, 9-category backpack, 10-category group budget, POIs, weather). |
| `POST` | `/trips/{tripId}/share` | Auth (Owner) | Generate/rotate `shareToken`; returns `{ shareToken, shareUrl }`. |
| `GET` | `/trips/shared/{shareToken}` | Public (Token) | Sanitized read-only Trip Knowledge Package view; zero user PII returned. |
| `POST` | `/itineraries/{itineraryId}/sections/{sectionKey}/regenerate` | Auth (Owner) | Regenerate a specific section (`overview`, `connectivity`, `dayPlans`, `backpack`, `budget`, `localPois`, `weatherContext`) cleanly + run dependent Budget/Validation reconciliation. |
| `POST` | `/itineraries/{itineraryId}/regenerate-day` | Auth (Owner) | `{ dayNumber, instructions? }` -> regenerate only `dayNumber` while preserving other days, then recompute Budget & Validation. |
| `PATCH` | `/itineraries/{itineraryId}` | Auth (Owner) | Edit `dayPlans`, manage 9-category `backpackUpdates` (`toggle`, `add`, `edit`, `delete`), update `groupSize`, or add `budgetOverrides` (`epistemicStatus: "verified"`). |
| `POST` | `/itineraries/{itineraryId}/markers` | Auth (Owner) | Add a custom map marker (`{ name, category, note, coords: [lon, lat] }`) persisted onto `customMarkers`. |
| `PATCH` | `/itineraries/{itineraryId}/markers/{markerId}` | Auth (Owner) | Edit a saved custom map marker's `name`, `category`, or `note`. |
| `DELETE` | `/itineraries/{itineraryId}/markers/{markerId}` | Auth (Owner) | Delete a custom map marker from `customMarkers`. |
| `GET` | `/packing-templates` | Auth | List reusable 9-category packing templates owned by the traveler. |
| `POST` | `/packing-templates` | Auth | Save a new reusable 9-category packing list template. |
| `DELETE` | `/packing-templates/{templateId}` | Auth (Owner) | Remove a saved packing template. |

---

## 7. Admin Console & Health Endpoints (`/api/v1/health`, `/api/v1/admin`)

| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Lightweight liveness check (`{ status: "ok", version }`). |
| `GET` | `/admin/overview?days=30` | Admin Only (`role === "admin"`) | Real platform counts (`users`, `destinations`, `trips`, `recommendations`), active guest quota usage, LLM/API fallback counters, plus real MongoDB `analytics` (`userGrowth`, `userBreakdown`, `aiActivitySeries`, `topDestinations`, `regionBreakdown`, `preferenceDistributions`, `recentActivity`). |
| `GET` | `/admin/health-services` | Admin Only | Live check results & latency for MongoDB Atlas `ping`, OpenRouter availability, OWM/OSM status, plus in-process `aiOperations` summary. |
| `GET` | `/admin/telemetry` | Admin Only | Runtime request buckets, error code frequencies, external service counters, and `aiOperations` outcome/token/USD expenditure breakdown. |
| `GET` / `PATCH` | `/admin/users` | Admin Only | Paginated user listing (`q`, `role`, `is_active` filters) and safe account `isActive` / role management (audited). |
| `POST` / `PATCH` / `DELETE` | `/admin/destinations` | Admin Only | Manage curated destinations & trigger TF-IDF vectorizer rebuild after catalog updates. |
