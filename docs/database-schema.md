# IntelliWander — Database & Trip Knowledge Package Schema

> **Document Status:** Updated Implementation Reference  
> **Database:** MongoDB Atlas (`pymongo.AsyncMongoClient`, Database: `intelliwander`)

---

## 1. Core Persistence Strategy & Naming Boundary

- **Nine Structured Collections:** Builds upon the core seven collections (`users`, `user_preferences`, `destinations`, `attractions`, `recommendations`, `trips`, `saved_itineraries`) plus `researched_destinations` (30-day TTL cache for dynamically geocoded out-of-catalog destinations so curated `destinations` remains clean) and `packing_templates` (user-owned reusable 9-category packing kits).
- **Storage vs. API Casing Boundary:** MongoDB document keys and Python domain fields use **`snake_case`** (`user_id`, `budget_limit`, `freshness_meta`), while Pydantic v2 API models serialize responses and parse requests using **`camelCase`** aliases (`userId`, `budgetLimit`, `freshnessMeta`) via `alias_generator=to_camel`.
- **Multi-Currency Evolution:** Report-era `*_inr` fields are standardized into currency-neutral numeric amounts paired with ISO-4217 `currency_code` (e.g., `USD`, `INR`, `NPR`, `EUR`).
- **Ephemeral Data Note (Open Scaling Trade-Off):** During single-worker MVP, API response TTL caches, sliding-window rate limits, guest usage quotas, and short-lived OAuth CSRF `state` nonces use in-memory `cachetools.TTLCache` / signed `HttpOnly` cookies so no extra collections are added. Scaling to multiple backend workers later will require promoting these to TTL-indexed MongoDB collections or Redis.

---

## 2. Collection Entity-Relationship Overview

```text
users (1) ─────── (1) user_preferences
  │
  ├── (0..*) recommendations ──── (1) destinations
  │                                     │
  └── (0..*) trips ─────────────────────┤
               │                        └── (0..*) attractions (curated + cached OSM POIs)
               │
               └── (1) saved_itineraries (Trip Knowledge Package)
```

---

## 3. Collection Specifications

### 3.1 `users`
Stores traveler and administrator identity records, Argon2id credentials, linked OAuth providers, and session invalidation state.

| Field | Type | Constraints / Index | Description |
| :--- | :--- | :--- | :--- |
| `_id` | `ObjectId` | PK | Unique user identifier |
| `email` | `String` | **Unique Index** (lowercase normalized) | Primary account email |
| `first_name` | `String` | Required | Given name |
| `last_name` | `String` | Optional (`""`) | Family name |
| `password_hash` | `String \| Null` | — | **Argon2id** hash (`pwdlib`); `Null` for OAuth-only accounts until password set |
| `oauth_providers` | `Array<Object>` | Index on `(oauth_providers.provider, oauth_providers.provider_user_id)` (sparse) | `{ provider: "google", provider_user_id: str, email_verified: bool, linked_at: datetime }` |
| `role` | `String` | Index (`traveler` \| `admin`, default `traveler`) | Authorization role (never self-assigned on signup) |
| `token_version` | `Int` | Default `1` | Incremented on password change / logout-all to invalidate older refresh/session JWTs |
| `home_origin` | `String \| Null` | — | Optional default origin city/airport (e.g., `"California / SFO"`) |
| `preferred_currency` | `String` | Default `"USD"` | Preferred ISO-4217 display currency |
| `preferred_lang` | `String` | Default `"en"` | ISO language preference |
| `is_active` | `Boolean` | Default `true` | Admin deactivation flag |
| `must_change_password` | `Boolean` | Default `false` | Forces temporary bootstrap password rotation on first admin login |
| `created_at` / `updated_at` | `DateTime` | UTC | Audit timestamps |

### 3.2 `user_preferences`
Owned `1:1` by `users`. Stores structured defaults merged with per-request discovery queries.

