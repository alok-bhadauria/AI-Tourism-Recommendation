# IntelliWander — Frontend Architecture & UX Guidelines

> **Document Status:** Updated Implementation Reference  
> **Codebase Location:** `platform/client/` | **Stack:** React 19 + Vite 8 + Tailwind CSS 4 + React Router 7 + TanStack Query 5 + Zustand 5 + Axios + React-Leaflet 5

---

## 1. Selective Reuse from the Ascendrite Reference

We adopt Ascendrite's proven visual rigor and modular layout architecture while removing Ascendrite-specific domain pages, fixing known auth/CSS issues, and adapting all experiences natively for tourism intelligence.

### 1.1 Reuse & Adapt
- **Folder Structure:** `src/components/primitives/`, `src/components/layout/`, `src/components/auth/`, `src/components/maps/`, `src/components/trip/`, `src/components/admin/`, `src/pages/`, `src/router/`, `src/store/`, `src/services/`, `src/utils/`, `src/styles/`, `src/config/`.
- **Design System & Multi-Theme Engine:** Reuse the CSS variable `@theme` tokens (`--color-theme-bg`, `surface`, `text`, `accent`, `subtle`, `border`), `Inter`/`Outfit`/`JetBrains Mono` typography, FOUC-proof `index.html` bootstrapper, focus-visible accessibility rings, and `prefers-reduced-motion` support (`ascendrite-style.css` -> `intelliwander-style.css`).
- **UI Primitives:** Reuse `Button`, `Card`, `Modal`, `Tabs`, `Badge`, `EmptyState`, `ErrorState`, `Input`, `Spinner`, `Switch`, `TextArea`.
- **Command Palette & Shell:** Reuse `AppLayout`, responsive `Sidebar`, and `CommandPalette` (`Ctrl+K`) refactored for travel navigation (e.g., jump to Discover, My Trips, Map Layers, Theme Switcher).

