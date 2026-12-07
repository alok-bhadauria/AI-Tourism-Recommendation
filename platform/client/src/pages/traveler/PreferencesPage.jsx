import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Compass, Plus, Save, Sparkles, Square, Wand2, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import { SUPPORTED_CURRENCIES } from '../../utils/formatters';
import { useAiOperation } from '../../utils/useAiOperation';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { useTranslation } from '../../i18n';
import { TRAVELER_PROFILES } from '../../utils/travelerProfiles';
import { useToast } from '../../components/ui/ToastProvider';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorState,
  Input,
  Select,
  Skeleton,
  TextArea,
} from '../../components/primitives';

const INTEREST_PRESETS = [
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
  'wildlife',
  'wellness',
  'spirituality',
];

const EXCLUSION_PRESETS = [
  'nightlife',
  'crowds',
  'extreme-heat',
  'high-altitude',
  'driving',
  'shopping',
  'alcohol',
];

const SEASON_PRESETS = ['spring', 'summer', 'monsoon', 'autumn', 'winter'];
const TRANSPORT_MODES = ['air', 'train', 'road', 'walking', 'hiking_trail'];
const ACCESSIBILITY_PRESETS = [
  'elder_friendly',
  'step_free',
  'low_altitude',
  'vegetarian',
  'medical_access',
];