| Field | Type | Constraints / Index | Description |
| :--- | :--- | :--- | :--- |
| `_id` | `ObjectId` | PK | Preference document ID |
| `user_id` | `ObjectId` | **Unique FK -> `users._id`** | Owner reference |
| `interests` | `Array<String>` | — | Travel themes (`hiking`, `heritage`, `cuisine`, `mountains`, `backpacking`) |
| `exclusions` | `Array<String>` | — | Hard dislikes (`nightlife`, `crowded_resorts`, `extreme_cold`) |
| `budget_tier` | `String` | Enum: `budget` \| `moderate` \| `comfort` \| `luxury` | Default spending tier |
| `max_budget` | `Float \| Null` | `> 0` if set | Default trip cap in `currency_code` |
| `currency_code` | `String` | Default `"USD"` | Currency of `max_budget` |
| `default_duration_days` | `Int` | `1..30` | Preferred trip duration |
| `preferred_seasons` | `Array<String>` | — | Seasons or target months (`october`, `spring`) |
| `travel_style` | `String` | Enum: `relaxed` \| `balanced` \| `fast_paced` | Daily activity pacing |
| `traveler_type` | `String` | 10-archetype enum (`solo_backpacker`, `couple`, `family`, `friends_group`, `adventure`, `trekker`, `budget`, `luxury`, `senior`, `first_time`) | Archetype tuning for scoring & itineraries |
| `group_size` | `Int` | `1..20` | Number of travelers |
| `transport_modes` | `Array<String>` | `air`, `train`, `road`, `walking`, `hiking_trail` | Preferred multi-modal transport |
| `accessibility_needs` | `Array<String>` | — | Mobility/medical/dietary requirements |
| `target_destination` | `String \| Null` | — | Last extracted explicit destination query |
| `updated_at` | `DateTime` | UTC | Last profile modification |

### 3.3 `destinations`
Curated catalog (~30–40 initial destinations) designed for both single-hub destinations and linear multi-stage corridors (e.g., Annapurna Circuit).

| Field | Type | Constraints / Index | Description |
| :--- | :--- | :--- | :--- |
| `_id` | `ObjectId` | PK | Destination ID |
| `slug` | `String` | **Unique Index** | URL-safe canonical identifier (`annapurna-circuit-nepal`) |
| `name` | `String` | **Text Index** | Display name |
| `country` | `String` | **Index** | Country & region (`Nepal — Gandaki Province`) |
| `region_type` | `String` | Enum: `city` \| `region` \| `trek_corridor` \| `island` | Drives radial vs corridor planning logic |
| `summary` | `String` | **Text Index** | Rich narrative used in TF-IDF vectorization & cards |
| `tags` | `Array<String>` | **Index** | Thematic & exclusion tags |
| `terrain_tags` | `Array<String>` | — | Terrain descriptors (`himalayan`, `alpine_pass`, `coastal`, `urban`) |
| `difficulty_level` | `String` | Index (`easy` \| `moderate` \| `challenging` \| `strenuous`) | Physical difficulty grading |
| `elevation_range_m` | `Object` | — | `{ min: int, max: int }` (critical for altitude advisories & packing) |
| `recommended_days_range` | `Object` | — | `{ min: int, max: int }` |
| `geo_coords` | `GeoJSON Point` | **`2dsphere` Index** | Primary center/trailhead `[lon, lat]` |
| `route_waypoints` | `Array<Object>` | — | Ordered trek/corridor points `{ name, coords: [lon, lat], elevation_m }` |
| `best_seasons` | `Array<String>` | — | Optimal months/seasons + hazard months (`monsoon_avoid`) |
| `monthly_climate` | `Array<Object>` | — | 12-month `{ month: 1..12, avg_low_c, avg_high_c, precip_level }` baseline |
| `baseline_daily_costs` | `Object` | — | `{ currency_code: "USD", budget: float, moderate: float, luxury: float }` |
| `connectivity_profile` | `Object` | — | Curated nearest `intl_airports`, `domestic_airports`, `rail_stations`, `road_gateways` |
| `permit_requirements` | `Array<Object>` | — | `{ name, estimated_fee, currency_code, authority, notes, verified_as_of }` |
| `popularity_score` | `Float` | `0.0..1.0` | Baseline popularity tie-breaker |
| `data_source` / `updated_at` | `String` / `DateTime` | — | Provenance (`stored_db`) and verification timestamp |

### 3.4 `attractions`
Normalized curated and cached OpenStreetMap POIs linked to a destination, powering both itinerary generation and **Local Discovery** map layers.

