import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Backpack,
  Calendar,
  CheckCircle2,
  Compass,
  Image as ImageIcon,
  Layers,
  Map as MapIcon,
  MapPin,
  Mountain,
  Plane,
  Route,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Sun,
  Wallet,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import { getDestinationImage } from '../../utils/destinationMedia';
import { useAiOperation } from '../../utils/useAiOperation';
import {
  convertReferenceCurrency,
  formatElevation,
  formatMoney,
  normalizeDailyCosts,
} from '../../utils/formatters';
import { useTranslation } from '../../i18n';
import { localizePlaceLabel } from '../../i18n/placeNames';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { useToast } from '../../components/ui/ToastProvider';
import { LeafletMap } from '../../components/maps/LeafletMap';
import { AiDiscoveryPanel } from '../../components/discover/AiDiscoveryPanel';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardSkeleton,
  ErrorState,
  Skeleton,
} from '../../components/primitives';

const QUICK_PROMPTS = [
  '5 day Delhi plan in January for a family',
  '12-day Nepal mountain trek in October avoiding crowds',
  'Relaxed 5-day coastal & heritage escape under $900',
];

const ARCHETYPE_ITEMS = [
  {
    index: '01',
    key: 'trek_corridor',
    title: 'High-Altitude Trek Corridors',
    subtitle: 'Point-to-point passes, acclimatization rest stops, altitude advisories & Plan B loops.',
    icon: Mountain,
    stat: 'Multi-pass terrain',
    photo: '/images/destinations/himalayan-pass.jpg',
    caption: 'Mountain Passes & Acclimatization Circuits',
  },
  {
    index: '02',
    key: 'city',
    title: 'Walkable Heritage Cities',
    subtitle: 'Rail-linked historic neighborhoods, twilight food walks & architectural circuits.',
    icon: Compass,
    stat: 'Transit-first routing',
    photo: '/images/destinations/heritage-east-asia.jpg',
    caption: 'Historic Precincts & Local Food Districts',
  },
  {
    index: '03',
    key: 'island',
    title: 'Islands & Caldera Coasts',
    subtitle: 'Ferry transfers, wind/monsoon windows & coastal trails calibrated by season.',
    icon: Sun,
    stat: 'Season-aware pacing',
    photo: '/images/destinations/coastal-island.jpg',
    caption: 'Coastal Harbours & Cliffside Trails',
  },
  {
    index: '04',
    key: 'region',
    title: 'Alpine & Cultural Valleys',
    subtitle: 'Multi-valley rail & overland itineraries paired with regional permit checklists.',
    icon: Route,
    stat: 'Overland multi-hub',
    photo: '/images/destinations/alpine-valley.jpg',
    caption: 'Glacial Valleys & Rail Corridors',
  },
];

