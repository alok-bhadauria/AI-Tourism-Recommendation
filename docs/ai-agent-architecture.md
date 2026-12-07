# IntelliWander — AI & Seven-Agent Architecture

> **Document Status:** Updated Implementation Reference  
> **Orchestration Engine:** LangGraph (`StateGraph`) | **LLM Gateway:** Gemini via OpenRouter | **Core ML:** Scikit-learn (+ Optional Modular TensorFlow)

---

## 1. Core AI Design Philosophy

IntelliWander treats **deterministic machine learning and Python rule validation as the source of authority**, using LLMs selectively where natural language understanding, reasoning synthesis, and rich travel planning add genuine value:
- **Zero Single-Prompt Hallucination:** The LLM never invents recommendation rank orders, overrides budget caps, drops user exclusions, or skips Pydantic validation.
- **Typed State Over Chat Transcripts:** The seven logical agents collaborate via a strongly typed `TravelGraphState` (`TypedDict` + Pydantic v2 sub-models), not unstructured agent-to-agent chat messages.
- **Degradation by Design:** Every LLM-assisted node has a deterministic local fallback so OpenRouter outages or HTTP `429` rate limits never crash discovery or itinerary creation.

---

## 2. Shared Typed State (`TravelGraphState`)

```python
class TravelGraphState(TypedDict, total=False):
    request_id: str
    mode: Literal["discover", "compare", "full_package", "regenerate_section", "regenerate_day"]
    user_id: Optional[str]
    target_section: Optional[str]
    target_day_number: Optional[int]

    # Inputs & Parsed Preferences
    raw_query: Optional[str]
    explicit_filters: dict[str, Any]
    preference_schema: PreferenceSchema

    # Retrieved Domain & External Context
    candidate_destinations: list[DestinationCandidate]
    selected_destination: Optional[DestinationDetail]
    attractions_and_pois: list[POIRecord]
    weather_context: Optional[WeatherContext]
    environmental_advisories: list[str]  # altitude, monsoon, permit triggers

    # Recommendation & Package Outputs
    ranked_recommendations: list[RankedDestination]
    trip_package_draft: Optional[TripKnowledgePackage]

    # Validation & Resilience Tracking
    validation_passed: bool
    validation_errors: list[ValidationViolation]
    retry_count: int                     # bounded max 2 repair cycles
    fallback_used: list[str]             # records any degraded agents/adapters
    freshness_meta: dict[str, FreshnessRecord]
```

---

## 3. Responsibilities of the Seven Logical Agents

| # | Agent | Execution Pattern | Inputs | Tools / Mechanism | Outputs & Fallbacks |
| :- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Travel Orchestrator Agent** | **100% Deterministic** (`LangGraph StateGraph`) | `TravelGraphState` (`mode`, validation & retry flags) | Conditional edge routing, `asyncio.gather` fan-out for Research+Context, retry/fallback routing | Execution trace, routed graph transitions, clean error mapping |
| **2** | **Preference Agent** | **Hybrid** (Pydantic primary + selective Gemini NL parse) | `raw_query` + `explicit_filters` + saved `user_preferences` | Structured merge; extracts `target_destination`, 10-archetype `traveler_type`, `group_size`, `transport_modes`, plus `missing_fields` & `follow_up_questions` | Validated `PreferenceSchema` + clarifying questions; **Fallback:** regex/keyword extractor |
| **3** | **Destination Research Agent** | **Deterministic Service + Geospatial Adapter** | `PreferenceSchema` or `selected_destination` | MongoDB `destinations`/`researched_destinations`/`attractions` queries + bounded Nominatim/Overpass dynamic place research (`30d TTL`) | Candidate list + out-of-catalog researched target + normalized POIs; **Fallback:** stored MongoDB catalog POIs + sparse-coverage notice |
| **4** | **Context Intelligence Agent** | **100% Deterministic Rules + Telemetry** | Destination coords/waypoints, elevation, travel dates | OpenWeatherMap client (`2.5` or `3.0`) + 12-month climate baselines + altitude lapse-rate & permit triggers | `WeatherContext`, suitability score, packing/safety triggers, `freshness_meta`; **Fallback:** `stored_db` monthly baseline |
| **5** | **Recommendation Agent** | **Deterministic ML Core + Selective LLM Explanations** | Candidates, `WeatherContext`, `PreferenceSchema` | Scikit-learn TF-IDF + cosine (`40%`), budget (`25%`), season/weather (`20%`), duration/pace (`15%`), hard Exclusion Guard, optional `RerankerProtocol`; Gemini writes concise grounded rationale | Top-K `RankedDestination` objects; **Fallback:** deterministic template explanation referencing top weighted factors |
| **6** | **Itinerary Planning Agent** | **Deterministic Clustering + Modular Section Generators** | `selected_destination`, POIs, `WeatherContext`, `PreferenceSchema` | Geographic/corridor waypoint grouping, multi-modal `routeSegments`, live ECB FX conversion (`ensure_live_fx_rates`), and structured builders for Overview, Connectivity, Day Plans + Plan B, **9-Category Backpack**, and **10-Category Group Budget** | `TripKnowledgePackage` (or single targeted section/day); **Fallback:** deterministic template itinerary assembled from top-scored DB/OSM POIs + live/fallback FX cost matrix |
| **7** | **Validation Agent** | **100% Deterministic Python Verifier** | `trip_package_draft`, `PreferenceSchema`, `budgetLimit` | Pure Python invariants: exclusion zero-leakage, day count parity, coordinate validity, budget sum reconciliation, epistemic tag enforcement, URL scheme sanitization | `validation_passed` or `validation_errors` routing back to Agent 6 (max 2 repair cycles) -> deterministic cost/item pruning fallback |

