import React, { useState } from 'react';
import {
  ArrowRight,
  Compass,
  Download,
  ExternalLink,
  HardDriveDownload,
  Plane,
  Printer,
  RefreshCw,
  Route,
  ShieldAlert,
  Square as SquareIcon,
  Train,
} from 'lucide-react';
import {
  formatDistance,
  formatEpistemicBadge,
  formatFreshnessLabel,
  formatMoney,
  normalizeConnectivity,
} from '../../utils/formatters';
import { useTranslation } from '../../i18n';
import { useUiStore } from '../../store/uiStore';
import { getOsmDirectionsUrl, ROUTE_MODE_META } from '../maps/mapIcons';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '../primitives';

const MODE_OPTIONS = ['air', 'train', 'road', 'walking', 'hiking_trail'];

export function ConnectivityTab({
  trip,
  connectivity,
  routeSegments = [],
  freshnessMeta,
  onUpdateRoute,
  onRegenerateSection,
  offlineSavedAt,
  onSaveOfflineKit,
  onDownloadJsonKit,
  isBusy = false,
  isAiRunning = false,
  onStopAi,
}) {
  const { t, locale } = useTranslation();
  const { unitSystem, displayCurrency } = useUiStore();
  const [instructions, setInstructions] = useState('');
  const [originInput, setOriginInput] = useState(trip?.originLocation || connectivity?.originLocation || '');
  const [waypointsInput, setWaypointsInput] = useState((trip?.waypoints || []).join(', '));
  const [selectedModes, setSelectedModes] = useState(
    trip?.preferredTransportModes?.length
      ? trip.preferredTransportModes
      : ['air', 'train', 'road', 'walking']
  );

  const conn = normalizeConnectivity(connectivity);

  const transferCost = connectivity?.estimatedLocalTransferCost || {};
  const epistemic = formatEpistemicBadge(transferCost.epistemicStatus || 'estimated');
  const freshness = formatFreshnessLabel(
    connectivity?.freshnessSource || freshnessMeta?.connectivity || 'curated_gateway'
  );

  const toggleMode = (mode) => {
    setSelectedModes((prev) =>
      prev.includes(mode) ? (prev.length > 1 ? prev.filter((m) => m !== mode) : prev) : [...prev, mode]
    );
  };

  const handleRouteRecalculate = (e) => {
    e.preventDefault();
    if (!onUpdateRoute) return;
    const waypoints = waypointsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateRoute({
      originLocation: originInput.trim(),
      waypoints,
      preferredTransportModes: selectedModes,
    });
  };

  const unmappedStops = Array.isArray(connectivity?.unmappedStops) ? connectivity.unmappedStops : [];

  const renderGatewayColumn = (title, items, IconComponent) => (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-xs">
          <IconComponent size={14} className="text-theme-accent" />
          <span>{title}</span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="text-xs text-theme-subtle italic">No entries recorded for this mode.</p>
        ) : (
          <ul className="space-y-1.5 text-xs text-theme-text">
            {items.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2">
                <span className="w-1.5 h-1.5 rounded-full bg-theme-accent mt-1.5 shrink-0" />
                <span>{typeof item === 'string' ? item : item?.name || JSON.stringify(item)}</span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6">
      {/* Journey Builder & Multi-Modal Segments Timeline */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Route size={16} className="text-theme-accent" />
                {t('workspace.routePlannerTitle')}
              </CardTitle>
              <CardDescription className="mt-1">
                Customize origin, intermediate waypoints, and transport modes to rebuild route geometry and day plans.
              </CardDescription>
            </div>
            <Badge variant={freshness.variant}>{freshness.label}</Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {onUpdateRoute && (
            <form
              onSubmit={handleRouteRecalculate}
              className="p-4 rounded-xl bg-theme-bg border border-theme-border space-y-4"
            >
              <div className="grid md:grid-cols-3 gap-3">
                <Input
                  label={t('workspace.originLabel')}
                  placeholder="e.g., Delhi, Mumbai, London"
                  value={originInput}
                  onChange={(e) => setOriginInput(e.target.value)}
                />
                <Input
                  label={t('workspace.destinationLabel')}
                  value={trip?.destinationName || ''}
                  readOnly
                />
                <Input
                  label={t('workspace.waypointsLabel')}
                  placeholder="e.g., Agra, Jaipur (comma separated)"
                  value={waypointsInput}
                  onChange={(e) => setWaypointsInput(e.target.value)}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {MODE_OPTIONS.map((mode) => {
                    const active = selectedModes.includes(mode);
                    const meta = ROUTE_MODE_META[mode] || { label: mode, color: '#0f766e' };
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => toggleMode(mode)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer inline-flex items-center gap-1.5 ${
                          active
                            ? 'bg-theme-accent text-white border-theme-accent'
                            : 'bg-theme-surface border-theme-border text-theme-subtle hover:text-theme-text'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: active ? '#ffffff' : meta.color }}
                        />
                        <span>{meta.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2">
                  {isAiRunning && onStopAi && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      icon={SquareIcon}
                      onClick={onStopAi}
                      className="border-rose-500/40 text-rose-600 dark:text-rose-400"
                    >
                      {t('aiGuard.stopGeneration')}
                    </Button>
                  )}
                  <Button type="submit" size="sm" icon={RefreshCw} loading={isAiRunning} disabled={isBusy}>
                    {t('workspace.updateRoute')}
                  </Button>
                </div>
              </div>
            </form>
          )}

          {unmappedStops.length > 0 && (
            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-theme-text">
              <span className="font-semibold">Unmapped stops:</span> {unmappedStops.join(' · ')}. Coordinates were unavailable so route lines for those entries were omitted cleanly.
            </div>
          )}

          {routeSegments.length > 0 ? (
            <div className="space-y-2.5">
              <span className="text-xs font-mono font-bold uppercase tracking-wider text-theme-subtle block">
                Multi-Modal Segments ({routeSegments.length})
              </span>
              <div className="grid md:grid-cols-2 gap-3">
                {routeSegments.map((seg, idx) => {
                  const meta = ROUTE_MODE_META[seg.mode] || ROUTE_MODE_META.road;
                  const lastCoord =
                    Array.isArray(seg.coordinates) && seg.coordinates.length > 0
                      ? seg.coordinates[seg.coordinates.length - 1]
                      : seg.toCoords || null;
                  const dirUrl = getOsmDirectionsUrl(lastCoord);
                  const hrs = seg.estimatedHours ?? seg.durationHours;
                  const desc = seg.notes || seg.note;
                  return (
                    <div
                      key={seg.id || `seg-${idx}`}
                      className="p-3.5 rounded-xl bg-theme-bg border border-theme-border space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="px-2 py-0.5 rounded font-mono text-[10px] font-bold uppercase text-white"
                            style={{ backgroundColor: meta.color }}
                          >
                            {meta.label}
                          </span>
                          {seg.isAlternative && (
                            <Badge variant="neutral" className="text-[10px]">
                              Alternative
                            </Badge>
                          )}
                        </div>
                        <span className="font-mono text-theme-subtle">
                          {seg.distanceKm ? formatDistance(seg.distanceKm, unitSystem, locale) : ''}
                          {hrs ? ` · ~${hrs}h` : ''}
                        </span>
                      </div>
                      <p className="font-semibold text-theme-text">
                        {seg.title || `${seg.fromName} → ${seg.toName}`}
                      </p>
                      {desc && <p className="text-[11px] text-theme-subtle">{desc}</p>}
                      {dirUrl && (
                        <a
                          href={dirUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-theme-accent hover:underline"
                        >
                          {t('workspace.openDirections')} <ExternalLink size={10} />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-theme-bg border border-theme-border text-xs text-theme-subtle">
              No origin-to-destination route path recorded yet. Enter your Origin City above and click{' '}
              <strong className="text-theme-text">{t('workspace.updateRoute')}</strong> to compute multi-modal segments.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Gateway Hubs & Advisories */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Compass size={16} className="text-theme-accent" />
                Gateway Logistics &amp; Transfers
              </CardTitle>
              <CardDescription className="mt-1">
                {connectivity?.originLocation
                  ? `Corridor from ${connectivity.originLocation} -> destination entry hubs`
                  : 'Primary international, domestic, rail, and road gateways into destination'}
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-theme-bg border border-theme-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-theme-accent">
                  Primary Recommended Routes
                </span>
                <Route size={14} className="text-theme-accent" />
              </div>
              {conn.primaryRoutes.length === 0 ? (
                <p className="text-xs text-theme-subtle">Standard gateway highway & local taxi routes.</p>
              ) : (
                <ul className="space-y-1.5 text-xs text-theme-text">
                  {conn.primaryRoutes.map((route, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <ArrowRight size={13} className="text-theme-accent mt-0.5 shrink-0" />
                      <span>{typeof route === 'string' ? route : route?.summary || JSON.stringify(route)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="p-4 rounded-xl bg-theme-bg border border-theme-border space-y-2">
              <span className="text-xs font-bold uppercase tracking-wider text-theme-subtle block">
                Alternative & Contingency Routes
              </span>
              {conn.alternativeRoutes.length === 0 ? (
                <p className="text-xs text-theme-subtle">No alternate corridors required.</p>
              ) : (
                <ul className="space-y-1.5 text-xs text-theme-subtle">
                  {conn.alternativeRoutes.map((route, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <ArrowRight size={13} className="mt-0.5 shrink-0" />
                      <span>{typeof route === 'string' ? route : route?.summary || JSON.stringify(route)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {(transferCost.min !== undefined || transferCost.max !== undefined) && (
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-theme-bg/70 border border-theme-border text-xs">
              <div>
                <span className="font-semibold text-theme-text">Estimated Local Last-Mile Transfer:</span>{' '}
                <span className="font-mono font-bold text-theme-accent">
                  {formatMoney(
                    transferCost.min || 0,
                    transferCost.currencyCode || trip?.currencyCode || displayCurrency || 'USD'
                  )}
                  {transferCost.max
                    ? ` – ${formatMoney(
                        transferCost.max,
                        transferCost.currencyCode || trip?.currencyCode || displayCurrency || 'USD'
                      )}`
                    : ''}
                </span>
              </div>
              <Badge variant={epistemic.variant}>{epistemic.label}</Badge>
            </div>
          )}

          {connectivity?.advisoryNote && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300">
              <ShieldAlert size={15} className="shrink-0 mt-0.5" />
              <span>{connectivity.advisoryNote}</span>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {renderGatewayColumn('International Airports', conn.intlAirports, Plane)}
        {renderGatewayColumn('Domestic Airports', conn.domesticAirports, Plane)}
        {renderGatewayColumn('Rail Stations', conn.railStations, Train)}
        {renderGatewayColumn('Road Gateways', conn.roadGateways, Route)}
      </div>

      {/* Offline Trip Kit & IndexedDB Cache */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <HardDriveDownload size={16} className="text-theme-accent" />
                {t('workspace.offlineTitle')}
              </CardTitle>
              <CardDescription className="mt-1 leading-relaxed">
                {t('workspace.offlineExplain')}
              </CardDescription>
            </div>
            {offlineSavedAt && (
              <Badge variant="success">
                {t('workspace.offlineCachedAt', {
                  date: new Date(offlineSavedAt).toLocaleString(locale),
                })}
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          {onSaveOfflineKit && (
            <Button variant="primary" size="sm" icon={HardDriveDownload} onClick={onSaveOfflineKit}>
              {t('workspace.cacheOfflineNow')}
            </Button>
          )}
          {onDownloadJsonKit && (
            <Button variant="secondary" size="sm" icon={Download} onClick={onDownloadJsonKit}>
              {t('workspace.exportJson')}
            </Button>
          )}
          <Button variant="ghost" size="sm" icon={Printer} onClick={() => window.print()}>
            {t('workspace.printDossier')}
          </Button>
        </CardContent>
      </Card>

      {onRegenerateSection && (
        <div className="flex flex-col sm:flex-row gap-2 bg-theme-surface border border-theme-border rounded-2xl p-4">
          <Input
            placeholder="Optional corridor instruction (e.g., Prefer overnight sleeper train instead of flight)..."
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
          <Button
            variant="secondary"
            icon={RefreshCw}
            loading={isAiRunning}
            disabled={isBusy}
            onClick={() => {
              onRegenerateSection(instructions);
              setInstructions('');
            }}
          >
            Regenerate Connectivity
          </Button>
          {isAiRunning && onStopAi && (
            <Button
              variant="secondary"
              icon={SquareIcon}
              onClick={onStopAi}
              className="border-rose-500/40 text-rose-600 dark:text-rose-400"
            >
              {t('aiGuard.stopGeneration')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