const SAMPLE_PILLARS = {
  dayPlans: {
    label: 'Day Schedule & Plan B',
    icon: Calendar,
    headline: 'Sample Daily Itinerary Structure with Weather Fallbacks',
    description:
      'Illustrates how generated trips pair realistic daily travel distances, stays, and indoor Plan B alternatives when weather turns.',
    rows: [
      { tag: 'MORNING STOP', title: 'Acclimatization Ridge Walk above Town Base', meta: 'Outdoor · Low cost' },
      { tag: 'AFTERNOON BRIEFING', title: 'Local Heritage Quarter & Clinic Check', meta: 'Essential Amenities Mapped' },
      { tag: 'PLAN B FALLBACK', title: 'Indoor Museum & Cultural Archive Circuit', meta: 'High-wind contingency' },
    ],
  },
  connectivity: {
    label: 'Gateway Connectivity',
    icon: Plane,
    headline: 'Multi-Modal Approach Routes from Your Departure City',
    description:
      'Maps international airports, rail stations, and road legs using geographic coordinates—never fabricating live ticket quotes.',
    rows: [
      { tag: 'AIRPORT GATEWAY', title: 'Primary International & Regional Airport Hubs', meta: 'Catalog Hubs' },
      { tag: 'OVERLAND LEG', title: 'Intercity Rail & Shared Highway Transfers', meta: 'Distance & Hours' },
      { tag: 'SEASONAL NOTE', title: 'Monsoon / Pass Clearance Advisories Included', meta: 'Safety Note' },
    ],
  },
  backpack: {
    label: '9-Category Backpack',
    icon: Backpack,
    headline: 'Terrain, Climate & Permit-Grounded Packing Checklists',
    description:
      'Organizes preparation across 9 practical categories—Documents, Clothing, Footwear, Personal Care, Electronics, First Aid, Trekking Gear, Destination Essentials & Convenience.',
    rows: [
      { tag: 'ESSENTIAL DOCUMENTS', title: 'Passport, ID & Conservation Entry Permits', meta: 'Verified Catalog Rules' },
      { tag: 'TREKKING & GEAR', title: 'Season-Appropriate Thermal Layers & Optics', meta: 'Altitude Triggered' },
      { tag: 'FIRST AID & HEALTH', title: 'Oral Rehydration, Blister Care & Medication Kit', meta: 'Custom Templates Ready' },
    ],
  },
  budget: {
    label: '10-Category Group Budget',
    icon: Wallet,
    headline: 'Per-Person & Whole-Group Cost Breakdown',
    description:
      'Ten live ECB currency-converted categories separate flights, rail, road, local transit, stays, meals, activities, permits, gear, and contingency.',
    rows: [
      { tag: 'VERIFIED FEE', title: 'Official Park Permits & Traveller-Locked Quotes', meta: 'Tagged: Verified' },
      { tag: 'ESTIMATED SPEND', title: 'Accommodation, Meals & Regional Rail/Road', meta: 'Per Person / Group Toggle' },
      { tag: 'ASSUMED BUFFER', title: 'Origin Airfare & 12% Emergency Contingency', meta: 'Editable Line Items' },
    ],
  },
};

