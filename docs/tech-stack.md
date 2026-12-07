# IntelliWander — Technology Stack & Compatibility Blueprint

> **Document Status:** Stage 2 Reference Specification (Pre-Implementation)  
> **Runtime Baseline Verified Locally:** Python `3.10.11` | Node.js `v24.18.0` (Windows x64)

---

## 1. Technology Selection Overview

IntelliWander intentionally avoids microservices, heavyweight message brokers, and speculative dependencies. Every package is chosen for stability, ecosystem maintenance, and compatibility across Windows development and Linux container deployment.

| Layer | Selected Technology | Target Version Baseline | Primary Responsibility |
| :--- | :--- | :--- | :--- |
| **Frontend Core** | React + Vite | `react ^19.2`, `vite ^8.1`, `@vitejs/plugin-react ^6.0` | Fast SPA rendering, HMR, production bundling |
| **Styling** | Tailwind CSS (Vite plugin) | `tailwindcss ^4.3`, `@tailwindcss/vite ^4.3` | CSS-first `@theme` tokens, responsive multi-theme UI |
| **Routing & State** | React Router + TanStack Query + Zustand | `react-router-dom ^7.18`, `@tanstack/react-query ^5.101`, `zustand ^5.0` | Protected/public routing, server cache synchronization, minimal client UI/session state |
| **HTTP Client** | Axios | `axios ^1.18` | Credentialed (`withCredentials: true`) API calls, envelope & error normalization |
| **Mapping** | Leaflet + React-Leaflet | `leaflet >=1.9.4`, `react-leaflet ^5.0` | Interactive OpenStreetMap tile rendering, multi-layer POI markers, route polylines |
| **Icons** | Lucide React | `lucide-react ^1.22` | Crisp vector iconography across UI and map legends |
| **Backend Web API** | Python + FastAPI + Uvicorn | Python `3.10–3.12` (`>=3.10.11`), `fastapi >=0.115`, `uvicorn[standard]` | Async REST `/api/v1/` endpoints, OpenAPI/Swagger UI (`/docs`), lifespan hooks |
| **Validation & Config** | Pydantic v2 + `pydantic-settings` | `pydantic >=2.9`, `pydantic-settings >=2.6` | Strict boundary schemas, `snake_case` <-> `camelCase` JSON aliasing, env config |
| **Database Driver** | PyMongo (Native Async API) | `pymongo[srv] >=4.9` | Native `AsyncMongoClient` connection to MongoDB Atlas (replaces deprecated `motor`) |
| **Security & Auth** | `pwdlib[argon2]`, `pyjwt`, `google-auth` / `httpx` | `pwdlib[argon2] >=0.2`, `pyjwt[crypto] >=2.9`, `httpx >=0.27` | Argon2id password hashing, HS256/RS256 session JWTs, async Google OAuth token exchange & ID token verification |
| **AI Orchestration** | LangGraph + OpenRouter (`ChatOpenRouter` or `httpx`) | `langgraph >=0.3`, `langchain-core`, `langchain-openrouter` | Typed `TravelGraphState` graph routing, bounded retries, structured Gemini calls via OpenRouter |
| **Deterministic ML** | Scikit-learn + NumPy + SciPy | `scikit-learn >=1.5`, `numpy` | TF-IDF vectorization, cosine similarity, hybrid feature scoring |
| **Optional DL Extension** | TensorFlow (Modular / Optional) | `tensorflow >=2.18` (isolated module/extra) | Future neural preference re-ranking via `RerankerProtocol` (no pre-trained model assumed in MVP) |
| **Caching / Resilience** | `cachetools` (MVP) | `cachetools >=5.5` | Process-local TTL caching for OWM/OSM payloads and guest rate windows (single-worker MVP) |
| **Testing** | Pytest + `pytest-asyncio` + Vitest + React Testing Library | `pytest >=8`, `pytest-asyncio`, `httpx` (ASGI TestClient), `vitest` | Deterministic ML, agent mock branches, RBAC/ownership, API contracts, frontend unit tests |

---

## 2. Critical Compatibility & Deprecation Decisions

### 2.1 PyMongo Native Async (`AsyncMongoClient`) Instead of Motor
- **Fact:** MongoDB officially deprecated **Motor** in May 2025 (reaching EOL in May 2026) after introducing native asyncio support directly in `pymongo >= 4.9` (`from pymongo import AsyncMongoClient`).
- **Decision:** Use `pymongo.AsyncMongoClient` natively inside FastAPI `lifespan`. Avoid third-party Motor-dependent ODMs so we maintain zero deprecation debt and direct control over indexes, projections, and MongoDB error handling.

