import React, { useMemo, useState } from 'react';
import { CloudSun, ExternalLink, MapPin, RefreshCw, ShieldAlert, Square } from 'lucide-react';
import { formatFreshnessLabel, formatTemperatureRange } from '../../utils/formatters';
import { useTranslation } from '../../i18n';
import { useUiStore } from '../../store/uiStore';
import { LeafletMap } from '../maps/LeafletMap';
import { getOsmDirectionsUrl, resolvePoiMeta } from '../maps/mapIcons';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '../primitives';

export function LocalDiscoveryTab({
  localPoisSummary = {},
  weatherContext = {},
  freshnessMeta = {},
  customMarkers = [],
  destinationCoords,
  destinationName = 'Destination',
  regionType = 'region',
  destinationWaypoints = [],
  onRegeneratePois,
  onRegenerateWeather,
  isBusy = false,
  isAiRunning = false,
  onStopAi,
}) {
  const [selectedCategory, setSelectedCategory] = useState('all');
  const { unitSystem } = useUiStore();
  const { t } = useTranslation();

  const poisList = useMemo(() => {
    const rawCats = localPoisSummary?.categories || {};
    const seen = new Set();
    const out = [];
    Object.values(rawCats)
      .flat()
      .forEach((poi) => {
        if (poi && (poi.id || poi.name) && !seen.has(poi.id || poi.name)) {
          seen.add(poi.id || poi.name);
          out.push(poi);
        }
      });
    return out;
  }, [localPoisSummary]);

  const categoriesPresent = useMemo(() => {
    const counts = {};
    poisList.forEach((poi) => {
      const cat = poi.poiType || 'attraction';
      counts[cat] = (counts[cat] || 0) + 1;
    });
    return counts;
  }, [poisList]);

  const visiblePois = useMemo(() => {
    if (selectedCategory === 'all') return poisList;
    return poisList.filter((p) => (p.poiType || 'attraction') === selectedCategory);
  }, [poisList, selectedCategory]);

  const mapCenter = useMemo(() => {
    if (visiblePois[0]?.coords?.length === 2) {
      return [visiblePois[0].coords[1], visiblePois[0].coords[0]];
    }
    if (Array.isArray(destinationCoords) && destinationCoords.length === 2) {
      return [destinationCoords[1], destinationCoords[0]];
    }
    return null;
  }, [visiblePois, destinationCoords]);

  const weatherBadge = formatFreshnessLabel(weatherContext?.source || freshnessMeta?.weather || 'stored_db');
  const poiBadge = formatFreshnessLabel(localPoisSummary?.freshnessSource || freshnessMeta?.localPois || 'stored_db');

  return (
    <div className="space-y-6">
      {/* Weather Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <CloudSun size={16} className="text-theme-accent" />
                Live Weather & Altitude Advisory
              </CardTitle>
              <CardDescription>{weatherContext?.conditionsSummary || 'Seasonal climate profile'}</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={weatherBadge.variant}>{weatherBadge.label}</Badge>
              {onRegenerateWeather && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={RefreshCw}
                    loading={isAiRunning}
                    disabled={isBusy}
                    onClick={onRegenerateWeather}
                  >
                    Refresh
                  </Button>
                  {isAiRunning && onStopAi && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Square}
                      onClick={onStopAi}
                      className="text-rose-600 dark:text-rose-400"
                    >
                      {t('aiGuard.stopGeneration')}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4 text-xs">
            <div className="p-3.5 rounded-xl bg-theme-bg border border-theme-border">
              <span className="text-theme-subtle block">Temperature Band</span>
              <span className="text-lg font-mono font-bold text-theme-text mt-1 block">
                {formatTemperatureRange(weatherContext?.tempLowC, weatherContext?.tempHighC, unitSystem)}
              </span>
            </div>
            <div className="p-3.5 rounded-xl bg-theme-bg border border-theme-border">
              <span className="text-theme-subtle block">Precipitation</span>
              <span className="text-lg font-bold capitalize text-theme-text mt-1 block">
                {weatherContext?.precipLevel || 'moderate'}
              </span>
            </div>
            <div className="p-3.5 rounded-xl bg-theme-bg border border-theme-border">
              <span className="text-theme-subtle block">Horizon</span>
              <span className="text-sm font-semibold text-theme-text mt-1 block">
                {weatherContext?.forecastHorizonUsed ? 'Live 5-day forecast' : 'Monthly climate baseline'}
              </span>
            </div>
          </div>

          {weatherContext?.note && (
            <p className="text-xs text-theme-subtle italic">{weatherContext.note}</p>
          )}

          {(weatherContext?.advisories || []).length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1.5 text-xs text-amber-800 dark:text-amber-300">
              {weatherContext.advisories.map((adv, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <ShieldAlert size={14} className="shrink-0 mt-0.5" />
                  <span>{adv}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* POIs Map + Layered Categories */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <MapPin size={16} className="text-theme-accent" />
                {t('workspace.interactiveMap')} ({poisList.length} verified places)
              </CardTitle>
              <CardDescription>
                {t('workspace.osmPoisTitle')} · {localPoisSummary?.coverageNotice ? 'Check notice below' : 'OpenStreetMap layer'}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={poiBadge.variant}>{poiBadge.label}</Badge>
              {onRegeneratePois && (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={RefreshCw}
                    loading={isAiRunning}
                    disabled={isBusy}
                    onClick={onRegeneratePois}
                  >
                    Refresh POIs
                  </Button>
                  {isAiRunning && onStopAi && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Square}
                      onClick={onStopAi}
                      className="text-rose-600 dark:text-rose-400"
                    >
                      {t('aiGuard.stopGeneration')}
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                selectedCategory === 'all'
                  ? 'bg-theme-accent text-white'
                  : 'bg-theme-bg border border-theme-border text-theme-subtle hover:text-theme-text'
              }`}
            >
              All Layers ({poisList.length})
            </button>
            {Object.entries(categoriesPresent).map(([catKey, count]) => {
              const meta = resolvePoiMeta(catKey);
              return (
                <button
                  key={catKey}
                  type="button"
                  onClick={() => setSelectedCategory(catKey)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                    selectedCategory === catKey
                      ? 'bg-theme-accent text-white'
                      : 'bg-theme-bg border border-theme-border text-theme-subtle hover:text-theme-text'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: selectedCategory === catKey ? '#ffffff' : meta.color }}
                  />
                  <span>
                    {t(`poiCategories.${catKey}`, meta.label)} ({count})
                  </span>
                </button>
              );
            })}
          </div>

          <LeafletMap
            center={mapCenter}
            zoom={12}
            waypoints={destinationWaypoints}
            pois={visiblePois}
            customMarkers={customMarkers}
            regionOverlay={
              Array.isArray(destinationCoords) && destinationCoords.length === 2
                ? {
                    center: [destinationCoords[1], destinationCoords[0]],
                    regionType,
                    label: `${destinationName} Local Discovery Zone`,
                  }
                : null
            }
            coverageNotice={localPoisSummary?.coverageNotice}
            heightClass="h-[360px]"
          />

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
            {visiblePois.map((poi, idx) => {
              const meta = resolvePoiMeta(poi.poiType);
              const dirUrl = getOsmDirectionsUrl(poi.coords);
              return (
                <div
                  key={poi.id || `${poi.name}-${idx}`}
                  className="p-3 rounded-xl bg-theme-bg border border-theme-border space-y-1 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-theme-text truncate">{poi.name}</span>
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: meta.color }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-theme-subtle gap-2">
                    <span className="capitalize">{t(`poiCategories.${poi.poiType}`, meta.label)}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span>
                        {poi.indoorFlag ? 'Indoor · ' : ''}
                        {poi.dataSource === 'external_api' ? 'OSM Live' : 'Curated'}
                      </span>
                      {dirUrl && (
                        <a
                          href={dirUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 text-theme-accent font-semibold hover:underline"
                        >
                          {t('workspace.openDirections')} <ExternalLink size={10} />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