---

## 4. Hybrid Recommendation Methodology (Preserved & Expanded)

### 4.1 Deterministic Scoring Formula
Executed locally in `ml/` via Scikit-learn (pre-computed TF-IDF destination matrix refreshed on catalog update):

$$\text{TotalScore} = 0.40 \cdot S_{\text{interest}} + 0.25 \cdot S_{\text{budget}} + 0.20 \cdot S_{\text{season}} + 0.15 \cdot S_{\text{duration}}$$

1. **Mandatory Exclusion Guard (Pre-Filter / Hard Gate):** Candidates dominated by any tag or activity matching `preferenceSchema.exclusions` are removed prior to scoring. If zero exact matches survive overly strict filters, soft seasonal/budget constraints relax explicitly into clearly labeled **"Closest Alternatives (Relaxed Constraints)"**.
2. **Interest Alignment (`40%`):** Scikit-learn `TfidfVectorizer` (unigrams + bigrams over destination `summary`, `tags`, `terrainTags`, and top attraction categories) matched against user interests + parsed query tokens via cosine similarity `[0.0, 1.0]`.
3. **Budget Compatibility (`25%`):** Currency-normalized ratio comparing user's daily budget target (`budgetLimit / durationDays`, converted using baseline reference FX) against destination `baselineDailyCosts[budgetTier]`. Smooth decay penalty when estimated trip cost exceeds budget cap.
4. **Seasonality & Weather Fit (`20%`):** Combines curated destination `bestSeasons` / monthly precipitation & temperature suitability with live OWM modifier when dates fall within the live forecast horizon.
5. **Duration & Pace Fit (`15%`):** Matches `durationDays` and `travelStyle` (`relaxed`, `balanced`, `fastPaced`) against destination `recommendedDaysRange` and trek/POI density (e.g., penalizing a 2-day selection for a 12-day Himalayan trek).

### 4.2 Modular Optional TensorFlow Interface (`RerankerProtocol`)
- `ml/reranker.py` defines an abstract `RerankerProtocol` returning optional score adjustments `[0.0, 1.0]` when enabled by configuration (`ENABLE_TF_RERANKER=false` by default).
- **Important Honesty Constraint:** No pre-trained TensorFlow collaborative model exists in MVP. Until real anonymized interaction logs accumulate and a model artifact is trained and evaluated offline, `NoOpReranker` is active and TensorFlow remains an optional dependency (`requirements/ml-optional.txt`).

---

## 5. Gemini via OpenRouter Usage Policy & Fallbacks

