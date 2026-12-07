import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CloudSun,
  Compass,
  FileCheck2,
  MapPin,
  Mountain,
  Plane,
  Plus,
  Train,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import api from '../../utils/api';
import { getDestinationImage } from '../../utils/destinationMedia';
import {
  convertReferenceCurrency,
  formatElevation,
  formatFreshnessLabel,
  formatMoney,
  formatTemperatureRange,
  normalizeConnectivity,
  normalizeDailyCosts,
} from '../../utils/formatters';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { localizePlaceLabel } from '../../i18n/placeNames';
import { useToast } from '../../components/ui/ToastProvider';
import { LeafletMap } from '../../components/maps/LeafletMap';
import { POI_CATEGORY_META } from '../../components/maps/mapIcons';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  ErrorState,
  Skeleton,
} from '../../components/primitives';

export default function DestinationDetailPage() {
  const { slugOrId } = useParams();
  const [activePoiFilter, setActivePoiFilter] = useState('');
  const { user, isAuthenticated, openAuthModal } = useAuthStore();
  const { unitSystem, language, displayCurrency } = useUiStore();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const detailQuery = useQuery({
    queryKey: ['destination-detail', slugOrId],
    queryFn: async () => (await api.get(`/destinations/${slugOrId}`)).data,
  });

  const weatherQuery = useQuery({
    queryKey: ['destination-weather', slugOrId],
    queryFn: async () => (await api.get(`/context/weather/${slugOrId}`)).data,
    enabled: !!detailQuery.data,
  });

  const poisQuery = useQuery({
    queryKey: ['destination-pois', slugOrId, activePoiFilter],
    queryFn: async () =>
      (
        await api.get(`/context/pois/${slugOrId}`, {
          params: { poiType: activePoiFilter || undefined, limit: 60 },
        })
      ).data,
    enabled: !!detailQuery.data,
  });

  const createTripMutation = useMutation({
    mutationFn: async (dest) =>
      (
        await api.post('/trips', {
          destId: dest.slug || dest.id,
          originLocation: user?.homeOrigin || '',
          durationDays: dest.recommendedDaysRange?.min || 5,
          currencyCode: user?.preferredCurrency || displayCurrency || 'USD',
          travelStyle: 'balanced',
        })
      ).data,
    onSuccess: (trip) => {
      showToast('success', 'Building Knowledge Package', 'Generating itinerary, backpack, essentials, and routes.');
      navigate(`/trips/${trip.id}?autoGenerate=1`);
    },
    onError: (err) => showToast('error', 'Trip Error', err.message),
  });

  if (detailQuery.isLoading) {
    return (
      <div className="page-container py-10 space-y-6">
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (detailQuery.isError) {
    return (
      <div className="page-container py-14">
        <ErrorState
          message={detailQuery.error?.message}
          recoveryHint={detailQuery.error?.recoveryHint}
          onRetry={() => detailQuery.refetch()}
        />
      </div>
    );
  }

  const dest = detailQuery.data;
  const costs = normalizeDailyCosts(dest.baselineDailyCosts);
  const conn = normalizeConnectivity(dest.connectivityProfile);
  const rawCoords =
    Array.isArray(dest.geoCoords?.coordinates) && dest.geoCoords.coordinates.length === 2
      ? dest.geoCoords.coordinates
      : null;
  const weather = weatherQuery.data;
  const freshnessWeather = weather ? formatFreshnessLabel(weather.source) : null;

  const handlePlanHere = () => {
    if (!isAuthenticated) {
      openAuthModal({
        mode: 'register',
        reason: `Sign in to generate your complete ${dest.name} trip plan.`,
        redirectTo: `/destinations/${dest.slug}`,
      });
      return;
    }
    createTripMutation.mutate(dest);
  };

  return (
    <div className="page-container py-8 sm:py-10 space-y-8">
      {/* Panoramic Editorial Photographic Hero */}
      <div className="relative rounded-xl overflow-hidden border border-theme-border bg-slate-950 shadow-sm">
        <div className="aspect-[21/9] sm:aspect-[24/9] max-h-[400px] w-full">
          <img
            src={getDestinationImage(dest)}
            alt={`${dest.name}, ${dest.country}`}
            className="w-full h-full object-cover opacity-88"
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-6 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-4 text-white">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded bg-teal-600 text-white font-mono text-xs font-semibold uppercase tracking-wider">
                {dest.regionType.replace('_', ' ')}
              </span>
              <span className="px-2.5 py-0.5 rounded bg-white/15 backdrop-blur-xs text-white font-mono text-xs capitalize">
                Difficulty: {dest.difficultyLevel}
              </span>
              {dest.elevationRangeM?.max > 0 && (
                <span className="px-2.5 py-0.5 rounded bg-white/15 backdrop-blur-xs text-white font-mono text-xs inline-flex items-center gap-1">
                  <Mountain size={12} />
                  {formatElevation(dest.elevationRangeM.min, unitSystem)} –{' '}
                  {formatElevation(dest.elevationRangeM.max, unitSystem)}
                </span>
              )}
            </div>
            <h1 className="font-display font-extrabold text-3xl sm:text-4xl xl:text-5xl leading-tight">
              {dest.name}
            </h1>
            <p className="text-xs sm:text-sm text-slate-200 flex items-center gap-2">
              <MapPin size={14} className="text-teal-300 shrink-0" />
              <span>
                {localizePlaceLabel(dest.country, language)} · Ideal duration {dest.recommendedDaysRange?.min}–
                {dest.recommendedDaysRange?.max} days
              </span>
            </p>
          </div>

          <Button
            size="lg"
            icon={Plus}
            loading={createTripMutation.isPending}
            onClick={handlePlanHere}
            className="shrink-0"
          >
            Build Trip Knowledge Package
          </Button>
        </div>
      </div>

      {/* Overview + Weather Context */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-7 space-y-5">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-theme-accent font-semibold block mb-1">
              Destination Brief &amp; Daily Benchmarks ({displayCurrency})
            </span>
            <p className="text-sm sm:text-base text-theme-text/90 leading-relaxed">{dest.summary}</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            {['budget', 'moderate', 'luxury'].map((tier) => {
              const convAmt = convertReferenceCurrency(costs[tier], costs.currencyCode, displayCurrency);
              return (
                <div key={tier} className="p-3.5 rounded-lg bg-theme-bg border border-theme-border">
                  <span className="text-xs text-theme-subtle capitalize">{tier} baseline</span>
                  <p className="font-mono font-bold text-base text-theme-text mt-0.5">
                    {formatMoney(convAmt, displayCurrency, language)}/day
                  </p>
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {dest.bestSeasons.map((s) => (
              <Badge key={s} variant="secondary" className="capitalize">
                Best: {s}
              </Badge>
            ))}
          </div>
        </Card>

        <Card className="lg:col-span-5 space-y-3">
          <CardHeader className="mb-1">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-lg flex items-center gap-2">
                <CloudSun size={18} className="text-theme-accent" />
                <span>Weather &amp; Elevation Context</span>
              </CardTitle>
              {freshnessWeather && (
                <Badge variant={freshnessWeather.variant}>{freshnessWeather.label}</Badge>
              )}
            </div>
          </CardHeader>
          {weatherQuery.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : weather ? (
            <div className="space-y-3 text-sm">
              <p className="font-mono font-bold text-lg text-theme-text">
                {formatTemperatureRange(weather.tempLowC, weather.tempHighC, unitSystem)} ·{' '}
                {weather.precipLevel} precip
              </p>
              <p className="text-theme-subtle">{weather.conditionsSummary}</p>
              <p className="text-xs italic text-theme-subtle">{weather.note}</p>
              {weather.advisories?.map((adv, idx) => (
                <div
                  key={idx}
                  className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300"
                >
                  {adv}
                </div>
              ))}
            </div>
          ) : null}
        </Card>
      </div>

      {/* Connectivity & Permits */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="space-y-4">
          <CardTitle className="text-lg flex items-center gap-2">
            <Plane size={18} className="text-theme-accent" />
            <span>Connectivity &amp; Gateway Hubs</span>
          </CardTitle>
          <div className="space-y-2.5 text-sm text-theme-text/90">
            <p>
              <strong>International Airports:</strong>{' '}
              {conn.intlAirports.join(', ') || 'Via major national gateway'}
            </p>
            {conn.domesticAirports.length > 0 && (
              <p>
                <strong>Domestic Airports:</strong> {conn.domesticAirports.join(', ')}
              </p>
            )}
            {conn.railStations.length > 0 && (
              <p className="flex items-start gap-1.5">
                <Train size={15} className="mt-1 text-theme-accent shrink-0" />
                <span>
                  <strong>Rail Stations:</strong> {conn.railStations.join(', ')}
                </span>
              </p>
            )}
            <p>
              <strong>Road Transfers:</strong> {conn.roadGateways.join(' · ') || 'Local transit'}
            </p>
          </div>
        </Card>

        <Card className="space-y-4">
          <CardTitle className="text-lg flex items-center gap-2">
            <FileCheck2 size={18} className="text-theme-accent" />
            <span>Permits &amp; Required Entry Passes</span>
          </CardTitle>
          {dest.permitRequirements?.length > 0 ? (
            <div className="space-y-2.5">
              {dest.permitRequirements.map((perm, idx) => (
                <div
                  key={idx}
                  className="p-3.5 rounded-lg bg-theme-bg border border-theme-border text-sm space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-theme-text">{perm.name}</span>
                    <Badge variant="verified">
                      Est. {formatMoney(perm.estimatedFee ?? perm.estimated_fee, perm.currencyCode || perm.currency_code, language)}
                    </Badge>
                  </div>
                  <p className="text-xs text-theme-subtle">{perm.notes}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-theme-subtle">
              No special regional trekking or protected-area permit listed in catalog; verify standard entry visas.
            </p>
          )}
        </Card>
      </div>

      {/* Interactive Local Discovery Map */}
      <Card className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-lg flex items-center gap-2">
              <Compass size={18} className="text-theme-accent" />
              <span>Interactive Map</span>
            </CardTitle>
            <p className="text-xs sm:text-sm text-theme-subtle mt-0.5">
              Toggle POI categories to inspect accommodations, medical aid, water refills, ATMs, and route waypoints.
            </p>
          </div>
          {poisQuery.data && (
            <Badge variant={formatFreshnessLabel(poisQuery.data.freshnessSource).variant}>
              {formatFreshnessLabel(poisQuery.data.freshnessSource).label} ({poisQuery.data.totalReturned} POIs)
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActivePoiFilter('')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold border cursor-pointer ${
              activePoiFilter === ''
                ? 'bg-theme-accent text-white border-theme-accent'
                : 'bg-theme-bg text-theme-subtle border-theme-border'
            }`}
          >
            All Categories
          </button>
          {Object.entries(POI_CATEGORY_META).map(([key, meta]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActivePoiFilter(key)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold border cursor-pointer ${
                activePoiFilter === key
                  ? 'bg-theme-accent text-white border-theme-accent'
                  : 'bg-theme-bg text-theme-subtle border-theme-border'
              }`}
            >
              {meta.label}
            </button>
          ))}
        </div>

        <LeafletMap
          center={rawCoords ? [rawCoords[1], rawCoords[0]] : null}
          zoom={10}
          waypoints={dest.routeWaypoints || []}
          pois={poisQuery.data?.pois || []}
          regionOverlay={{
            center: rawCoords ? [rawCoords[1], rawCoords[0]] : null,
            regionType: dest.regionType,
            label: `${dest.name} Exploration Region`,
          }}
          coverageNotice={poisQuery.data?.coverageNotice}
          heightClass="h-[440px]"
        />
      </Card>
    </div>
  );
}