export default function PreferencesPage() {
  const { showToast } = useToast();
  const { checkSession } = useAuthStore();
  const { displayCurrency } = useUiStore();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const parseOp = useAiOperation({ cooldownMs: 1500 });

  const [nlQuery, setNlQuery] = useState('');
  const [parseBadge, setParseBadge] = useState(null);
  const [extractedDest, setExtractedDest] = useState('');

  const [interests, setInterests] = useState([]);
  const [exclusions, setExclusions] = useState([]);
  const [preferredSeasons, setPreferredSeasons] = useState([]);
  const [customInterest, setCustomInterest] = useState('');
  const [customExclusion, setCustomExclusion] = useState('');
  const [homeOrigin, setHomeOrigin] = useState('');
  const [budgetTier, setBudgetTier] = useState('moderate');
  const [currencyCode, setCurrencyCode] = useState(displayCurrency || 'USD');
  const [maxBudget, setMaxBudget] = useState('');
  const [defaultDurationDays, setDefaultDurationDays] = useState('5');
  const [travelStyle, setTravelStyle] = useState('balanced');
  const [travelerType, setTravelerType] = useState('solo_backpacker');
  const [groupSize, setGroupSize] = useState('1');
  const [transportModes, setTransportModes] = useState(['air', 'train', 'road', 'walking']);
  const [accessibilityNeeds, setAccessibilityNeeds] = useState([]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['user-preferences'],
    queryFn: async () => (await api.get('/preferences')).data,
  });

  useEffect(() => {
    if (!data) return;
    // Populate controlled preference fields when query arrives from server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setInterests(data.interests || []);
    setExclusions(data.exclusions || []);
    setPreferredSeasons(data.preferredSeasons || []);
    setHomeOrigin(data.homeOrigin || '');
    setBudgetTier(data.budgetTier || 'moderate');
    setCurrencyCode(data.currencyCode || displayCurrency || 'USD');
    setMaxBudget(data.maxBudget ? String(data.maxBudget) : '');
    setDefaultDurationDays(String(data.defaultDurationDays || 5));
    setTravelStyle(data.travelStyle || 'balanced');
    setTravelerType(data.travelerType || 'solo_backpacker');
    setGroupSize(String(data.groupSize || 1));
    setTransportModes(data.transportModes?.length ? data.transportModes : ['air', 'train', 'road', 'walking']);
    setAccessibilityNeeds(data.accessibilityNeeds || []);
  }, [data, displayCurrency]);

  const handleParseNatural = () => {
    const cleaned = nlQuery.trim();
    if (cleaned.length < 4) return;
    parseOp.run(
      async (signal) => (await api.post('/preferences/parse', { queryText: cleaned }, { signal })).data,
      {
        label: 'Extract preferences',
        onSuccess: (res) => {
          const parsed = res?.preferences || {};
          if (Array.isArray(parsed.interests) && parsed.interests.length > 0) {
            setInterests(parsed.interests);
          }
          if (Array.isArray(parsed.exclusions)) setExclusions(parsed.exclusions);
          if (Array.isArray(parsed.preferredSeasons)) setPreferredSeasons(parsed.preferredSeasons);
          if (parsed.budgetTier) setBudgetTier(parsed.budgetTier);
          if (parsed.currencyCode) setCurrencyCode(parsed.currencyCode);
          if (parsed.maxBudget) setMaxBudget(String(parsed.maxBudget));
          if (parsed.defaultDurationDays) setDefaultDurationDays(String(parsed.defaultDurationDays));
          if (parsed.travelStyle) setTravelStyle(parsed.travelStyle);
          if (parsed.travelerType) setTravelerType(parsed.travelerType);
          if (parsed.groupSize) setGroupSize(String(parsed.groupSize));
          if (Array.isArray(parsed.transportModes) && parsed.transportModes.length > 0) {
            setTransportModes(parsed.transportModes);
          }
          if (Array.isArray(parsed.accessibilityNeeds)) setAccessibilityNeeds(parsed.accessibilityNeeds);
          if (res.extractedOrigin || parsed.homeOrigin) {
            setHomeOrigin(res.extractedOrigin || parsed.homeOrigin);
          }
          setExtractedDest(res.extractedDestination || parsed.targetDestination || '');
          setParseBadge(res.parseMode || 'rule_based');
          showToast('success', 'Preferences Extracted', 'Review the updated form below and click Save.');
        },
        onError: (err) => {
          showToast('error', 'Parse Failed', err.recoveryHint || err.message);
        },
      }
    );
  };

  const saveMutation = useMutation({
    mutationFn: async () =>
      (
        await api.put('/preferences', {
          interests,
          exclusions,
          preferredSeasons,
          budgetTier,
          maxBudget: maxBudget ? Number(maxBudget) : null,
          currencyCode,
          defaultDurationDays: Number(defaultDurationDays) || 5,
          travelStyle,
          travelerType,
          groupSize: Number(groupSize) || 1,
          transportModes: transportModes.length ? transportModes : ['air', 'train', 'road', 'walking'],
          accessibilityNeeds,
          homeOrigin: homeOrigin.trim() || null,
        })
      ).data,
    onSuccess: async () => {
      queryClient.invalidateQueries({ queryKey: ['user-preferences'] });
      await checkSession();
      showToast('success', 'Preferences Saved', 'Your AI ranking profile has been updated.');
    },
    onError: (err) => {
      showToast('error', 'Save Failed', err.message);
    },
  });

  const toggleInList = (list, setList, value) => {
    setList((prev) => (prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]));
  };

  const addCustomTag = (value, list, setList, resetFn) => {
    const cleaned = value.trim().toLowerCase();
    if (!cleaned) return;
    if (!list.includes(cleaned)) setList((prev) => [...prev, cleaned]);
    resetFn('');
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (isError) {
    return <ErrorState title="Failed to Load Preferences" message={error?.message} onRetry={refetch} />;
  }

  return (
    <div className="space-y-8 max-w-5xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-widest text-theme-accent">
            Ranking & Filtering Profile
          </span>
          <h1 className="text-3xl font-display font-extrabold text-theme-text mt-1">
            {t('preferences.title')}
          </h1>
          <p className="text-sm text-theme-subtle mt-1">
            {t('preferences.subtitle')}
          </p>
        </div>

        <Link to={extractedDest ? `/explore?q=${encodeURIComponent(extractedDest)}` : '/explore'}>
          <Button variant="secondary" icon={Compass}>
            {t('preferences.runDiscovery')}
          </Button>
        </Link>
      </div>

      {/* Natural Language Parser */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <Wand2 size={16} className="text-theme-accent" />
              {t('preferences.naturalInputLabel')}
            </CardTitle>
            <div className="flex items-center gap-2">
              {extractedDest && <Badge variant="verified">Dest: {extractedDest}</Badge>}
              {parseBadge && <Badge variant="accent">Parsed via {parseBadge}</Badge>}
            </div>
          </div>
          <CardDescription>
            Example: &ldquo;6 day peaceful Himalayan heritage and tea mountain trek from Bengaluru under 45000 INR avoiding crowds and nightlife&rdquo;
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <TextArea
            rows={3}
            placeholder={t('preferences.naturalInputPlaceholder')}
            value={nlQuery}
            onChange={(e) => setNlQuery(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            {parseOp.isRunning && (
              <Button
                type="button"
                variant="danger"
                icon={Square}
                onClick={parseOp.stop}
              >
                {t('aiGuard.stopBtn')}
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              icon={Sparkles}
              disabled={nlQuery.trim().length < 4 || parseOp.isRunning || parseOp.isCoolingDown}
              loading={parseOp.isRunning}
              onClick={handleParseNatural}
            >
              {t('preferences.parseBtn')}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Structured Editor */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
        className="space-y-6"
      >
        <Card>
          <CardHeader>
            <CardTitle>Interests & Attractions</CardTitle>
            <CardDescription>Positive similarity signals boosted in hybrid recommendation ranking.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {Array.from(new Set([...INTEREST_PRESETS, ...interests])).map((tag) => {
                const active = interests.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleInList(interests, setInterests, tag)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize border transition-colors cursor-pointer ${
                      active
                        ? 'bg-theme-accent text-white border-theme-accent'
                        : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2 max-w-sm">
              <Input
                placeholder="Add custom interest (e.g., kayaking)"
                value={customInterest}
                onChange={(e) => setCustomInterest(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomTag(customInterest, interests, setInterests, setCustomInterest);
                  }
                }}
              />
              <Button
                type="button"
                variant="secondary"
                icon={Plus}
                onClick={() => addCustomTag(customInterest, interests, setInterests, setCustomInterest)}
              >
                Add
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Strict Exclusions (Hard Filters)</CardTitle>
            <CardDescription>Destinations matching excluded conditions are filtered out before ranking.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {Array.from(new Set([...EXCLUSION_PRESETS, ...exclusions])).map((tag) => {
                const active = exclusions.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleInList(exclusions, setExclusions, tag)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize border transition-colors cursor-pointer inline-flex items-center gap-1 ${
                      active
                        ? 'bg-rose-500 text-white border-rose-500'
                        : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
                    }`}
                  >
                    {tag.replace('-', ' ')}
                    {active && <X size={11} />}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2 max-w-sm">
              <Input
                placeholder="Add custom exclusion"
                value={customExclusion}
                onChange={(e) => setCustomExclusion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomTag(customExclusion, exclusions, setExclusions, setCustomExclusion);
                  }
                }}
              />
              <Button
                type="button"
                variant="secondary"
                icon={Plus}
                onClick={() => addCustomTag(customExclusion, exclusions, setExclusions, setCustomExclusion)}
              >
                Add
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Logistics, Budget & Seasons</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-theme-text block">
                  {t('preferences.travelerType')}
                </span>
                <Select
                  ariaLabel={t('preferences.travelerType')}
                  value={travelerType}
                  options={TRAVELER_PROFILES.map((tp) => ({
                    value: tp,
                    label: t(`travelerTypes.${tp}`, tp.replace('_', ' ')),
                  }))}
                  onChange={setTravelerType}
                />
              </div>
              <Input
                label={t('preferences.groupSize')}
                type="number"
                min="1"
                max="20"
                value={groupSize}
                onChange={(e) => setGroupSize(e.target.value)}
              />
              <Input
                label={t('preferences.departureOrigin')}
                placeholder="e.g., Delhi, Mumbai, New York"
                value={homeOrigin}
                onChange={(e) => setHomeOrigin(e.target.value)}
              />
            </div>

            <div className="grid sm:grid-cols-5 gap-4">
              <Input
                label={t('preferences.durationDays')}
                type="number"
                min="1"
                max="30"
                value={defaultDurationDays}
                onChange={(e) => setDefaultDurationDays(e.target.value)}
              />
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-theme-text block">Budget Tier</span>
                <Select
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
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-theme-text block">Currency</span>
                <Select
                  ariaLabel="Currency"
                  value={currencyCode}
                  options={SUPPORTED_CURRENCIES.map((code) => ({ value: code, label: code }))}
                  onChange={setCurrencyCode}
                />
              </div>
              <Input
                label="Max Trip Budget (Optional)"
                type="number"
                min="10"
                placeholder="e.g., 50000"
                value={maxBudget}
                onChange={(e) => setMaxBudget(e.target.value)}
              />
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-theme-text block">Travel Style</span>
                <Select
                  ariaLabel="Travel Style"
                  value={travelStyle}
                  options={[
                    { value: 'relaxed', label: 'Relaxed Pace' },
                    { value: 'balanced', label: 'Balanced Pace' },
                    { value: 'fast_paced', label: 'Fast-Paced' },
                  ]}
                  onChange={setTravelStyle}
                />
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <label className="text-xs font-semibold text-theme-text block">Preferred Travel Seasons</label>
              <div className="flex flex-wrap gap-2">
                {SEASON_PRESETS.map((season) => {
                  const active = preferredSeasons.includes(season);
                  return (
                    <button
                      key={season}
                      type="button"
                      onClick={() => toggleInList(preferredSeasons, setPreferredSeasons, season)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold capitalize border transition-colors cursor-pointer ${
                        active
                          ? 'bg-theme-accent text-white border-theme-accent'
                          : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
                      }`}
                    >
                      {season}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4 pt-2 border-t border-theme-border/60">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-theme-text block">
                  {t('preferences.preferredModes')}
                </label>
                <div className="flex flex-wrap gap-2">
                  {TRANSPORT_MODES.map((mode) => {
                    const active = transportModes.includes(mode);
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => toggleInList(transportModes, setTransportModes, mode)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border transition-colors cursor-pointer ${
                          active
                            ? 'bg-theme-accent text-white border-theme-accent'
                            : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
                        }`}
                      >
                        {mode.replace('_', ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-semibold text-theme-text block">
                  {t('preferences.accessibilityNeeds')}
                </label>
                <div className="flex flex-wrap gap-2">
                  {ACCESSIBILITY_PRESETS.map((need) => {
                    const active = accessibilityNeeds.includes(need);
                    return (
                      <button
                        key={need}
                        type="button"
                        onClick={() => toggleInList(accessibilityNeeds, setAccessibilityNeeds, need)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border transition-colors cursor-pointer ${
                          active
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
                        }`}
                      >
                        {need.replace('_', ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-theme-border/60">
              <Button type="submit" icon={Save} loading={saveMutation.isPending}>
                {t('preferences.savePreferences')}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>
    </div>
  );
}