- **Transport & Structured Outputs:** Bound OpenRouter calls via `ChatOpenRouter` (or async `httpx` OpenRouter client) targeting a configured Gemini Flash/Pro model ID, using strict JSON schema / Pydantic parsing and low temperature (`0.1–0.3`) for planning/parsing consistency.
- **Retry & Timeout Guardrails:** Connect timeout `<= 5s`, request timeout `<= 25s` per section call, bounded **max 3 attempts** with exponential backoff + jitter on HTTP `429`, `502`, `503`, or transient network errors.
- **Usage & Expenditure Accounting:** `OpenRouterGateway` extracts `usage` (`prompt_tokens`, `completion_tokens`, `total_tokens`, `cost`) into `TelemetryRecorder` cleanly (`provider_error` vs `failed` vs `successful` vs `cancelled`) surfaced in `/admin/telemetry`. When `usage.cost` is omitted by OpenRouter, a transparent blended token estimate is tracked separately from provider-reported spend.
- **Client Cancellation & English OSM Normalization:**
  - Graph nodes and `DynamicDestinationResearcher` check `request.is_disconnected()` before each stage and before persisting to `researched_destinations`, `recommendations`, or `saved_itineraries`, preventing partial writes on user-aborted runs (`499 AI_REQUEST_CANCELLED`). Note: upstream HTTP inference already dispatched to OpenRouter cannot be stopped remotely once sent.
  - `OSMService` enforces `Accept-Language: en`, `namedetails=1`, and `name:en` / `int_name` preference for Nominatim & Overpass queries so non-Latin scripts (e.g. `नेपाल`) are normalized cleanly into English catalog/research metadata.
- **Single-Turn Graph Invocations:** Avoid fragile multi-turn LLM tool-calling chains; supply pre-fetched DB/OSM/OWM context directly inside each bounded structured-output prompt, mitigating multi-turn latency explosions and Gemini reasoning `thought_signature` wrapper incompatibilities.
- **Prompt Injection Boundary:** Raw user strings and external OSM POI names are placed strictly inside delimited user/context data blocks with system rules enforcing schema bounds and forbidding instruction overrides. Any violation caught by Pydantic or the Validation Agent triggers safe repair or deterministic fallback.

---

## 6. Section-Based Generation & Epistemic Provenance

### 6.1 Modular Builders & Dependent Recalculation
Rather than one oversized prompt producing an entire Trip Knowledge Package in a single failure-prone JSON blob, `Itinerary Planning Agent` coordinates independent section builders:
- `connectivityBuilder` (origin -> airports/rail/road -> primary & alternate routes)
- `dayPlansBuilder` (corridor/cluster day schedule + Plan B alternatives)
- `backpackBuilder` (5 categories informed by elevation, climate, permits, duration, travel style)
- `budgetBuilder` (4-tier region-scaled strategy for `budget` / `moderate` / `comfort` / `luxury`, traveler-profile adaptations, explicit `maxBudget` constraint optimizer + feasibility alternatives, curated fee lookup, and transparent category shares)

When a user regenerates `dayPlans` or `connectivity`, **Validation & Budget recalculation automatically re-runs** so total trip costs and permit/gear dependencies stay consistent.

### 6.2 Epistemic & Freshness Contracts
- **Data Freshness (`freshnessMeta`):**
  - `external_api`: Live OpenWeatherMap or Overpass/Nominatim payload with `fetchedAt` UTC timestamp and TTL expiry.
  - `stored_db`: Curated destination catalog, climate averages, or documented official fee reference with `verifiedAsOf`.
  - `ai_estimate`: Synthesized descriptions, transport fare ranges, meal/teahouse cost estimates.
- **Budget Epistemic Labels (`epistemicStatus`):**
  - `verified`: Backed by a curated official/catalog reference (e.g., documented ACAP/TIMS permit fee tier with `verifiedAsOf`) or explicitly entered by the traveler.
  - `estimated`: Computed from daily tier averages or route distance heuristics.
  - `assumed`: Dependent on an explicit default assumption (e.g., `"Assumed departure hub: San Francisco (SFO); economy round-trip fare range"`), surfaced clearly in the UI.