### 1.2 Mandatory Reference Fixes (Do Not Port Verbatim)
1. **Session & Storage Hygiene:** Remove Ascendrite's `localStorage` `ascendrite-user` auth flag bootstrap and `document.cookie` JS cookie deletion. Auth state derives authoritatively from `GET /api/v1/auth/me` via `HttpOnly` cookies; `localStorage` stores **only** non-sensitive UI state (theme, unit/map layer preferences).
2. **Progressive Guest Routing:** Do **not** block `/` or `/discover` behind `ProtectedRoute`, and never trap newly logged-in users in forced `/onboarding` redirects when navigating to `/trips/shared/:token` or saved trips.
3. **Leaflet CSS Transition Fix:** Exclude `.leaflet-container *` from global `transform` CSS transitions so OpenStreetMap panning/zooming never lags or jitters.
4. **Theme-Aware Toasts:** Refactor `ToastProvider` styles so `success`, `warning`, `error`, and `info` toasts pass WCAG AA contrast across **all** themes (fixing Ascendrite's dark-only translucent toast colors on `nord-light`, `sepia`, and `milkshake`).
5. **AuthModal Adaptation:** Send `camelCase` fields (`firstName`, `lastName`), integrate real Google OAuth (`/api/v1/auth/google/login`), replace hardcoded Google SVG CDN links with local crisp SVG assets, and remove dead `Forgot password?` links unless backed by a real flow.

---

## 2. Routing Map & Access Gates

| Route | Gate | Purpose |
| :--- | :--- | :--- |
| `/` | Public | IntelliWander Landing Page + Destination Spotlight & Travel Discovery entry (AI triggers require login + confirmation) |
| `/explore` | Public Browse · Auth for AI | Filterable Catalog, `Surprise Me`, Destination Comparison (public); Out-of-Catalog AI Discovery & Personalized ML Ranking (authenticated only) |
| `/destinations/:slugOrId` | Public | Deep Destination Overview, Seasonality/Climate, Connectivity Preview, Interactive POI Map |
| `/trips/shared/:shareToken` | Public (Token) | Read-only Trip Knowledge Package viewer (zero private user PII) |
| `/auth/callback` | Public | Handles post-Google-OAuth landing, session verification (`/auth/me`), and OAuth error feedback |
| `/preferences` | `ProtectedRoute` | Travel Profile, Interests, Exclusions, Currency, Origin Hub, NL Parse Preview |
| `/trips` | `ProtectedRoute` | Saved, Draft, and Completed Trips Dashboard + In-App Trip Advisories/Reminders |
| `/trips/:tripId` | `ProtectedRoute` | **Trip Knowledge Package Workspace** (Overview, Multi-Modal Route Builder + Offline IndexedDB Kit, Day-by-Day Itinerary + Plan B + Custom Map Pins, 9-Category Backpack + Reusable Templates, 10-Category Per-Person/Group Budget, Local Discovery Map, Per-Section Regenerate) |
| `/profile` | `ProtectedRoute` | Account settings, linked Google OAuth status, currency/language defaults, logout |
| `/admin` & `/admin/*` | `CapabilityGate(admin)` | Isolated Role-Protected Admin Console on same base URL (explicitly hidden from non-admin navigation) |

---

## 3. Core Frontend State & API Pattern

- **Server State (`TanStack Query 5`):** Owns catalog lists, destination details, recommendations, trips, packages, weather/POIs, and admin telemetry. Avoid duplicating server responses in Zustand.
- **Client State (`Zustand 5`):**
  - `authStore`: `{ user, isAuthenticated, isCheckingSession, pendingAiPlan, setSession, clearSession, setPendingAiPlan, clearPendingAiPlan, checkSession }`
  - `uiStore`: `{ activeTheme, sidebarOpen, commandPaletteOpen, activeMapLayers, displayCurrency, language, unitSystem, fxAsOf, fxSource }`
- **AI Operation Safeguards (`src/utils/useAiOperation.js`):** All AI triggers enforce an in-flight lock, `1500ms` cooldown, `AbortController` `signal` propagation, a visible **Stop** action during active runs, and stale-response suppression.
- **Axios Client (`src/utils/api.js`):** Configured with `baseURL` from `import.meta.env.VITE_API_BASE_URL` (`/api/v1`), `withCredentials: true`, response interceptor unwrapping `{ success: true, data }`, normalized `{ code, message, recoveryHint, isCancelled }` error objects (detecting `CanceledError`/`499` prior to offline checks), and automatic `401` session refresh retry guard before triggering contextual sign-in.

---

## 4. Trip Knowledge Package & Map UX Guidelines

### 4.1 Progressive Discovery -> Package Flow
- Users first run discovery/recommendations & comparison on `/explore`.
- Clicking **"Build Trip Plan"** on a selected destination:
  - For **Guests**: opens a contextual `AuthModal` explaining why saving/generating a full package requires a free account, preserving selected destination intent in URL query/session state so planning resumes immediately after login.
  - For **Authenticated Users**: creates the trip and opens `/trips/:tripId`, hydrating overview/map quickly while tracking section-level generation states (`loading`, `ready`, `fallback_adjusted`, `error`).

### 4.2 Interactive Map Architecture (`React-Leaflet v5` + OSM)
- **Multi-Modal Journey Visualization & Controls:** Distinct route styling for `air` (curved dashed corridor), `train`, `road`, `walking`, and `hiking_trail` segments, directional indicators, optional alternative routes toggle, **Fit All / Trip Route** viewport controls, **Street / Terrain** layer switch, and one-click **"Add to Trip"** on clicked POIs alongside categorized personal markers.
- **Essential POI Layer Toggles:** Toggleable map overlays grouped by `Attractions`, `Stays`, `Local Cuisine`, `Medical & Pharmacy`, `Water Refills`, `ATMs & Banks`, `Transit`, and custom user pins.
- **Honest Coverage & Empty Routing States:** Always display OpenStreetMap attribution, render `coverageNotice` when rural/high-altitude Overpass queries return sparse essentials, list unmapped custom stops honestly rather than fabricating route lines, and clarify approximate endpoint corridors.

### 4.3 Epistemic Provenance & Budget UX
- Every cost block and context card displays compact semantic badges:
  - **`Verified`** (official permit/reference fee or user-edited figure)
  - **`Estimated`** (rule/AI-computed cost or forecast estimate)
  - **`Assumed`** (explicit assumption tooltip, e.g., `"Assumed economy airfare from SFO"`)
  - Freshness timestamps (`External API` vs `Stored DB` vs `AI Estimate`).

---

## 5. Notifications, Reminders & Error Experience

1. **Toast System:** Standardized non-blocking toasts triggered automatically for account actions, trip saves, section regenerations, cancellations, validation fallbacks, and recoverable network failures, with enter/exit CSS transitions, `2s` duplicate suppression, max-4 visible stack limit, and ARIA `alert`/`status` roles.
2. **Comprehensive UI State Coverage:** Every data-bound view implements dedicated views for **Loading** (skeleton/spinner per section rather than blocking the whole page), **Empty** (actionable reset filters / add destination prompt), **Offline / Network Error** (detects `navigator.onLine` + network timeout with 1-click **Retry**), and **Partial-Data / Fallback** (non-blocking warning banner when OWM or OpenRouter fell back to `stored_db` / deterministic defaults).
3. **In-App Notification & Reminder Foundation:** Persistent header notification drawer (MVP-scoped, stored locally/derived from active trips such as missing permit checklist items or validation warnings) designed cleanly so future server-persisted alerts, email, or push channels plug in without UI rewrites.

---

## 6. Role-Protected Admin Console Design (`/admin`)

- **Access Isolation:** Separate `AdminLayout` operations shell preserving RBAC isolation without traveler workspace clutter; redirects unauthorized travelers to `/forbidden`.
- **Visual Direction:** Unified with IntelliWander's *Precision Field Journal & Modern Cartographic Workbench* design language—using semantic CSS theme tokens (`bg-theme-bg`, `bg-theme-surface`, `bg-theme-elevated`, `border-theme-border`, `text-theme-text`, `text-theme-accent`) across all 5 light & dark themes, integrated `PersonalisationPopover` theme switching, `JetBrains Mono` telemetry numerals, and custom interactive SVG charts (`TimeSeriesAreaChart`, `DoughnutChart`, `HorizontalBarChart`, `VerticalBarChart`).
- **Strict Reality Rule:** **Zero decorative or fabricated numbers.** Every KPI card, chart series, health status, and recent-activity feed item in `/admin` maps strictly to real `/api/v1/admin/*` responses (`MongoDB` aggregations, `OpenRouter` circuit & spend telemetry, `OWM`/`OSM` upstream counters) and displays clean empty states when datasets are empty.

---

## 7. Mandatory Naming & Code Quality Standards

- **Files:** React components `PascalCase.jsx` (`TripMap.jsx`, `BackpackSection.jsx`); JS utilities/hooks/stores `camelCase.js` (`authStore.js`, `useTripPackage.js`); directories lowercase hyphen-separated.
- **Accessibility & Responsiveness:** Keyboard navigation across tabs/modals/map controls, ARIA labels, semantic contrast across all themes, mobile drawer navigation for day timelines and map toggles.