### 2.2 `pwdlib[argon2]` Instead of `passlib`
- **Fact:** `passlib` is unmaintained and breaks under modern Python (`3.12+` removal of `pkg_resources` / `crypt`). Furthermore, security policy mandates **Argon2id** rather than the academic report's `bcrypt`.
- **Decision:** Use `pwdlib[argon2]` (powered by `argon2-cffi`). Because Argon2id is intentionally CPU/memory-hard, password hashing and verification **must** run in a worker thread (`anyio.to_thread.run_sync`) so FastAPI's event loop is never blocked.

### 2.3 React 19 + `react-leaflet` v5
- **Fact:** The Ascendrite frontend baseline runs **React 19** (`^19.2.7`). `react-leaflet` v4 declares React 18 as a peer dependency and fails peer resolution cleanly on React 19.
- **Decision:** Target **`react-leaflet` v5** (`>=5.0.0`) paired with `leaflet >= 1.9.4`. Because v5 removes `LeafletProvider`, map wrappers must follow v5 context/hook patterns (`useMap`). Also fix Vite production bundling for default Leaflet PNG marker icons via explicit ES imports.

### 2.4 Tailwind CSS v4 + Vite 8 Alignment
- **Fact:** Unlike the academic report's Tailwind 3 / Vite 5 reference, the Ascendrite reference proves **Tailwind CSS v4 (`@tailwindcss/vite`) + Vite 8** works via CSS-first `@import "tailwindcss"; @theme { ... }` without needing `tailwind.config.js`.
- **Caution:** Porting global CSS wildcard/tag transitions from Ascendrite (`ascendrite-style.css`) breaks Leaflet map pan/zoom smoothness; transitions must be opt-in or excluded inside `.leaflet-container`.

### 2.5 TensorFlow Isolation & NumPy C-API Hygiene
- **Fact:** TensorFlow (`~400–600+ MB` install) introduces heavy cold-start import latency and strict NumPy 1.x vs 2.x alignment constraints on Windows.
- **Decision:** Keep TensorFlow **out of the base API startup critical path** and split Python dependency files modularly by responsibility:
  - `platform/server/requirements/base.txt` — FastAPI, Pydantic, PyMongo, PyJWT, pwdlib, httpx, cachetools
  - `platform/server/requirements/ai.txt` — Scikit-learn, NumPy, LangGraph, OpenRouter client
  - `platform/server/requirements/ml-optional.txt` — TensorFlow (installed only when experimenting with neural re-ranking)
  - `platform/server/requirements/dev.txt` — Pytest, pytest-asyncio, Ruff, coverage tools
  - `platform/server/requirements.txt` — Single entry point referencing `-r requirements/base.txt` and `-r requirements/ai.txt` (with `ml-optional.txt` explicitly opt-in).

### 2.6 LangGraph + Gemini via OpenRouter
- **Decision:** Prefer `langchain-openrouter` (`ChatOpenRouter`) or a dedicated async `httpx` OpenRouter gateway adapter implementing strict Pydantic structured output parsing (`with_structured_output` / JSON Schema + validation retry).
- **Mitigation:** Newer Gemini reasoning variants attach `thought_signature` metadata during multi-turn tool calls, which breaks if stripped by generic OpenAI-compat multi-turn loops. IntelliWander's node design uses **single-turn structured JSON invocations inside deterministic LangGraph edges**, avoiding fragile multi-turn agent tool-loop roundtrips.

### 2.7 External API Constraints (OpenWeatherMap, Nominatim, Overpass)
- **OpenWeatherMap:** Supports classic **API `2.5/forecast`** (free tier, 5-day / 3-hour step, no card required) and optionally **`3.0 One Call`** (daily 8-day + alerts, credit card required). Because trips planned weeks or months ahead exceed live forecast windows, the Context Intelligence service automatically serves curated 12-month climate baselines tagged `stored_db` when out of range.
- **OSM Nominatim & Overpass:** Public Nominatim strictly requires a unique `User-Agent` header (`IntelliWander/1.0 (<contact>)`) and max `1 req/sec`. Overpass enforces query timeouts and rejects broad bounding boxes. Therefore, all OSM calls are backend-only, bounding-box capped, throttled, and TTL-cached.

---

## 3. Explicitly Excluded or Deferred Dependencies

| Excluded / Deferred Package | Reason |
| :--- | :--- |
| **`motor`** | Deprecated by MongoDB; replaced by native `pymongo.AsyncMongoClient`. |
| **`passlib` / `bcrypt`** | `passlib` is unmaintained; MVP mandates Argon2id via `pwdlib[argon2]`. |
| **`n8n`** | Explicitly excluded from MVP (`n8n` automation deferred to future phases). |
| **Redis / Celery / RabbitMQ** | Premature infrastructure for a single-deploy modular monolith MVP; revisit only when multi-worker horizontal scaling is required. |
| **Heavy Component UI Suites (MUI / AntD)** | Unnecessary bundle weight; Tailwind v4 + customized Ascendrite primitives yield a cohesive identity without vendor bloat. |