export default function LandingPage() {
  const [quickQuery, setQuickQuery] = useState('');
  const [heroStageMode, setHeroStageMode] = useState('photo'); // 'photo' | 'map'
  const [activeArchetype, setActiveArchetype] = useState(0);
  const [activePillar, setActivePillar] = useState('dayPlans');
  const [discoverResult, setDiscoverResult] = useState(null);

  const { isAuthenticated, openAuthModal, pendingAiPlan, clearPendingAiPlan } = useAuthStore();
  const { displayCurrency, language, unitSystem, fxSource, fxAsOf } = useUiStore();
  const { t } = useTranslation();
  const { showToast } = useToast();
  const aiPlanOp = useAiOperation({ cooldownMs: 1500 });

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['landing-featured-destinations'],
    queryFn: async () => (await api.get('/destinations', { params: { limit: 8, page: 1 } })).data,
  });

  const featured = data?.items || [];
  const heroSpotlight = featured[0] || null;
  const heroCoords = heroSpotlight?.geoCoords?.coordinates;

  // Fetch full spotlight details so Hero route map & waypoints come from live backend catalog
  const spotlightDetailQuery = useQuery({
    queryKey: ['landing-spotlight-detail', heroSpotlight?.slug],
    queryFn: async () => (await api.get(`/destinations/${heroSpotlight.slug}`)).data,
    enabled: Boolean(heroSpotlight?.slug),
  });
  const spotlightDetail = spotlightDetailQuery.data || heroSpotlight;

  const executeDiscovery = async (payload) => {
    const queryToRun = String(payload?.queryText || quickQuery || '').trim();
    if (!queryToRun) {
      showToast('info', t('nav.explore'), 'Enter where and how you would like to travel first.');
      return;
    }

    if (!isAuthenticated) {
      openAuthModal({
        mode: 'register',
        reason: t('aiGuard.authRequiredReason'),
        redirectTo: '/',
        pendingAiPlan: {
          queryText: queryToRun,
          sourcePath: '/',
        },
      });
      return;
    }

    await aiPlanOp.run(
      async (signal) =>
        (
          await api.post(
            '/discover/plan',
            { ...payload, queryText: queryToRun, currencyCode: payload?.currencyCode || displayCurrency },
            { signal }
          )
        ).data,
      {
        label: queryToRun,
        onSuccess: (res) => {
          setDiscoverResult(res);
          clearPendingAiPlan();
        },
        onError: (err) => {
          if (err?.status === 401 || err?.code === 'AUTH_SESSION_EXPIRED') {
            openAuthModal({
              mode: 'login',
              reason: t('aiGuard.authRequiredReason'),
              redirectTo: '/',
              pendingAiPlan: { queryText: queryToRun, sourcePath: '/', createdAt: Date.now() },
            });
            return;
          }
          showToast('error', 'Discovery Unavailable', err?.recoveryHint || err?.message);
        },
      }
    );
  };

  const handleHeroSubmit = (e) => {
    e.preventDefault();
    executeDiscovery({ queryText: quickQuery.trim(), currencyCode: displayCurrency });
  };

  const handlePromptClick = (prompt) => {
    setQuickQuery(prompt);
    executeDiscovery({ queryText: prompt, currencyCode: displayCurrency });
  };

  const handleConfirmPendingPlan = () => {
    if (!pendingAiPlan?.queryText) return;
    setQuickQuery(pendingAiPlan.queryText);
    executeDiscovery({ queryText: pendingAiPlan.queryText, currencyCode: displayCurrency });
  };

  const selectedPillar = SAMPLE_PILLARS[activePillar];
  const hoveredArchetype = ARCHETYPE_ITEMS[activeArchetype] || ARCHETYPE_ITEMS[0];
  const spotlightMaxElev = spotlightDetail?.elevationRangeM?.max || null;
  const spotlightDays = spotlightDetail?.recommendedDaysRange;

  return (
    <div className="w-full">
      {/* 1. Asymmetric Editorial Hero + Live Catalog Spotlight */}
      <section className="relative overflow-hidden border-b border-theme-border bg-topo-grid">
        <div className="page-container py-12 sm:py-16 xl:py-20 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 xl:gap-16 items-center">
          <div className="lg:col-span-6 space-y-6 animate-slide-in">
            <h1 className="font-display font-extrabold text-4xl sm:text-5xl xl:text-[3.35rem] text-theme-text leading-[1.08] tracking-tight">
              {t('landing.heroTitle')}
            </h1>

            <p className="text-base sm:text-[17px] text-theme-subtle leading-relaxed max-w-2xl">
              {t('landing.heroSubtitle')}
            </p>

            <form
              onSubmit={handleHeroSubmit}
              className="flex flex-col sm:flex-row gap-2 bg-theme-elevated p-2 rounded-xl border border-theme-border shadow-md"
            >
              <div className="flex items-center gap-3 px-3 flex-1">
                <Search className="h-5 w-5 text-theme-accent shrink-0" />
                <input
                  type="text"
                  value={quickQuery}
                  onChange={(e) => setQuickQuery(e.target.value)}
                  placeholder={t('landing.searchPlaceholder')}
                  aria-label="Natural language trip intent"
                  className="w-full bg-transparent text-sm sm:text-[15px] text-theme-text outline-none placeholder:text-theme-subtle/75 py-2.5"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="submit"
                  icon={Sparkles}
                  size="lg"
                  loading={aiPlanOp.isRunning}
                  disabled={aiPlanOp.isRunning || aiPlanOp.isCoolingDown}
                >
                  {t('landing.planWithAi')}
                </Button>
                {aiPlanOp.isRunning && (
                  <Button
                    type="button"
                    variant="danger"
                    size="lg"
                    icon={Square}
                    onClick={aiPlanOp.stop}
                    aria-label={t('aiGuard.stopBtn')}
                  >
                    {t('aiGuard.stopBtn')}
                  </Button>
                )}
              </div>
            </form>

            {!isAuthenticated && (
              <p className="text-xs text-theme-subtle flex items-center gap-1.5">
                <CheckCircle2 size={13} className="text-theme-accent shrink-0" />
                <span>{t('landing.planAuthHint')}</span>
              </p>
            )}

            {/* Preserved Post-Login Confirmation Banner */}
            {isAuthenticated && pendingAiPlan?.queryText && (
              <div className="p-4 rounded-xl bg-theme-elevated border-2 border-theme-accent/55 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-theme-accent">
                    {t('aiGuard.continuePromptTitle')}
                  </p>
                  <p className="text-sm font-medium text-theme-text truncate">
                    &ldquo;{pendingAiPlan.queryText}&rdquo;
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button size="sm" variant="ghost" onClick={clearPendingAiPlan}>
                    {t('aiGuard.dismissPrompt')}
                  </Button>
                  <Button
                    size="sm"
                    icon={Sparkles}
                    loading={aiPlanOp.isRunning}
                    onClick={handleConfirmPendingPlan}
                  >
                    {t('aiGuard.continuePromptCta')}
                  </Button>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <span className="text-[11px] font-mono uppercase tracking-wider text-theme-subtle block">
                {t('landing.quickPromptsLabel')}
              </span>
              <div className="flex flex-wrap gap-2">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={aiPlanOp.isRunning}
                    onClick={() => handlePromptClick(prompt)}
                    className="text-left text-xs px-3 py-1.5 rounded-md bg-theme-elevated/90 border border-theme-border hover:border-theme-accent/65 text-theme-text/90 hover:text-theme-accent transition-colors cursor-pointer disabled:opacity-55"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-theme-border/60">
              <Link to="/explore">
                <Button variant="secondary" size="md" icon={Compass}>
                  {t('landing.browseCatalog')}
                  {data?.total ? ` (${data.total})` : ''}
                </Button>
              </Link>
              {!isAuthenticated ? (
                <button
                  type="button"
                  onClick={() => openAuthModal({ mode: 'register' })}
                  className="text-sm font-display font-semibold text-theme-accent hover:underline cursor-pointer"
                >
                  Create your free traveller account &rarr;
                </button>
              ) : (
                <Link to="/trips" className="text-sm font-display font-semibold text-theme-accent hover:underline">
                  Open My Trips &rarr;
                </Link>
              )}
            </div>
          </div>

          {/* Right Stage: Dynamic Catalog Spotlight Photo & Interactive Map Switcher */}
          <div className="lg:col-span-6 space-y-3 animate-fade-in">
            <div className="flex items-center justify-between gap-2 bg-theme-elevated border border-theme-border rounded-lg p-1.5">
              <div className="flex items-center gap-2 px-2.5 text-xs font-mono text-theme-subtle truncate">
                <MapPin size={13} className="text-theme-accent shrink-0" />
                {heroSpotlight ? (
                  <>
                    <span className="truncate font-semibold text-theme-text">
                      {heroSpotlight.name}, {localizePlaceLabel(heroSpotlight.country, language)}
                    </span>
                    {spotlightMaxElev > 0 && (
                      <span className="hidden sm:inline">
                        · Peak {formatElevation(spotlightMaxElev, unitSystem)}
                      </span>
                    )}
                  </>
                ) : (
                  <span>Loading featured destination…</span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setHeroStageMode('photo')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    heroStageMode === 'photo'
                      ? 'bg-theme-accent text-white'
                      : 'text-theme-subtle hover:text-theme-text'
                  }`}
                >
                  <ImageIcon size={13} />
                  <span>Destination Photo</span>
                </button>
                <button
                  type="button"
                  onClick={() => setHeroStageMode('map')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    heroStageMode === 'map'
                      ? 'bg-theme-accent text-white'
                      : 'text-theme-subtle hover:text-theme-text'
                  }`}
                >
                  <MapIcon size={13} />
                  <span>Route Map</span>
                </button>
              </div>
            </div>

            {isLoading && !heroSpotlight ? (
              <Skeleton className="aspect-[16/10] w-full rounded-xl" />
            ) : heroStageMode === 'photo' && heroSpotlight ? (
              <div className="photo-frame rounded-xl border border-theme-border shadow-md aspect-[16/10] bg-theme-surface">
                <img
                  src={getDestinationImage(heroSpotlight)}
                  alt={`${heroSpotlight.name}, ${localizePlaceLabel(heroSpotlight.country, language)}`}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/35 to-transparent p-5 flex flex-wrap items-end justify-between gap-3 text-white">
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-teal-300 block">
                      {(heroSpotlight.regionType || 'region').replace('_', ' ')}
                      {spotlightDays ? ` · ${spotlightDays.min}–${spotlightDays.max} Days` : ''}
                    </span>
                    <p className="font-display font-bold text-lg sm:text-xl">
                      {heroSpotlight.name}
                    </p>
                  </div>
                  <Link to={`/destinations/${heroSpotlight.slug}`}>
                    <Button size="sm" variant="secondary">
                      Inspect Region
                    </Button>
                  </Link>
                </div>
              </div>
            ) : heroSpotlight ? (
              <LeafletMap
                center={heroCoords ? [heroCoords[1], heroCoords[0]] : null}
                zoom={9}
                waypoints={spotlightDetail?.routeWaypoints || []}
                coverageNotice={`Catalog coordinates loaded for ${heroSpotlight.name}.`}
                heightClass="h-[360px] xl:h-[400px]"
              />
            ) : (
              <div className="aspect-[16/10] rounded-xl border border-theme-border bg-theme-surface flex items-center justify-center text-xs text-theme-subtle">
                Catalog spotlight unavailable right now.
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 text-xs font-mono">
              <div className="p-3 rounded-lg bg-theme-elevated border border-theme-border">
                <span className="text-theme-subtle block">Peak Elevation</span>
                <span className="font-bold text-theme-text text-sm mt-0.5 block">
                  {spotlightMaxElev ? formatElevation(spotlightMaxElev, unitSystem) : 'Unavailable'}
                </span>
              </div>
              <div className="p-3 rounded-lg bg-theme-elevated border border-theme-border">
                <span className="text-theme-subtle block">Catalog Access</span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400 text-sm mt-0.5 block">
                  {data?.total ? `${data.total} Verified Regions` : 'Public Atlas'}
                </span>
              </div>
              <div className="p-3 rounded-lg bg-theme-elevated border border-theme-border">
                <span className="text-theme-subtle block">Display Currency</span>
                <span className="font-bold text-theme-accent text-sm mt-0.5 block">
                  {displayCurrency} · {fxSource === 'external_api' && fxAsOf ? `ECB (${fxAsOf})` : 'Ref FX'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {(aiPlanOp.isRunning || discoverResult) && (
          <div className="page-container pb-12 animate-fade-in">
            <AiDiscoveryPanel
              discoveryResult={discoverResult}
              isLoading={aiPlanOp.isRunning}
              initialQuery={quickQuery}
              onStop={aiPlanOp.stop}
              onRefine={(payload) => executeDiscovery(payload)}
            />
          </div>
        )}
      </section>

      {/* 2. Browse by Landscape & Pace */}
      <section className="border-b border-theme-border bg-theme-surface/50">
        <div className="page-container py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 xl:gap-14 items-center">
          <div className="lg:col-span-5 space-y-4">
            <span className="text-xs font-mono uppercase tracking-[0.16em] text-theme-accent font-semibold block">
              Curated Geography
            </span>
            <h2 className="font-display font-bold text-3xl sm:text-4xl text-theme-text leading-tight">
              Browse Destinations by{' '}
              <span className="font-serif-accent italic font-semibold text-theme-accent">
                Landscape &amp; Pace
              </span>
            </h2>
            <p className="text-sm sm:text-base text-theme-subtle leading-relaxed">
              From high-altitude circuit treks to rail-linked heritage cities, each destination type
              triggers tailored packing categories, gateway transfers, and altitude advisories.
            </p>

            <div className="photo-frame rounded-xl border border-theme-border aspect-[16/10] shadow-sm mt-4">
              <img
                src={hoveredArchetype.photo}
                alt={hoveredArchetype.caption}
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 to-transparent px-4 py-3 text-white flex items-center justify-between text-xs">
                <span className="font-medium">{hoveredArchetype.caption}</span>
                <span className="font-mono text-teal-300">{hoveredArchetype.stat}</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 divide-y divide-theme-border border-y border-theme-border bg-theme-elevated rounded-xl px-4 sm:px-6">
            {ARCHETYPE_ITEMS.map((item, idx) => {
              const isFocused = activeArchetype === idx;
              return (
                <Link
                  key={item.key}
                  to={`/explore?regionType=${item.key}`}
                  onMouseEnter={() => setActiveArchetype(idx)}
                  onFocus={() => setActiveArchetype(idx)}
                  className="group py-5 flex items-start sm:items-center justify-between gap-4 transition-colors"
                >
                  <div className="flex items-start gap-4">
                    <span
                      className={`font-mono text-sm font-bold pt-0.5 ${
                        isFocused ? 'text-theme-accent' : 'text-theme-subtle'
                      }`}
                    >
                      {item.index}
                    </span>
                    <div className="space-y-1">
                      <h3
                        className={`font-display font-bold text-lg transition-colors ${
                          isFocused ? 'text-theme-accent' : 'text-theme-text group-hover:text-theme-accent'
                        }`}
                      >
                        {item.title}
                      </h3>
                      <p className="text-sm text-theme-subtle max-w-xl">{item.subtitle}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="hidden md:inline font-mono text-xs text-theme-subtle bg-theme-surface px-2.5 py-1 rounded border border-theme-border">
                      {item.stat}
                    </span>
                    <ArrowRight
                      size={16}
                      className="text-theme-subtle group-hover:text-theme-accent group-hover:translate-x-1 transition-all"
                    />
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* 3. Live Featured Destinations (Open Catalog Browsing) */}
      <section className="page-container py-14 lg:py-20 space-y-8">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <span className="text-xs font-mono uppercase tracking-[0.16em] text-theme-accent font-semibold">
              Public Destination Atlas
            </span>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-theme-text mt-1">
              {t('landing.curatedRegionsTitle')}
            </h2>
            <p className="text-sm sm:text-base text-theme-subtle mt-1">
              {t('landing.curatedRegionsSubtitle')} · Daily baselines shown in{' '}
              <span className="font-mono font-bold text-theme-text">{displayCurrency}</span> · Tune
              currency, language &amp; units in Settings.
            </p>
          </div>
          <Link to="/explore">
            <Button variant="secondary" size="md" icon={Layers}>
              Open Full Explorer
            </Button>
          </Link>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-6">
            {[1, 2, 3, 4].map((i) => (
              <CardSkeleton key={i} />
            ))}
          </div>
        ) : isError ? (
          <ErrorState
            message={error?.message}
            recoveryHint={error?.recoveryHint}
            onRetry={() => refetch()}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-6 stagger-grid">
            {featured.map((dest) => {
              const costs = normalizeDailyCosts(dest.baselineDailyCosts);
              const convertedDaily = convertReferenceCurrency(
                costs.budget,
                costs.currencyCode,
                displayCurrency
              );
              const localizedCountry = localizePlaceLabel(dest.country, language);
              return (
                <Link
                  key={dest.id}
                  to={`/destinations/${dest.slug}`}
                  className="group block bg-theme-elevated border border-theme-border rounded-xl overflow-hidden card-interactive hover:border-theme-accent/55 flex flex-col justify-between"
                >
                  <div>
                    <div className="photo-frame aspect-[16/10] w-full">
                      <img
                        src={getDestinationImage(dest)}
                        alt={`${dest.name}, ${localizedCountry}`}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute top-3 left-3">
                        <span className="px-2.5 py-1 rounded bg-slate-950/75 backdrop-blur-xs text-white font-mono text-[11px] font-semibold uppercase tracking-wide">
                          {dest.regionType.replace('_', ' ')}
                        </span>
                      </div>
                      <div className="absolute top-3 right-3">
                        <span className="px-2 py-1 rounded bg-white/90 text-slate-900 font-mono text-[10px] font-bold uppercase">
                          {dest.difficultyLevel}
                        </span>
                      </div>
                    </div>

                    <div className="p-5 space-y-2.5">
                      <div>
                        <h3 className="font-display font-bold text-lg text-theme-text group-hover:text-theme-accent transition-colors">
                          {dest.name}
                        </h3>
                        <p className="text-xs text-theme-subtle flex items-center gap-1.5 mt-0.5">
                          <MapPin size={12} className="text-theme-accent shrink-0" />
                          <span className="truncate">{localizedCountry}</span>
                          {dest.elevationRangeM?.max > 0 && (
                            <span className="font-mono shrink-0">
                              · {formatElevation(dest.elevationRangeM.max, unitSystem)}
                            </span>
                          )}
                        </p>
                      </div>
                      <p className="text-sm text-theme-text/85 line-clamp-2 leading-relaxed">
                        {dest.summary}
                      </p>
                    </div>
                  </div>

                  <div className="px-5 py-3.5 bg-theme-surface/55 border-t border-theme-border/80 flex items-center justify-between text-xs">
                    <span className="text-theme-subtle">
                      From{' '}
                      <strong className="font-mono text-sm text-theme-text">
                        {formatMoney(convertedDaily, displayCurrency, language)}
                      </strong>
                      /day
                    </span>
                    <span className="font-display font-semibold text-theme-accent inline-flex items-center gap-1">
                      Inspect
                      <ArrowRight size={13} className="group-hover:translate-x-0.5 transition-transform" />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Illustrative Trip Plan Structure */}
      <section className="border-t border-theme-border bg-theme-surface/45">
        <div className="page-container py-14 lg:py-20 space-y-8">
          <div className="max-w-3xl space-y-2">
            <span className="text-xs font-mono uppercase tracking-[0.16em] text-theme-accent font-semibold">
              What Your Traveller Account Unlocks
            </span>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-theme-text">
              Inside Every Saved Trip Plan
            </h2>
            <p className="text-sm sm:text-base text-theme-subtle leading-relaxed">
              Structured sections you can edit directly, refresh one day at a time, and track down
              to verified permit fees vs estimates.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-4 space-y-2">
              {Object.entries(SAMPLE_PILLARS).map(([key, item]) => {
                const active = activePillar === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActivePillar(key)}
                    className={`w-full text-left p-4 rounded-xl border flex items-center gap-3.5 transition-all cursor-pointer ${
                      active
                        ? 'bg-theme-elevated border-theme-accent shadow-xs'
                        : 'bg-theme-bg/75 border-theme-border hover:border-theme-accent/45'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        active ? 'bg-theme-accent text-white' : 'bg-theme-surface text-theme-accent'
                      }`}
                    >
                      <item.icon size={17} />
                    </div>
                    <div>
                      <p className="font-display font-bold text-sm text-theme-text">{item.label}</p>
                      <p className="text-xs text-theme-subtle line-clamp-1">{item.headline}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            <Card className="lg:col-span-8 animate-fade-in">
              <CardHeader>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <CardTitle>{selectedPillar.headline}</CardTitle>
                  <Badge variant="neutral">Illustrative Example</Badge>
                </div>
                <CardDescription>{selectedPillar.description}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {selectedPillar.rows.map((row) => (
                  <div
                    key={row.title}
                    className="p-4 rounded-lg bg-theme-bg border border-theme-border flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-1">
                      <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-theme-accent block">
                        {row.tag}
                      </span>
                      <p className="font-semibold text-sm sm:text-[15px] text-theme-text">{row.title}</p>
                    </div>
                    <span className="font-mono text-xs text-theme-subtle bg-theme-surface px-2.5 py-1 rounded border border-theme-border shrink-0">
                      {row.meta}
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* 5. Built for Real Travel Conditions */}
      <section className="page-container py-14 lg:py-20 space-y-8">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <span className="text-xs font-mono uppercase tracking-[0.16em] text-theme-accent font-semibold">
              How Planning Works
            </span>
            <h2 className="font-display font-bold text-2xl sm:text-3xl text-theme-text mt-1">
              From Natural Request to Checked Itinerary
            </h2>
          </div>
          <span className="text-xs font-mono text-theme-subtle flex items-center gap-1.5">
            <ShieldCheck size={14} className="text-theme-accent" />
            Exclusion &amp; Budget Rules Checked Automatically
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 border border-theme-border rounded-xl divide-y md:divide-y-0 md:divide-x divide-theme-border bg-theme-elevated overflow-hidden">
          {[
            {
              step: '01',
              title: 'Understand Your Style',
              body: 'Adapts distances, rest windows, accommodation style, and accessibility notes for solo backpackers, families, couples, or seniors.',
            },
            {
              step: '02',
              title: 'Explainable Matching',
              body: 'Scores destinations across interests, budget alignment, ideal weather seasons, and realistic trip duration.',
            },
            {
              step: '03',
              title: 'Weather & Local Essentials',
              body: 'Checks OpenWeatherMap forecasts alongside nearby hospitals, water refills, rail hubs, and stays via OpenStreetMap.',
            },
            {
              step: '04',
              title: 'Budget & Exclusion Safeguards',
              body: 'Keeps verified permit fees distinct from estimates and removes destinations or stops that conflict with your hard exclusions.',
            },
          ].map((item) => (
            <div key={item.step} className="p-6 sm:p-7 space-y-3">
              <span className="font-mono font-bold text-base text-theme-accent block">{item.step}</span>
              <h3 className="font-display font-bold text-lg text-theme-text">{item.title}</h3>
              <p className="text-sm text-theme-subtle leading-relaxed">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 6. Departure CTA */}
      <section className="page-container pb-6">
        <div className="rounded-xl border border-theme-border bg-theme-elevated p-8 sm:p-12 flex flex-col lg:flex-row lg:items-center justify-between gap-8 shadow-sm">
          <div className="space-y-3 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-theme-accent font-semibold">
              <CheckCircle2 size={14} />
              <span>Free Destination Atlas · Free Traveller Accounts</span>
            </div>
            <h2 className="font-display font-extrabold text-2xl sm:text-4xl text-theme-text leading-tight">
              Ready to plan your next journey with verified preparation?
            </h2>
            <p className="text-sm sm:text-base text-theme-subtle">
              Browse every region freely, then create a free traveller account to build AI trip plans,
              save custom map markers, customize your packing checklist, and manage group budgets.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <Link to="/explore">
              <Button size="lg" variant="secondary" icon={Compass}>
                Browse Destinations
              </Button>
            </Link>
            {!isAuthenticated ? (
              <Button size="lg" icon={ArrowRight} onClick={() => openAuthModal({ mode: 'register' })}>
                Create Your Free Traveller Account
              </Button>
            ) : (
              <Link to="/trips">
                <Button size="lg" icon={ArrowRight}>
                  Open My Trips
                </Button>
              </Link>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
