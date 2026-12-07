# IntelliWander — System Architecture

> **Document Status:** Stage 2 Reference Specification (Pre-Implementation)  
> **Architectural Style:** Modular Monolith (`platform/server` + `platform/client`)

---

## 1. Architectural Principles

1. **Modular Monolith Over Microservices:** Single deployable FastAPI backend and single Vite/React SPA communicating over versioned REST (`/api/v1/...`), avoiding inter-service network overhead, distributed transactions, and premature DevOps complexity.
2. **Strict Layer Separation:** Presentation -> API Routing & Auth Middleware -> Application Services / LangGraph Orchestration -> Domain / ML / Validation Logic -> Persistence & External Adapters.
3. **Provider Independence:** Core search, TF-IDF cosine ranking, constraint filtering, budget arithmetic, and validation execute deterministically in Python without hard dependence on OpenRouter, OpenWeatherMap, or OSM uptime.
4. **Epistemic Transparency:** Every data segment returned to the UI carries provenance (`external_api`, `stored_db`, `ai_estimate`) and budget epistemic tags (`verified`, `estimated`, `assumed`).

---

## 2. High-Level System Diagram

```text
+-----------------------------------------------------------------------------------+
|                        BROWSER SPA (platform/client - React 19 + Vite)            |
|  - Public Discovery & Destination Explorer (Guest Quota-Aware)                    |
|  - Auth Modal (Email/Argon2id + Google OAuth Entry)                               |
|  - Trip Knowledge Package Workspace (Sections + Regenerate + Multi-Layer Leaflet) |
|  - Saved Trips & Read-Only Share View | Role-Protected /admin Console             |
+-----------------------------------------+-----------------------------------------+
                                          | HTTPS / JSON (camelCase, HttpOnly Cookies)
                                          v
+-----------------------------------------------------------------------------------+
|                    FASTAPI APPLICATION SERVER (platform/server)                   |
|  [Middleware]: Security Headers | CORS | Request ID | Body Cap | Rate/Guest Quota |
|  [Routers /api/v1]: auth | users | preferences | destinations | recommendations | |
|                     trips | itineraries (sections) | context (geo/weather) | admin|
+-------+-------------------------+-----------------------------+-------------------+
        |                         |                             |
        v                         v                             v
+---------------+       +-------------------+         +-----------------------------+
| ML & Ranking  |       | LangGraph 7-Agent |         | Integration Adapters        |
| (Scikit-learn |       | Orchestration     |         | - OpenRouter (Gemini)       |
|  TF-IDF +     |       | TravelGraphState  |         | - OpenWeatherMap (Weather)  |
|  Rule Scorer  |       | Validation &      |         | - OSM Overpass & Nominatim  |
|  + Optional   |       | Section Builders  |         | - Google OAuth 2.0 (OIDC)   |
|  TF Protocol) |       |                   |         |   [TTLCache + Retries]      |
+---------------+       +---------+---------+         +-----------------------------+
                                  |
                                  v
+-----------------------------------------------------------------------------------+
|                 MONGODB ATLAS (pymongo.AsyncMongoClient - 7 Collections)          |
|  users | user_preferences | destinations | attractions | recommendations |        |
|  trips | saved_itineraries (Trip Knowledge Package)                               |
+-----------------------------------------------------------------------------------+
```

---

## 3. Repository & Backend Module Structure

Target modular layout inside `platform/`:

```text
platform/
├── assets/                   # Shared static media, curated seed dataset JSON, map marker assets
├── client/                   # React 19 + Vite 8 + Tailwind CSS 4 SPA
└── server/                   # Python FastAPI modular monolith
    ├── app/
    │   ├── core/             # Config (pydantic-settings), security/headers middleware, rate/guest quota,
    │   │                     # standardized error codes, redacted structured logger
    │   ├── database/         # AsyncMongoClient lifecycle, index bootstrapper, seed loader
    │   ├── auth/             # Email/password Argon2id, JWT cookies, CSRF check, Google OAuth 2.0 handlers
    │   ├── users/            # User profile read/update, account status, admin user queries
    │   ├── preferences/      # Structured PreferenceSchema CRUD + NL preference parse endpoint
    │   ├── destinations/     # Catalog search/filter, Surprise Me, Compare, difficulty/terrain/climate reads
    │   ├── ml/               # TF-IDF vectorizer store, deterministic constraint scorer, optional TF RerankerProtocol
    │   ├── recommendations/  # Hybrid ranking orchestration, explainability payload builder, run logging
    │   ├── agents/           # LangGraph StateGraph, TravelGraphState, 7 logical agent nodes, retry/fallback policy
    │   ├── trips/            # Trip lifecycle CRUD, ownership guards, shareToken read-only links
    │   ├── itineraries/      # Trip Knowledge Package section builders (connectivity, dayPlans, backpack,
    │   │                     # budget, localPois), partial edits, single-section & single-day regeneration
    │   ├── integrations/     # OpenRouter, OpenWeatherMap, Overpass, Nominatim, Google OAuth HTTP adapters + TTLCache
    │   └── admin/            # Role-gated operational overview, dependency health, usage telemetry, catalog admin
    ├── tests/                # Pytest unit, black-box, white-box, security/ownership, and concurrency suites
    ├── requirements/         # Modular requirements split (base, ai, ml-optional, dev)
    └── requirements.txt
```

