# IntelliWander — Project Overview & Product Blueprint

> **Document Status:** Stage 2 Reference Specification (Pre-Implementation)  
> **Project:** IntelliWander — AI-Powered Tourism Recommendation System  
> **Foundation:** Academic Phase 3 Report (`academic files/IntelliWander_Final_Report.docx`) + Expanded Product Vision

---

## 1. Executive Purpose

**IntelliWander** is an AI-powered travel discovery, preparation, and journey-assistance platform. Unlike conventional tourism portals (static review directories, transactional booking upsellers) or unconstrained single-prompt AI chatbots that hallucinate prices and schedules, IntelliWander unifies travel intelligence inside a deterministic, validation-guarded platform.

The product guides a traveler through the full preparation lifecycle—from open-ended discovery to an actionable, validated **Trip Knowledge Package**—using a **California backpacker planning an Annapurna Circuit (Nepal) trek** as a motivating non-hardcoded benchmark scenario alongside domestic and international city, cultural, and nature itineraries.

---

## 2. Core Problem & Solution Approach

| Conventional Travel Planning Pain Point | IntelliWander Solution |
| :--- | :--- |
| Static popularity lists ignore budget, duration, pace, and disliked activities | Hybrid Scikit-learn TF-IDF + cosine similarity + deterministic multi-constraint scoring (`40% / 25% / 20% / 15%`) with hard Exclusion Guard |
| Unverified LLM itineraries exceed budget or invent nonexistent locations | Typed LangGraph multi-agent orchestration backed by Pydantic v2 schemas and a 100% deterministic **Validation Agent** |
| Opaque match scores and ambiguous cost claims | Feature-grounded explainable match factors + strict epistemic provenance (`verified`, `estimated`, `assumed`) and freshness tags (`external_api`, `stored_db`, `ai_estimate`) |
| Fragmented tools for weather, routes, gear, POIs, and day plans | Unified **Trip Knowledge Package** with independent section regeneration, Plan B contingencies, and multi-layer Leaflet/OSM maps |

---

## 3. Complete Product Capabilities

### 3.1 Destination Discovery & Evaluation (MVP)
- Browse, search, and filter a curated multi-region seed catalog (**~30–40 destinations** covering global treks, heritage cities, coastal regions, and Indian/Asian hubs).
- Hybrid personalized ranking + natural-language preference extraction + explainable "Why Recommended" factor breakdown.
- Destination suitability metadata: difficulty level, terrain type, elevation range, seasonality/monthly climate fit, and `Surprise Me` discovery respecting exclusions.
- Side-by-side comparison (2–3 destinations across cost, climate/weather, terrain/difficulty, and POI highlights).

### 3.2 Trip Knowledge Package (MVP — Registered Users, Post-Selection)
Generated **only after** the traveler selects a destination (avoiding expensive multi-agent synthesis for unselected candidates), organized into modular, independently regeneratable sections:
1. **Trip Overview:** Summary, suitability advisories, travel dates, origin-to-destination alignment.
2. **Destination Intelligence:** Geography, cultural/safety context, climate profile, terrain/elevation warnings.
3. **Connectivity & Transportation:** Nearest international and domestic airports, railway stations (where applicable), road transfers, primary and alternative routes, indicative durations and transport cost ranges (explicitly distinguishing stored hub data from estimates—never fabricated live timetables).
4. **Day-Wise Itinerary & Plan B:** Spatial/corridor-aware day plans (supporting both city-radius trips and linear multi-stage treks), travel distances, accommodation area suggestions, interactive map routes, single-day regeneration, and Plan B weather/crowd/altitude contingencies.
5. **Backpack & Preparation Checklist:** Categorized, toggleable gear list covering:
   - `mustCarry`
   - `recommended` (good to have)
   - `optional`
   - `destinationSpecificEquipment`
   - `documentsPermitsEssentials` (passports, visas, regional trekking/park permits, insurance notes)
6. **Budget Intelligence (Multi-Currency):** Granular 7-category breakdown in the user's selected `currencyCode` (with reference FX conversion note):
   - International & domestic transportation
   - Local transfers
   - Accommodation
   - Food & local cuisine
   - Permits & activities
   - Equipment & miscellaneous expenses
   - Emergency contingency
   Every budget item carries an epistemic status: **`verified`** (official catalog/reference fee or user-entered price), **`estimated`** (rule/AI-computed range), or **`assumed`** (explicit baseline assumption such as origin hub or teahouse tier).