| Field | Type | Constraints / Index | Description |
| :--- | :--- | :--- | :--- |
| `_id` | `ObjectId` | PK | POI identifier |
| `dest_id` | `ObjectId` | **Compound Index `(dest_id, poi_type)`** | FK -> `destinations._id` |
| `osm_id` | `String \| Null` | **Sparse Unique Index** | External OSM node/way ID preventing duplicate cache inserts |
| `poi_type` | `String` | Index | `attraction` \| `accommodation` \| `cuisine_restaurant` \| `shop_service` \| `medical_pharmacy` \| `restroom` \| `water_refill` \| `atm_bank` \| `transit_hub` |
| `name` | `String` | — | POI name |
| `category_tags` | `Array<String>` | — | Normalized activity/amenity tags |
| `geo_coords` | `GeoJSON Point` | **`2dsphere` Index** | Exact `[lon, lat]` for Leaflet markers |
| `elevation_m` | `Int \| Null` | — | Optional altitude for mountain stops |
| `estimated_cost` | `Float` | `>= 0` | Entry/typical spend |
| `currency_code` | `String` | Default `"USD"` | Currency of `estimated_cost` |
| `avg_visit_hours` | `Float \| Null` | — | Duration estimate for scheduling |
| `indoor_flag` | `Boolean` | Default `false` | Enables Plan B weather substitutions |
| `data_source` | `String` | `stored_db` \| `external_api` | Origin provenance |
| `fetched_at` | `DateTime` | UTC | Freshness timestamp |

### 3.5 `recommendations`
Audit trail of hybrid scoring runs with automatic TTL cleanup to prevent unbounded growth.

| Field | Type | Constraints / Index | Description |
| :--- | :--- | :--- | :--- |
| `_id` | `ObjectId` | PK | Recommendation record ID |
| `user_id` | `ObjectId \| Null` | **Compound Index `(user_id, created_at)`** | Authenticated owner (null for anonymous guest runs) |
| `guest_session_hash` | `String \| Null` | — | Hashed guest identifier for quota/debug correlation (no PII) |
| `dest_id` | `ObjectId` | FK -> `destinations._id` | Recommended destination |
| `query_snapshot` | `Object` | — | Sanitized structured filters used at execution time |
| `ml_similarity_score` | `Float` | `0..1` | TF-IDF cosine alignment |
| `constraint_score` | `Float` | `0..1` | Deterministic budget/season/duration composite |
| `context_score` | `Float` | `0..1` | Weather & seasonality score |
| `total_score` | `Float` | `0..1` | Weighted composite rank score |
| `explanation` | `String` | — | Grounded factor explanation |
| `created_at` | `DateTime` | **TTL Index (`expireAfterSeconds: 2592000`)** | 30-day automatic expiration |

### 3.6 `trips`
User-owned trip headers governing permissions, status, budget envelope, and public sharing.

| Field | Type | Constraints / Index | Description |
| :--- | :--- | :--- | :--- |
| `_id` | `ObjectId` | PK | Trip ID |
| `user_id` | `ObjectId` | **Compound Index `(user_id, updated_at)`** | Strict owner FK -> `users._id` |
| `dest_id` | `ObjectId` | FK -> `destinations._id` | Selected destination |
| `title` | `String` | Required | User-editable trip title |
| `origin_location` | `String` | — | Traveler departure point (e.g., `"San Francisco, CA, USA"`) |
| `start_date` | `DateTime \| Null` | — | Target departure date (optional if seasonal/flexible) |
| `duration_days` | `Int` | `1..30` | Planned trip length |
| `currency_code` | `String` | Default `"USD"` | Active budget display currency |
| `budget_limit` | `Float \| Null` | `> 0` if set | Maximum budget enforced by Validation Agent |
| `estimated_total_cost` | `Float \| Null` | — | Mirrors validated budget package subtotal |
| `travel_style` | `String` | `relaxed` \| `balanced` \| `fast_paced` | Active pacing profile |
| `traveler_type` | `String` | 10-archetype enum | Archetype tuning for itinerary & packing |
| `group_size` | `Int` | `1..20` (default `1`) | Traveler count scaling group budget |
| `waypoints` | `Array<String>` | — | Intermediate journey stops |
| `preferred_transport_modes` | `Array<String>` | — | Enabled route modes |
| `destination_source` | `String` | `destinations` \| `researched_destinations` | Source collection for `dest_id` |
| `status` | `String` | `draft` \| `generated` \| `saved` \| `completed` \| `archived` | Lifecycle state |
| `share_token` | `String \| Null` | **Unique Sparse Index** | Cryptographic URL-safe token (`secrets.token_urlsafe(32)`) for read-only sharing |
| `created_at` / `updated_at` | `DateTime` | UTC | Audit timestamps |