---

## 4. End-to-End Request & Data Flows

### 4.1 Progressive Discovery & Recommendation Flow (Guest or Authenticated)
1. Client sends filters or NL query to `/api/v1/recommendations` (or browses `/api/v1/destinations`).
2. Middleware checks session cookie; if unauthenticated, validates/issues signed anonymous guest cookie and enforces guest quota limits.
3. **Preference Agent** normalizes UI inputs (and invokes Gemini via OpenRouter only if NL text is supplied, with regex fallback).
4. **Destination Research Agent** retrieves candidate destinations from MongoDB Atlas (`destinations`).
5. **Context Intelligence Agent** loads seasonal climatology and optional OWM forecast (TTL-cached).
6. **Recommendation Agent** computes local Scikit-learn TF-IDF cosine similarity + deterministic budget/season/duration scores + hard Exclusion Guard inside `anyio.to_thread.run_sync`, then selectively generates concise factor explanations via Gemini (falling back to template explanations on LLM outage).
7. System logs summary run to `recommendations` (with TTL cleanup) and returns ranked cards without generating full itineraries yet.

### 4.2 Post-Selection Trip Knowledge Package Generation (Authenticated Only)
1. Authenticated user selects a destination and submits trip parameters (`origin`, `startDate`, `durationDays`, `budgetLimit`, `currencyCode`, `travelStyle`) via `POST /api/v1/trips`.
2. User triggers package generation (`POST /api/v1/trips/{tripId}/generate`).
3. **LangGraph Orchestrator** initializes `TravelGraphState` and dispatches **Destination Research** (MongoDB corridor/attractions + throttled Overpass local essentials) and **Context Intelligence** (OWM/climatology + elevation/permit context) **concurrently**.
4. **Itinerary Planning** modular builders synthesize Connectivity, Day-wise Schedule + Plan B, 5-category Backpack Checklist, and 7-category Budget Intelligence (combining catalog/permit facts with clearly labeled estimates/assumptions).
5. **Validation Agent** runs deterministic checks (budget alignment, zero exclusion leakage, schema/coords validity, epistemic tag completeness). Up to **2 repair passes** occur on violations before deterministic cost-pruning fallback.
6. Validated package persists to `saved_itineraries` (`1:1` with `trips`) with `freshnessMeta` and `validationStatus`.

### 4.3 Independent Section & Single-Day Regeneration
- Travelers trigger regeneration on a single day (`POST /api/v1/itineraries/{id}/regenerate-day`) or an isolated Trip Knowledge Package section (`POST /api/v1/itineraries/{id}/sections/{sectionKey}/regenerate`).
- Only the target section builder executes using persisted destination/context snapshots (refreshing stale external context only if TTL expired).
- **Cross-Section Consistency Hook:** Regenerating `dayPlans`, `connectivity`, or `travelStyle` automatically triggers deterministic **Budget Intelligence** subtotal recomputation and **Validation Agent** re-verification so totals never drift.

---

## 5. Admin Architecture & Operational Telemetry

- Hosted on the **same FastAPI server** under `/api/v1/admin/*` and **same React SPA** under `/admin/*`, strictly isolated from traveler navigation.
- Protected by double enforcement: frontend `CapabilityGate(role === "admin")` + backend `require_admin` dependency validating the server session and MongoDB `users.role == "admin"` (never trusting client claims).
- **MVP Scope:** Real-time dependency health probes (MongoDB `ping`, OpenRouter key/circuit state, OWM/Overpass cache hit rates & recent error counts), user/destination/trip counts, destination catalog CRUD/re-indexing trigger, and recent sanitized error codes.
- **Later Phase:** Time-series telemetry aggregation charts, dynamic runtime rate-limit/feature flag overrides backed by persisted config, and user suspension controls.

---

## 6. Concurrency, Resilience & Developer Launcher Plan

- **Non-Blocking I/O:** All database (`AsyncMongoClient`) and external API (`httpx.AsyncClient`) operations are non-blocking. CPU-heavy tasks (Argon2id hashing, TF-IDF fitting/scoring) run via `anyio.to_thread.run_sync`.
- **Single-Worker MVP Assumption:** In-memory `TTLCache` and sliding-window rate limiters assume a single Uvicorn worker during MVP. Moving to multi-worker deployment requires promoting cache/quotas to MongoDB TTL collections or Redis (logged as an explicit scaling trade-off).
- **Developer Experience:** FastAPI exposes interactive Swagger UI at `/docs` and OpenAPI schema at `/openapi.json` (configurable to disable in hardened production).
- **Future Service Launcher (Design Record Only):** Post-implementation, a modular Windows `.bat` terminal launcher will provide an ASCII menu reading a declarative service registry (`client`, `server`, optional helpers), allowing individual start/stop actions, status refresh, and displaying active local URLs and ports after boot.