7. **Local Discovery & Interactive Maps:** Curated + cached OpenStreetMap POIs grouped into accommodations, local cuisine/restaurants, attractions, shops/services, medical facilities/pharmacies, public restrooms, water refill points, ATMs, and transport facilities. Explicitly surfaces coverage caveats where rural/remote OSM mapping is sparse.
8. **Weather & Freshness Provenance:** OpenWeatherMap forecast (when within live forecast horizon) paired with seasonal climatology baselines and per-section `freshnessMeta` timestamps.

---

## 4. Progressive Access, Admin & Developer Experience

- **Guest Visitors (Unauthenticated):** Can explore curated destinations, view destination details/maps, trigger `Surprise Me`, and run server-quota-limited recommendations/comparisons. Contextual sign-up/login prompts appear on persistence or full Trip Knowledge Package actions.
- **Registered Travelers (`traveler` role):** Full access via email/password (Argon2id) or **Google OAuth 2.0**, saved `user_preferences`, full Trip Knowledge Package generation, inline editing, section/day regeneration, and read-only `shareToken` trip links.
- **Role-Protected Admin Console (`admin` role):** Isolated `/admin` workspace on the same application origin displaying real backend health, user/destination catalog management, OpenRouter/OWM/OSM telemetry, and error/quota monitoring (detailed in [system-architecture.md](./system-architecture.md) and [frontend-guidelines.md](./frontend-guidelines.md)).
- **Developer Experience:** Swagger UI / OpenAPI interactive documentation (`/docs`) for backend exploration; a future modular Windows `.bat` service launcher is planned for multi-service local orchestration (out of scope for implementation right now).

---

## 5. MVP Scope vs. Deferred Future Extensions

| Scope Tier | Capabilities |
| :--- | :--- |
| **MVP (Current Target)** | Modular monolith (FastAPI + React/Vite/Tailwind + MongoDB Atlas), Argon2id + Google OAuth session auth, guest discovery quotas, ~30–40 seeded global/regional destinations, 7-agent LangGraph pipeline with deterministic Scoring/Validation, modular Trip Knowledge Package with per-section regeneration, multi-currency 7-category budget provenance, Leaflet/OSM POI maps, toast & structured error UX, in-app alert/reminder banners, initial `/admin` operational dashboard, Swagger/OpenAPI + Pytest/frontend tests. |
| **Phase 2 / Hardening** | Distributed Redis cache/rate-limiting, full admin CRUD & dynamic time-series telemetry charts, automated user-feedback loop feeding optional TensorFlow neural re-ranking, multi-provider FX rate feed. |
| **Deferred Future Direction** | Offline trip mode & downloadable vector/raster map tiles + GPS navigation; local encrypted ticket/document storage; downloadable compact on-device trip AI assistant; community-submitted map POIs with moderation queue; automated email/push notifications; `n8n` webhook workflow automation; Windows `.bat` ASCII service launcher (post-core implementation). |

---

## 6. Explicit Alignment & Evolution from the Academic Report

The academic report (`academic files/IntelliWander_Final_Report.docx`) remains the architectural foundation. Where current product requirements evolved, the documentation establishes these authoritative updates:
1. **Multi-Currency Budget Schema:** Report `*_inr` fields (`budget_limit_inr`, `avg_daily_cost_inr`, `estimated_cost_inr`, `max_budget_inr`) evolve to currency-neutral numeric amounts paired with `currencyCode` so international journeys (e.g., USD backpacker in Nepal) require no currency hardcoding.
2. **Argon2id + Native PyMongo Async:** Report mentions of `Passlib (bcrypt)` and older async drivers are superseded by `pwdlib[argon2]` and native `pymongo.AsyncMongoClient` (Motor is deprecated).
3. **Google OAuth 2.0 in MVP & Cookie Sessions:** Added backend-managed OAuth 2.0 Authorization Code flow and `HttpOnly` cookie sessions replacing client `localStorage` auth patterns seen in the Ascendrite reference.
4. **Section-Based Trip Knowledge Package:** Expands the report's day-plan/packing output to include structured Connectivity, 5-bucket Backpack, 7-category Budget Intelligence, and Essential Local POIs with per-section regeneration.
5. **`n8n` Excluded from MVP:** Documented strictly as a future automation capability.