### 3.7 `saved_itineraries` (Trip Knowledge Package Container)
Strictly `1:1` with `trips`. Houses modular Trip Knowledge Package sections alongside provenance and validation status.

| Field | Type | Constraints / Index | Description |
| :--- | :--- | :--- | :--- |
| `_id` | `ObjectId` | PK | Package document ID |
| `trip_id` | `ObjectId` | **Unique FK -> `trips._id`** | Parent trip link |
| `overview` | `Object` | — | Trip summary, origin match, key terrain/altitude suitability highlights |
| `connectivity` | `Object` | — | `intl_airports`, `domestic_airports`, `rail_stations`, `road_transfers`, `primary_routes`, `alternative_routes` with indicative duration, cost range & provenance |
| `route_segments` | `Array<Object>` | — | Multi-modal coordinates & leg metadata (`id`, `mode`, `title`, `from_name`, `to_name`, `distance_km`, `duration_hours`, `coordinates`, `note`) |
| `custom_markers` | `Array<Object>` | — | Traveler-pinned map markers (`id`, `name`, `category`, `note`, `coords`, `created_at`) |
| `day_plans` | `Array<Object>` | — | Ordered days `{ day_number, title, start_point, end_point, distance_km, elevation_m, activities[], accommodation_hint, plan_b_options[] }` |
| `backpack` | `Object` | Auto-migrates legacy 5-bucket docs | Nine categorized arrays (`essential_documents`, `clothing`, `footwear`, `personal_care`, `electronics`, `first_aid_medication`, `trekking_adventure`, `destination_specific`, `optional_convenience`) of `{ id, item, category_note, checked, provenance }` |
| `budget` | `Object` | — | `{ currency_code, group_size, per_person_total, total_verified, total_estimated, total_assumed, grand_total, within_limit, fx_reference_as_of, fx_source, categories: { airfare, train_tickets, road_transport, local_transfers, accommodation, food_cuisine, activities_attractions, permits_fees, equipment_misc, emergency_contingency } }` |
| `local_pois_summary` | `Object` | Bounded summary (`<= ~15 POIs/category`) | Top categorized POI references/coords (`attractions._id` + summary) + `coverage_notice` for sparse rural areas |
| `weather_context` | `Object` | — | Weather summary + seasonal climatology + altitude advisories |
| `freshness_meta` | `Object` | — | Map of `sectionKey -> { source: external_api\|stored_db\|ai_estimate, fetched_at, note }` |
| `validation_status` | `String` | `validated` \| `adjusted_fallback` | Validation Agent sign-off state |
| `validation_warnings` | `Array<String>` | — | Clear traveler advisories (e.g., budget fallback adjustments, OSM coverage warning) |
| `updated_at` | `DateTime` | UTC | Last section regeneration or manual edit |

### 3.8 `researched_destinations` & 3.9 `packing_templates`
- **`researched_destinations`**: Stores dynamically geocoded out-of-catalog places (Nominatim + Overpass + OWM + OpenRouter) with `2dsphere` index on `geo_coords`, unique `slug`, and a **30-day TTL index** (`expireAfterSeconds: 2592000`) on `fetched_at`. Keeps the curated `destinations` atlas strictly clean.
- **`packing_templates`**: User-owned (`user_id` indexed) reusable 9-category packing kits (`name`, `traveler_type`, `description`, `categories`).

**Document Size Guardrail:** Raw Overpass responses are never stored in `saved_itineraries`. By storing only bounded categorized summaries in `local_pois_summary` (while caching normalized POIs in `attractions`), each Trip Knowledge Package remains typically `< 150 KB`, preserving huge headroom below MongoDB's `16 MB` document limit.

---

## 4. Ownership & Access Boundaries

- **Public Read:** `destinations`, public `attractions` associated with curated destinations, and valid non-expired `trips.share_token` projections (stripping `user_id` and private notes).
- **Authenticated Owner Only (`user_id == current_user.id`):** `user_preferences`, `trips`, `saved_itineraries` (checked via parent `trips.user_id`), and personal `recommendations` history.
- **Admin Only (`role == "admin"`):** Cross-user listing/status updates on `users`, CRUD/re-seed actions on `destinations`/`attractions`, and sanitized aggregate metrics.
