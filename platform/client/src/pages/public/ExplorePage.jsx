import React, { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CheckCircle2,
  CheckSquare,
  Compass,
  Dices,
  GitCompare,
  Lock,
  MapPin,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../utils/api';
import { useAiOperation } from '../../utils/useAiOperation';
import { getDestinationImage } from '../../utils/destinationMedia';
import {
  SUPPORTED_CURRENCIES,
  convertReferenceCurrency,
  formatElevation,
  formatMoney,
  formatTemperatureRange,
  normalizeDailyCosts,
} from '../../utils/formatters';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { useTranslation } from '../../i18n';
import { localizePlaceLabel } from '../../i18n/placeNames';
import { useToast } from '../../components/ui/ToastProvider';
import { TRAVELER_PROFILES } from '../../utils/travelerProfiles';
import { AiDiscoveryPanel } from '../../components/discover/AiDiscoveryPanel';
import {
  Badge,
  Button,
  CardSkeleton,
  ErrorState,
  Input,
  Modal,
  Select,
} from '../../components/primitives';

const INTEREST_OPTIONS = [
  'trekking',
  'mountains',
  'backpacking',
  'heritage',
  'culture',
  'cuisine',
  'nature',
  'beaches',
  'photography',
  'quiet',
  'adventure',
  'architecture',
];

const EXCLUSION_OPTIONS = ['nightlife', 'crowded_resorts', 'strenuous', 'high_altitude'];

export default function ExplorePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialQuery = searchParams.get('q') || '';

  const {
    user,
    isAuthenticated,
    openAuthModal,
    pendingAiPlan,
    setPendingAiPlan,
    clearPendingAiPlan,
  } = useAuthStore();
  const { displayCurrency, language, unitSystem } = useUiStore();
  const { t } = useTranslation();
  const { showToast } = useToast();
  const navigate = useNavigate();

  // Derive URL-backed catalog filters directly from searchParams so Navbar/Footer clicks always update cleanly
  const searchText = searchParams.get('q') || '';
  const regionType = searchParams.get('regionType') || '';
  const setSearchText = (val) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (val) next.set('q', val);
      else next.delete('q');
      return next;
    }, { replace: true });
  };
  const setRegionType = (val) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (val) next.set('regionType', val);
      else next.delete('regionType');
      return next;
    }, { replace: true });
  };

  const [difficulty, setDifficulty] = useState('');
  const [seasonFilter, setSeasonFilter] = useState('');
  const [sortBy, setSortBy] = useState('match');

  // Hybrid recommendation & AI discovery input state
  const [nlQuery, setNlQuery] = useState(initialQuery);
  const [selectedInterests, setSelectedInterests] = useState([]);
  const [selectedExclusions, setSelectedExclusions] = useState([]);
  const [budgetTier, setBudgetTier] = useState('budget');
  const [maxBudget, setMaxBudget] = useState('');
  const [currencyCode, setCurrencyCode] = useState(user?.preferredCurrency || displayCurrency || 'USD');
  const [durationDays, setDurationDays] = useState(10);
  const [targetSeason, setTargetSeason] = useState('october');
  const [travelerType, setTravelerType] = useState('solo_backpacker');
  const [groupSize, setGroupSize] = useState(1);

  // Compare & Surprise & Trip creation modals
  const [compareIds, setCompareIds] = useState([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [surpriseModalOpen, setSurpriseModalOpen] = useState(false);
  const [tripTargetDest, setTripTargetDest] = useState(null);
  const [tripOrigin, setTripOrigin] = useState(user?.homeOrigin || '');
  const [tripBudgetCap, setTripBudgetCap] = useState('');

  const catalogQuery = useQuery({
    queryKey: ['destinations', searchText, regionType, difficulty, seasonFilter],
    queryFn: async () =>
      (
        await api.get('/destinations', {
          params: {
            q: searchText.trim() || undefined,
            regionType: regionType || undefined,
            difficulty: difficulty || undefined,
            season: seasonFilter.trim() || undefined,
            limit: 40,
          },
        })
      ).data,
  });

  const [rankResult, setRankResult] = useState(null);
  const [discoveryResult, setDiscoveryResult] = useState(null);

  const aiRankOp = useAiOperation({ cooldownMs: 1500 });
  const aiDiscoverOp = useAiOperation({ cooldownMs: 1500 });

  const runAiRanking = (overrideQuery) => {
    const queryPayload = (overrideQuery ?? nlQuery.trim()) || undefined;
    if (!isAuthenticated) {
      const pendingPlan = {
        queryText: queryPayload || '',
        sourcePath: '/explore',
        action: 'rank',
      };
      setPendingAiPlan(pendingPlan);
      openAuthModal({
        mode: 'register',
        reason: t('aiGuard.authRequiredReason'),
        redirectTo: '/explore',
        pendingAiPlan: pendingPlan,
      });
      return;
    }

    aiRankOp.run(
      async (signal) =>
        (
          await api.post(
            '/recommendations',
            {
              queryText: queryPayload,
              interests: selectedInterests.length > 0 ? selectedInterests : undefined,
              exclusions: selectedExclusions.length > 0 ? selectedExclusions : undefined,
              budgetTier,
              maxBudget: maxBudget ? Number(maxBudget) : undefined,
              currencyCode,
              durationDays: Number(durationDays) || 7,
              targetSeason: targetSeason.trim() || undefined,
              travelerType,
              groupSize: Number(groupSize) || 1,
              limit: 8,
            },
            { signal }
          )
        ).data,
      {
        label: queryPayload || 'Personalized matching',
        onSuccess: (result) => {
          setRankResult(result);
          clearPendingAiPlan();
        },
        onError: (err) => {
          if (err.code === 'AUTH_SESSION_EXPIRED' || err.status === 401) {
            openAuthModal({
              mode: 'login',
              reason: t('aiGuard.authRequiredReason'),
              redirectTo: '/explore',
            });
          }
          showToast('error', 'Recommendation Error', err.recoveryHint || err.message);
        },
      }
    );
  };

  const runAiDiscover = (overridePayload = {}) => {
    const resolvedQuery =
      (overridePayload?.queryText ?? (nlQuery.trim() || searchText.trim())) || '';

    if (!isAuthenticated) {
      const pendingPlan = {
        queryText: resolvedQuery,
        sourcePath: '/explore',
        action: 'discover',
      };
      setPendingAiPlan(pendingPlan);
      openAuthModal({
        mode: 'register',
        reason: t('aiGuard.authRequiredReason'),
        redirectTo: '/explore',
        pendingAiPlan: pendingPlan,
      });
      return;
    }

    aiDiscoverOp.run(
      async (signal) =>
        (
          await api.post(
            '/discover/plan',
            {
              queryText: resolvedQuery || undefined,
              homeOrigin: overridePayload?.homeOrigin ?? undefined,
              targetSeason: overridePayload?.targetSeason ?? (targetSeason.trim() || undefined),
              maxBudget: overridePayload?.maxBudget ?? (maxBudget ? Number(maxBudget) : undefined),
              budgetTier,
              currencyCode: overridePayload?.currencyCode ?? currencyCode,
              durationDays: Number(durationDays) || 7,
              travelerType: overridePayload?.travelerType ?? travelerType,
              groupSize: Number(groupSize) || 1,
              interests: selectedInterests.length > 0 ? selectedInterests : undefined,
              exclusions: selectedExclusions.length > 0 ? selectedExclusions : undefined,
              limit: 8,
            },
            { signal }
          )
        ).data,
      {
        label: resolvedQuery || 'AI discovery',
        onSuccess: (result) => {
          setDiscoveryResult(result);
          clearPendingAiPlan();
        },
        onError: (err) => {
          if (err.code === 'AUTH_SESSION_EXPIRED' || err.status === 401) {
            openAuthModal({
              mode: 'login',
              reason: t('aiGuard.authRequiredReason'),
              redirectTo: '/explore',
            });
          }
          showToast('error', 'AI Discovery Error', err.recoveryHint || err.message);
        },
      }
    );
  };

  const compareMutation = useMutation({
    mutationFn: async (ids) =>
      (await api.post('/destinations/compare', { destinationIds: ids, currencyCode })).data,
    onSuccess: () => setCompareOpen(true),
    onError: (err) => {
      if (err.code === 'QUOTA_GUEST_EXCEEDED') {
        openAuthModal({ mode: 'register', reason: err.message, redirectTo: '/explore' });
      }
      showToast('error', 'Compare Failed', err.recoveryHint || err.message);
    },
  });

  const surpriseMutation = useMutation({
    mutationFn: async () => (await api.get('/destinations/surprise')).data,
    onSuccess: () => setSurpriseModalOpen(true),
    onError: (err) => showToast('error', 'Surprise Me Failed', err.message),
  });

  const createTripMutation = useMutation({
    mutationFn: async (dest) =>
      (
        await api.post('/trips', {
          destId: dest.slug,
          originLocation: tripOrigin.trim(),
          durationDays: Number(durationDays) || 7,
          currencyCode,
          budgetLimit: tripBudgetCap ? Number(tripBudgetCap) : undefined,
          budgetTier,
          travelStyle: 'balanced',
          travelerType,
          groupSize: Number(groupSize) || 1,
        })
      ).data,
    onSuccess: (trip) => {
      setTripTargetDest(null);
      showToast('success', 'Trip Created', 'Opening your Trip Planner.');
      navigate(`/trips/${trip.id}`);
    },
    onError: (err) => showToast('error', 'Could not create trip', err.recoveryHint || err.message),
  });

  const toggleTag = (list, setter, item) => {
    setter(list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  };

  const toggleCompare = (destId) => {
    setCompareIds((prev) => {
      if (prev.includes(destId)) return prev.filter((id) => id !== destId);
      if (prev.length >= 3) {
        showToast('warning', 'Maximum 3 Destinations', 'Remove one selection before adding another.');
        return prev;
      }
      return [...prev, destId];
    });
  };

  const handleStartPlanning = (dest) => {
    if (!isAuthenticated) {
      openAuthModal({
        mode: 'register',
        reason: `Create a free traveller account to build and save your ${dest.name} trip plan.`,
        redirectTo: `/destinations/${dest.slug}`,
      });
      return;
    }
    setTripTargetDest(dest);
  };

  const recommendations = useMemo(
    () => rankResult?.rankedDestinations || [],
    [rankResult?.rankedDestinations]
  );
  const catalogItems = useMemo(() => {
    const raw = [...(catalogQuery.data?.items || [])];
    if (sortBy === 'budget_asc') {
      raw.sort((a, b) => {
        const ca = normalizeDailyCosts(a.baselineDailyCosts).budget || 0;
        const cb = normalizeDailyCosts(b.baselineDailyCosts).budget || 0;
        return ca - cb;
      });
    } else if (sortBy === 'budget_desc') {
      raw.sort((a, b) => {
        const ca = normalizeDailyCosts(a.baselineDailyCosts).budget || 0;
        const cb = normalizeDailyCosts(b.baselineDailyCosts).budget || 0;
        return cb - ca;
      });
    } else if (sortBy === 'days') {
      raw.sort((a, b) => (a.recommendedDaysRange?.min || 5) - (b.recommendedDaysRange?.min || 5));
    }
    return raw;
  }, [catalogQuery.data?.items, sortBy]);

  const activeSelectionNames = useMemo(
    () =>
      compareIds.map(
        (id) =>
          catalogItems.find((d) => d.id === id)?.name ||
          recommendations.find((r) => r.destination.id === id)?.destination.name ||
          id
      ),
    [compareIds, catalogItems, recommendations]
  );

  return (
    <div className="page-container py-8 sm:py-10 space-y-8">
      {/* Header Bar */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-theme-border">
        <div className="space-y-1">
          <span className="text-xs font-mono uppercase tracking-[0.16em] text-theme-accent font-semibold">
            Travel Discovery
          </span>
          <h1 className="font-display font-extrabold text-3xl sm:text-4xl text-theme-text">
            {t('explore.title')}
          </h1>
          <p className="text-sm sm:text-base text-theme-subtle max-w-2xl">
            {t('explore.subtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {!isAuthenticated && (
            <Badge variant="neutral">
              <Lock size={12} />
              <span>{t('aiGuard.authRequiredBadge')}</span>
            </Badge>
          )}
          {aiDiscoverOp.isRunning && (
            <Button
              variant="secondary"
              size="md"
              icon={Square}
              onClick={aiDiscoverOp.stop}
              className="border-rose-500/40 text-rose-600 dark:text-rose-400"
            >
              {t('aiGuard.stopGeneration')}
            </Button>
          )}
          <Button
            variant="primary"
            size="md"
            icon={Sparkles}
            loading={aiDiscoverOp.isRunning}
            disabled={aiDiscoverOp.isRunning || aiDiscoverOp.isCoolingDown}
            onClick={() => runAiDiscover()}
          >
            {t('explore.aiDiscoverBtn')}
          </Button>
          <Button
            variant="secondary"
            size="md"
            icon={Dices}
            loading={surpriseMutation.isPending}
            onClick={() => surpriseMutation.mutate()}
          >
            Surprise Me
          </Button>
        </div>
      </div>

      {regionType === 'trek_corridor' && (
        <div className="rounded-xl border border-theme-accent/40 bg-theme-accent-soft px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display font-bold text-base text-theme-text">
              {t('explore.treksBannerTitle')}
            </h2>
            <p className="text-xs sm:text-sm text-theme-subtle mt-0.5">
              {t('explore.treksBannerDesc')}
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setRegionType('')}>
            {t('explore.allRegions')}
          </Button>
        </div>
      )}

      {/* 2-Column Asymmetric Discovery Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Sticky AI & Preference Control Rail */}
        <aside className="lg:col-span-4 xl:col-span-3 lg:sticky lg:top-24 bg-theme-elevated border border-theme-border rounded-xl p-5 sm:p-6 space-y-5 shadow-xs">
          <div className="space-y-1 pb-3 border-b border-theme-border/70">
            <div className="flex items-center gap-2 text-theme-accent font-display font-bold text-base">
              <Sparkles size={16} />
              <span>AI + Hybrid ML Matcher</span>
            </div>
            <p className="text-xs text-theme-subtle">
              40% Interests · 25% Budget · 20% Season · 15% Pace
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-theme-subtle block">
              Natural Language Intent
            </label>
            <textarea
              rows={3}
              value={nlQuery}
              onChange={(e) => setNlQuery(e.target.value)}
              placeholder="e.g., 14-day Nepal trek in Oct under $1800 avoiding nightlife"
              className="w-full bg-theme-bg border border-theme-border rounded-lg px-3.5 py-2.5 text-sm text-theme-text outline-none focus:border-theme-accent resize-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <span className="text-[11px] font-semibold text-theme-subtle block mb-1">
                {t('preferences.travelerType')}
              </span>
              <Select
                size="sm"
                ariaLabel={t('preferences.travelerType')}
                value={travelerType}
                options={TRAVELER_PROFILES.map((tp) => ({
                  value: tp,
                  label: t(`travelerTypes.${tp}`, tp.replace('_', ' ')),
                }))}
                onChange={setTravelerType}
              />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-theme-subtle block mb-1">Tier</span>
              <Select
                size="sm"
                ariaLabel="Budget Tier"
                value={budgetTier}
                options={[
                  { value: 'budget', label: 'Budget / Backpacker' },
                  { value: 'moderate', label: 'Moderate' },
                  { value: 'comfort', label: 'Comfort' },
                  { value: 'luxury', label: 'Premium / Luxury' },
                ]}
                onChange={setBudgetTier}
              />
            </div>
            <div>
              <span className="text-[11px] font-semibold text-theme-subtle block mb-1">Currency</span>
              <Select
                size="sm"
                ariaLabel="Currency"
                value={currencyCode}
                options={SUPPORTED_CURRENCIES.map((c) => ({ value: c, label: c }))}
                onChange={setCurrencyCode}
              />
            </div>
            <Input
              label="Max Budget"
              type="number"
              min="1"
              placeholder="Optional"
              value={maxBudget}
              onChange={(e) => setMaxBudget(e.target.value)}
            />
            <Input
              label="Days"
              type="number"
              min="1"
              max="30"
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
            />
            <Input
              label={t('preferences.groupSize')}
              type="number"
              min="1"
              max="20"
              value={groupSize}
              onChange={(e) => setGroupSize(e.target.value)}
            />
            <Input
              label="Month / Season"
              placeholder="october, jan..."
              value={targetSeason}
              onChange={(e) => setTargetSeason(e.target.value)}
            />
          </div>

          <div className="space-y-2 pt-2 border-t border-theme-border/60">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-theme-subtle block">
              Interests
            </span>
            <div className="flex flex-wrap gap-1.5">
              {INTEREST_OPTIONS.map((tag) => {
                const active = selectedInterests.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(selectedInterests, setSelectedInterests, tag)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold border cursor-pointer capitalize ${
                      active
                        ? 'bg-theme-accent text-white border-theme-accent'
                        : 'bg-theme-bg text-theme-subtle border-theme-border hover:text-theme-text'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-theme-border/60">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-theme-subtle block">
              Hard Exclusions
            </span>
            <div className="flex flex-wrap gap-1.5">
              {EXCLUSION_OPTIONS.map((tag) => {
                const active = selectedExclusions.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(selectedExclusions, setSelectedExclusions, tag)}
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold border cursor-pointer capitalize ${
                      active
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-theme-bg text-theme-subtle border-theme-border hover:text-theme-text'
                    }`}
                  >
                    Avoid: {tag.replace('_', ' ')}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <Button
              className="w-full"
              size="md"
              icon={Sparkles}
              loading={aiDiscoverOp.isRunning}
              disabled={aiDiscoverOp.isRunning || aiDiscoverOp.isCoolingDown}
              onClick={() => runAiDiscover()}
            >
              {t('explore.aiDiscoverBtn')}
            </Button>
            {aiDiscoverOp.isRunning && (
              <Button
                className="w-full border-rose-500/40 text-rose-600 dark:text-rose-400"
                variant="secondary"
                size="sm"
                icon={Square}
                onClick={aiDiscoverOp.stop}
              >
                {t('aiGuard.stopGeneration')}
              </Button>
            )}
            <Button
              className="w-full"
              variant="secondary"
              size="md"
              icon={Compass}
              loading={aiRankOp.isRunning}
              disabled={aiRankOp.isRunning || aiRankOp.isCoolingDown}
              onClick={() => runAiRanking()}
            >
              Run Personalized Ranking
            </Button>
            {aiRankOp.isRunning && (
              <Button
                className="w-full border-rose-500/40 text-rose-600 dark:text-rose-400"
                variant="secondary"
                size="sm"
                icon={Square}
                onClick={aiRankOp.stop}
              >
                {t('aiGuard.stopGeneration')}
              </Button>
            )}
          </div>
        </aside>

        {/* Right Discovery Stream */}
        <div className="lg:col-span-8 xl:col-span-9 space-y-10 min-w-0">
          {isAuthenticated && pendingAiPlan && (
            <div className="rounded-xl border border-theme-accent/45 bg-theme-accent-soft p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <CheckCircle2 size={18} className="text-theme-accent shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-theme-text">
                    {t('aiGuard.resumeBannerTitle')}
                  </p>
                  <p className="text-xs text-theme-subtle mt-0.5">
                    {pendingAiPlan.queryText || 'Custom travel filter matching'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  icon={Sparkles}
                  loading={aiDiscoverOp.isRunning || aiRankOp.isRunning}
                  disabled={
                    aiDiscoverOp.isRunning ||
                    aiDiscoverOp.isCoolingDown ||
                    aiRankOp.isRunning ||
                    aiRankOp.isCoolingDown
                  }
                  onClick={() => {
                    if (pendingAiPlan.queryText) {
                      setNlQuery(pendingAiPlan.queryText);
                    }
                    if (pendingAiPlan.action === 'rank') {
                      runAiRanking(pendingAiPlan.queryText);
                    } else {
                      runAiDiscover({ queryText: pendingAiPlan.queryText });
                    }
                  }}
                >
                  {t('aiGuard.resumeConfirmBtn')}
                </Button>
                <Button size="sm" variant="ghost" onClick={clearPendingAiPlan}>
                  {t('aiGuard.resumeDismissBtn')}
                </Button>
              </div>
            </div>
          )}

          {(aiDiscoverOp.isRunning || discoveryResult) && (
            <AiDiscoveryPanel
              discoveryResult={discoveryResult}
              isLoading={aiDiscoverOp.isRunning}
              initialQuery={nlQuery.trim() || searchText.trim()}
              onRefine={(payload) => runAiDiscover(payload)}
              onStop={aiDiscoverOp.stop}
            />
          )}
          {/* Explainable Recommendations */}
          {rankResult && (
            <section className="space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h2 className="font-display font-bold text-xl sm:text-2xl text-theme-text">
                  Personalized Matches ({recommendations.length})
                </h2>
                {rankResult.relaxedConstraintsApplied && (
                  <Badge variant="estimated">Exclusions relaxed to surface closest options</Badge>
                )}
              </div>

              <div className="space-y-4">
                {recommendations.map((item) => {
                  const dest = item.destination;
                  const isSelected = compareIds.includes(dest.id);
                  const sb = item.scoreBreakdown;
                  return (
                    <div
                      key={dest.id}
                      className="bg-theme-elevated border border-theme-accent/40 rounded-xl overflow-hidden shadow-xs flex flex-col md:flex-row"
                    >
                      <div className="photo-frame md:w-64 lg:w-72 shrink-0 aspect-[16/10] md:aspect-auto">
                        <img
                          src={getDestinationImage(dest)}
                          alt={dest.name}
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute top-3 left-3">
                          <span className="px-2.5 py-1 rounded bg-theme-accent text-white font-mono text-xs font-bold shadow-xs">
                            {Math.round(item.totalScore * 100)}% Match
                          </span>
                        </div>
                      </div>

                      <div className="p-5 sm:p-6 flex-1 space-y-4 flex flex-col justify-between">
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h3 className="font-display font-bold text-xl text-theme-text">
                                {dest.name}
                              </h3>
                              <p className="text-xs text-theme-subtle mt-0.5">
                                {localizePlaceLabel(dest.country, language)} · Est. ground spend{' '}
                                <span className="font-mono font-bold text-theme-text">
                                  {formatMoney(item.estimatedGroundTotal, item.currencyCode, language)}
                                </span>
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => toggleCompare(dest.id)}
                              className={`px-3 py-1.5 rounded-md text-xs font-semibold border cursor-pointer flex items-center gap-1.5 shrink-0 ${
                                isSelected
                                  ? 'bg-theme-accent text-white border-theme-accent'
                                  : 'bg-theme-bg text-theme-subtle border-theme-border hover:text-theme-text'
                              }`}
                            >
                              <CheckSquare size={13} />
                              <span>{isSelected ? 'Selected' : 'Compare'}</span>
                            </button>
                          </div>

                          <p className="text-sm text-theme-text/90 bg-theme-bg border border-theme-border rounded-lg p-3 leading-relaxed">
                            <span className="font-semibold text-theme-accent">Why matched: </span>
                            {item.explanation}
                          </p>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                            {[
                              ['Interest', sb.interestAlignment],
                              ['Budget', sb.budgetCompatibility],
                              ['Season', sb.seasonalityFit],
                              ['Pace', sb.durationPaceFit],
                            ].map(([lbl, val]) => (
                              <div key={lbl} className="bg-theme-bg rounded-md p-2.5 border border-theme-border/70">
                                <div className="flex justify-between text-theme-subtle">
                                  <span>{lbl}</span>
                                  <span className="font-mono font-bold text-theme-text">
                                    {Math.round((val || 0) * 100)}%
                                  </span>
                                </div>
                                <div className="h-1.5 bg-theme-border rounded-full mt-1.5 overflow-hidden">
                                  <div
                                    className="h-full bg-theme-accent rounded-full"
                                    style={{ width: `${Math.round((val || 0) * 100)}%` }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-theme-border/60">
                          <Link to={`/destinations/${dest.slug}`}>
                            <Button variant="secondary" size="sm">
                              Inspect Dossier &amp; Map
                            </Button>
                          </Link>
                          <Button size="sm" icon={Plus} onClick={() => handleStartPlanning(dest)}>
                            Build Trip Plan
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Full Catalog Filter Bar & Grid */}
          <section className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h2 className="font-display font-bold text-xl sm:text-2xl text-theme-text flex items-center gap-2">
                <SlidersHorizontal size={18} className="text-theme-accent" />
                <span>Curated Catalog ({catalogQuery.data?.total ?? '...'})</span>
              </h2>
              {(searchText || regionType || difficulty || seasonFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchText('');
                    setRegionType('');
                    setDifficulty('');
                    setSeasonFilter('');
                  }}
                  className="text-xs font-semibold text-theme-accent hover:underline cursor-pointer self-start"
                >
                  Clear Catalog Filters
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3 bg-theme-elevated p-4 rounded-xl border border-theme-border">
              <div className="relative">
                <Search className="h-4 w-4 text-theme-subtle absolute left-3 top-3" />
                <input
                  type="text"
                  placeholder={t('explore.searchPlaceholder')}
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  className="w-full bg-theme-bg border border-theme-border rounded-lg pl-9 pr-3 py-2 text-sm text-theme-text outline-none focus:border-theme-accent"
                />
              </div>
              <Select
                ariaLabel="Filter by region type"
                value={regionType}
                options={[
                  { value: '', label: t('explore.allRegions') },
                  { value: 'trek_corridor', label: 'Trek Corridors' },
                  { value: 'region', label: 'Regions & Valleys' },
                  { value: 'city', label: 'Heritage Cities' },
                  { value: 'island', label: 'Islands & Coasts' },
                ]}
                onChange={setRegionType}
              />
              <Select
                ariaLabel="Filter by difficulty"
                value={difficulty}
                options={[
                  { value: '', label: 'All Difficulty Levels' },
                  { value: 'easy', label: 'Easy' },
                  { value: 'moderate', label: 'Moderate' },
                  { value: 'challenging', label: 'Challenging' },
                  { value: 'strenuous', label: 'Strenuous' },
                ]}
                onChange={setDifficulty}
              />
              <input
                type="text"
                placeholder="Season (e.g. october)"
                value={seasonFilter}
                onChange={(e) => setSeasonFilter(e.target.value)}
                className="bg-theme-bg border border-theme-border rounded-lg px-3 py-2 text-sm text-theme-text outline-none focus:border-theme-accent"
              />
              <Select
                ariaLabel={t('explore.sortBy')}
                value={sortBy}
                options={[
                  { value: 'match', label: t('explore.sortMatch') },
                  { value: 'budget_asc', label: t('explore.sortBudgetLow') },
                  { value: 'budget_desc', label: t('explore.sortBudgetHigh') },
                  { value: 'days', label: t('explore.sortDays') },
                ]}
                onChange={setSortBy}
              />
            </div>

            {catalogQuery.isLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <CardSkeleton key={i} />
                ))}
              </div>
            ) : catalogQuery.isError ? (
              <ErrorState
                message={catalogQuery.error?.message}
                recoveryHint={catalogQuery.error?.recoveryHint}
                onRetry={() => catalogQuery.refetch()}
              />
            ) : catalogItems.length === 0 ? (
              <div className="rounded-xl border border-theme-border bg-theme-elevated p-8 text-center space-y-4">
                <p className="font-display font-bold text-lg text-theme-text">
                  {t('explore.noCatalogMatches', { query: searchText || 'this filter' })}
                </p>
                <p className="text-sm text-theme-subtle max-w-lg mx-auto">
                  IntelliWander can dynamically geocode any destination worldwide via OpenStreetMap, inspect seasonal weather, and synthesize an instant multi-day plan.
                </p>
                <div className="flex flex-wrap justify-center gap-3">
                  {searchText.trim() && (
                    <>
                      <Button
                        icon={Sparkles}
                        loading={aiDiscoverOp.isRunning}
                        disabled={aiDiscoverOp.isRunning || aiDiscoverOp.isCoolingDown}
                        onClick={() =>
                          runAiDiscover({ queryText: searchText.trim(), currencyCode })
                        }
                      >
                        {t('explore.researchWithAiCta', { query: searchText.trim() })}
                      </Button>
                      {aiDiscoverOp.isRunning && (
                        <Button
                          variant="secondary"
                          icon={Square}
                          onClick={aiDiscoverOp.stop}
                          className="border-rose-500/40 text-rose-600 dark:text-rose-400"
                        >
                          {t('aiGuard.stopGeneration')}
                        </Button>
                      )}
                    </>
                  )}
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSearchText('');
                      setRegionType('');
                      setDifficulty('');
                      setSeasonFilter('');
                    }}
                  >
                    {t('explore.clearFilters')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-5 stagger-grid">
                {catalogItems.map((dest) => {
                  const costs = normalizeDailyCosts(dest.baselineDailyCosts);
                  const convertedDaily = convertReferenceCurrency(
                    costs.budget,
                    costs.currencyCode,
                    displayCurrency
                  );
                  const isSelected = compareIds.includes(dest.id);
                  return (
                    <div
                      key={dest.id}
                      className="group bg-theme-elevated border border-theme-border rounded-xl overflow-hidden card-interactive hover:border-theme-accent/55 flex flex-col justify-between"
                    >
                      <div>
                        <div className="photo-frame aspect-[16/10] w-full">
                          <img
                            src={getDestinationImage(dest)}
                            alt={`${dest.name}, ${dest.country}`}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute top-2.5 left-2.5">
                            <span className="px-2 py-0.5 rounded bg-slate-950/75 text-white font-mono text-[10px] font-semibold uppercase tracking-wide">
                              {dest.regionType.replace('_', ' ')}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleCompare(dest.id)}
                            className={`absolute top-2.5 right-2.5 text-[11px] font-semibold px-2.5 py-1 rounded border cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-theme-accent text-white border-theme-accent'
                                : 'bg-white/92 text-slate-900 border-white/40 hover:bg-white'
                            }`}
                          >
                            {isSelected ? '✓ Compare' : '+ Compare'}
                          </button>
                        </div>

                        <div className="p-4 sm:p-5 space-y-2">
                          <h3 className="font-display font-bold text-base sm:text-lg text-theme-text leading-snug">
                            {dest.name}
                          </h3>
                          <p className="text-xs text-theme-subtle flex items-center gap-1">
                            <MapPin size={12} className="text-theme-accent shrink-0" />
                            <span className="truncate">{localizePlaceLabel(dest.country, language)}</span>
                            {dest.elevationRangeM?.max > 0 && (
                              <span className="font-mono shrink-0">
                                · {formatElevation(dest.elevationRangeM.max, unitSystem)}
                              </span>
                            )}
                          </p>
                          <p className="text-xs sm:text-sm text-theme-text/85 line-clamp-2 leading-relaxed">
                            {dest.summary}
                          </p>
                          <div className="flex flex-wrap gap-1 pt-1">
                            {dest.tags.slice(0, 3).map((t) => (
                              <Badge key={t} variant="secondary" className="text-[11px] px-2 py-0.5">
                                {t}
                              </Badge>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="px-4 sm:px-5 py-3 bg-theme-surface/55 border-t border-theme-border/70 flex items-center justify-between gap-2">
                        <span className="text-xs font-mono text-theme-subtle">
                          {formatMoney(convertedDaily, displayCurrency, language)}/day ·{' '}
                          {dest.recommendedDaysRange?.min}-{dest.recommendedDaysRange?.max}d
                        </span>
                        <div className="flex gap-1.5">
                          <Link to={`/destinations/${dest.slug}`}>
                            <Button size="sm" variant="secondary">
                              View
                            </Button>
                          </Link>
                          <Button size="sm" onClick={() => handleStartPlanning(dest)}>
                            Plan
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Sticky Compare Bar */}
      {compareIds.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 bg-theme-elevated border-2 border-theme-accent rounded-xl shadow-2xl px-4 py-3 flex items-center gap-4 max-w-xl w-[calc(100vw-2rem)] animate-scale-in">
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-mono font-bold text-theme-accent uppercase tracking-wider">
              Compare ({compareIds.length}/3)
            </p>
            <p className="text-xs font-medium text-theme-text truncate">{activeSelectionNames.join(' · ')}</p>
          </div>
          <Button
            size="sm"
            variant="subtle"
            onClick={() => setCompareIds([])}
            aria-label="Clear compare list"
          >
            <X size={14} />
          </Button>
          <Button
            size="sm"
            icon={GitCompare}
            disabled={compareIds.length < 2}
            loading={compareMutation.isPending}
            onClick={() => compareMutation.mutate(compareIds)}
          >
            Compare
          </Button>
        </div>
      )}

      {/* Side-by-side Compare Modal */}
      <Modal
        isOpen={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="Side-by-Side Destination Comparison"
        maxWidth="max-w-4xl"
      >
        {compareMutation.data?.items && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-theme-border text-theme-subtle">
                  <th className="py-2.5 pr-4">Metric</th>
                  {compareMutation.data.items.map((item) => (
                    <th key={item.destination.id} className="py-2.5 px-3 font-display text-base text-theme-text">
                      {item.destination.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-theme-border/60">
                <tr>
                  <td className="py-3 pr-4 font-semibold text-theme-subtle">Difficulty / Terrain</td>
                  {compareMutation.data.items.map((item) => (
                    <td key={item.destination.id} className="py-3 px-3 capitalize">
                      {item.destination.difficultyLevel} · {item.destination.regionType.replace('_', ' ')}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-semibold text-theme-subtle">
                    Daily Budget ({currencyCode})
                  </td>
                  {compareMutation.data.items.map((item) => (
                    <td key={item.destination.id} className="py-3 px-3 font-mono">
                      Budget {formatMoney(item.convertedDailyCosts.budget, item.currencyCode, language)} · Mod{' '}
                      {formatMoney(item.convertedDailyCosts.moderate, item.currencyCode, language)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-semibold text-theme-subtle">Climate / Weather</td>
                  {compareMutation.data.items.map((item) => (
                    <td key={item.destination.id} className="py-3 px-3">
                      {formatTemperatureRange(
                        item.weatherSummary?.tempLowC,
                        item.weatherSummary?.tempHighC,
                        unitSystem
                      )}{' '}
                      · {item.weatherSummary?.conditionsSummary}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-semibold text-theme-subtle">Gateway Airport &amp; Permits</td>
                  {compareMutation.data.items.map((item) => (
                    <td key={item.destination.id} className="py-3 px-3">
                      {item.connectivitySummary?.nearestIntlAirport} ({item.permitCount} permit rules)
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* Surprise Me Modal */}
      <Modal
        isOpen={surpriseModalOpen}
        onClose={() => setSurpriseModalOpen(false)}
        title="Serendipitous Discovery"
        maxWidth="max-w-lg"
      >
        {surpriseMutation.data && (
          <div className="space-y-4">
            <div className="photo-frame aspect-[16/9] rounded-lg border border-theme-border">
              <img
                src={getDestinationImage(surpriseMutation.data)}
                alt={surpriseMutation.data.name}
                className="w-full h-full object-cover"
              />
            </div>
            <Badge variant="accent">{surpriseMutation.data.regionType.replace('_', ' ')}</Badge>
            <div>
              <h3 className="font-display font-bold text-2xl text-theme-text">
                {surpriseMutation.data.name}
              </h3>
              <p className="text-xs text-theme-subtle mt-0.5">{localizePlaceLabel(surpriseMutation.data.country, language)}</p>
            </div>
            <p className="text-sm text-theme-text/90 leading-relaxed">
              {surpriseMutation.data.summary}
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" size="sm" onClick={() => surpriseMutation.mutate()}>
                Roll Again
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  const dest = surpriseMutation.data;
                  setSurpriseModalOpen(false);
                  navigate(`/destinations/${dest.slug}`);
                }}
              >
                Inspect Destination
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Trip Modal (Authenticated) */}
      <Modal
        isOpen={!!tripTargetDest}
        onClose={() => setTripTargetDest(null)}
        title={`Create Trip: ${tripTargetDest?.name || ''}`}
      >
        {tripTargetDest && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createTripMutation.mutate(tripTargetDest);
            }}
            className="space-y-4"
          >
            <Input
              label="Departure Origin City / Airport"
              placeholder="e.g., San Francisco, California (SFO)"
              value={tripOrigin}
              onChange={(e) => setTripOrigin(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Duration (Days)"
                type="number"
                min="1"
                max="30"
                required
                value={durationDays}
                onChange={(e) => setDurationDays(e.target.value)}
              />
              <Input
                label={`Max Budget (${currencyCode})`}
                type="number"
                min="1"
                placeholder="Optional cap"
                value={tripBudgetCap}
                onChange={(e) => setTripBudgetCap(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" type="button" onClick={() => setTripTargetDest(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={createTripMutation.isPending}>
                Create &amp; Open Trip Planner
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
