import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Globe,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import api from '../../utils/api';
import { Badge, Button, CardSkeleton, ErrorState, Skeleton } from '../../components/primitives';
import { HorizontalBarChart } from '../../components/admin/AdminCharts';
import { CHART_PALETTE } from '../../components/admin/chartPalette';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPrimitives';

function ProbeStatusBadge({ ok, label }) {
  return (
    <Badge variant={ok ? 'verified' : 'danger'} className="font-mono text-[11px]">
      {ok ? <CheckCircle2 size={12} aria-hidden="true" /> : <XCircle size={12} aria-hidden="true" />}
      <span>{label}</span>
    </Badge>
  );
}

export default function AdminServicesPage() {
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-services-health'],
    queryFn: async () => (await api.get('/admin/health-services')).data,
  });

  const counters = data?.serviceEventCounters;

  const serviceCallBars = useMemo(() => {
    if (!counters) return [];
    return Object.entries(counters).map(([svc, val], idx) => {
      const total =
        val && typeof val === 'object'
          ? Object.values(val).reduce((acc, n) => acc + (Number(n) || 0), 0)
          : Number(val) || 0;
      return {
        label: svc.toUpperCase(),
        meta:
          val && typeof val === 'object'
            ? Object.entries(val)
                .slice(0, 3)
                .map(([k, v]) => `${k}: ${v}`)
                .join(' · ')
            : undefined,
        value: total,
        color: CHART_PALETTE[idx % CHART_PALETTE.length],
      };
    });
  }, [counters]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-14 w-72" />
        <div className="grid md:grid-cols-2 gap-5">
          {[1, 2, 3, 4].map((i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }

  if (isError) {
    return <ErrorState title="Service Probes Failed" message={error?.message} onRetry={refetch} />;
  }

  const atlas = data?.mongodbAtlas || {};
  const openrouter = data?.openRouterAi || {};
  const owm = data?.openWeatherMap || {};
  const osm = data?.openStreetMap || {};
  const oauth = data?.googleOAuth || {};
  const ml = data?.mlEngine || {};
  const aiOps = data?.aiOperations || {};
  const aiOutcomes = aiOps.outcomes || {};
  const safeCounters = counters || {};

  return (
    <div className="space-y-7">
      <AdminPageHeader
        eyebrow="Operations // Health Probes"
        title="External & Core Service Health"
        description="Live dependency probes for MongoDB Atlas, OpenRouter AI orchestration, weather & OSM mapping providers, OAuth, and ML scoring."
        actions={
          <Button type="button" variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw size={14} className={`mr-2 ${isFetching ? 'animate-spin text-theme-accent' : ''}`} aria-hidden="true" />
            <span>Run Live Probe</span>
          </Button>
        }
      />

      <div className="grid md:grid-cols-2 gap-5">
        <AdminPanel
          title="MongoDB Atlas"
          subtitle="Primary document persistence & aggregation engine"
          action={<ProbeStatusBadge ok={Boolean(atlas.connected)} label={atlas.connected ? 'CONNECTED' : 'DISCONNECTED'} />}
        >
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-theme-surface/70 border border-theme-border/70">
              <dt className="text-theme-subtle flex items-center gap-1.5">
                <Database size={13} className="text-theme-accent" aria-hidden="true" />
                Database
              </dt>
              <dd className="mt-1 font-mono font-semibold text-theme-text">{atlas.database || '—'}</dd>
            </div>
            <div className="p-3 rounded-lg bg-theme-surface/70 border border-theme-border/70">
              <dt className="text-theme-subtle">Ping Latency</dt>
              <dd className="mt-1 font-mono font-semibold text-theme-accent">
                {atlas.latencyMs ?? '--'} ms
              </dd>
            </div>
          </dl>
          {atlas.error && (
            <p className="text-xs font-mono text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg p-2.5">
              Error: {atlas.error}
            </p>
          )}
        </AdminPanel>

        <AdminPanel
          title="OpenRouter AI Orchestration"
          subtitle="LLM itinerary planning, destination synthesis & rerank reasoning"
          action={
            <ProbeStatusBadge
              ok={Boolean(openrouter.configured)}
              label={openrouter.status || (openrouter.configured ? 'CONFIGURED' : 'UNCONFIGURED')}
            />
          }
        >
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-theme-surface/70 border border-theme-border/70">
              <span className="text-theme-subtle flex items-center gap-1.5">
                <Cpu size={13} className="text-theme-accent" aria-hidden="true" />
                Active Model
              </span>
              <span className="mt-1 font-mono font-semibold text-theme-text block truncate">
                {openrouter.model || (openrouter.configured ? 'Configured' : 'Not set')}
              </span>
            </div>
            <div className="p-3 rounded-lg bg-theme-surface/70 border border-theme-border/70">
              <span className="text-theme-subtle">Token Spend (Est.)</span>
              <span className="mt-1 font-mono font-semibold text-theme-text block">
                {Number(aiOps.tokens?.total || 0).toLocaleString()} tok · ${Number(aiOps.estimatedCostUsd ?? 0).toFixed(4)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 text-[11px] font-mono">
            <Badge variant="verified">{aiOutcomes.successful ?? 0} ok</Badge>
            <Badge variant="accent">{aiOutcomes.cancelled ?? 0} cancelled</Badge>
            <Badge variant="warning">{aiOutcomes.provider_error ?? 0} provider err</Badge>
            <Badge variant="danger">{aiOutcomes.failed ?? 0} failed</Badge>
          </div>
        </AdminPanel>

        <AdminPanel
          title="Weather & OSM Cartography"
          subtitle="Live forecast integration & geospatial POI resolution"
          action={
            <ProbeStatusBadge
              ok={Boolean(owm.configured)}
              label={owm.configured ? 'OWM READY' : 'CLIMATE FALLBACK'}
            />
          }
        >
          <div className="space-y-2 text-xs">
            <div className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-theme-surface/65 border border-theme-border/70">
              <span className="text-theme-subtle flex items-center gap-1.5 shrink-0">
                <Globe size={13} className="text-theme-accent" aria-hidden="true" /> OWM API
              </span>
              <span className="font-mono text-theme-text break-all text-right">{owm.baseUrl || '—'}</span>
            </div>
            <div className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-theme-surface/65 border border-theme-border/70">
              <span className="text-theme-subtle shrink-0">OSM Overpass</span>
              <span className="font-mono text-theme-text break-all text-right">{osm.overpassUrl || '—'}</span>
            </div>
            <div className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-theme-surface/65 border border-theme-border/70">
              <span className="text-theme-subtle shrink-0">OSM Nominatim</span>
              <span className="font-mono text-theme-text break-all text-right">{osm.nominatimUrl || '—'}</span>
            </div>
          </div>
        </AdminPanel>

        <AdminPanel
          title="Google OAuth & ML Scorer"
          subtitle="Federated sign-in & TF-IDF/hybrid destination ranking"
          action={
            <ProbeStatusBadge
              ok={Boolean(oauth.configured)}
              label={oauth.configured ? 'OAUTH ACTIVE' : 'OAUTH DISABLED'}
            />
          }
        >
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-theme-surface/70 border border-theme-border/70">
              <dt className="text-theme-subtle flex items-center gap-1.5">
                <ShieldCheck size={13} className="text-theme-accent" aria-hidden="true" />
                OAuth Flag
              </dt>
              <dd className="mt-1 font-mono font-semibold text-theme-text">
                {oauth.enabled ? 'Enabled' : 'Disabled'}
              </dd>
            </div>
            <div className="p-3 rounded-lg bg-theme-surface/70 border border-theme-border/70">
              <dt className="text-theme-subtle">ML Engine</dt>
              <dd className="mt-1 font-mono font-semibold text-theme-text">
                {ml.reranker || 'HybridScorer'} ({ml.rerankerActive ? 'active' : 'standby'})
              </dd>
            </div>
          </dl>
        </AdminPanel>
      </div>

      {/* External Service Counters Visualized */}
      <AdminPanel
        title="Recorded External Service Call Distribution"
        subtitle="Upstream calls, cache hits, and fallback counters since server startup"
        action={<Activity size={16} className="text-theme-accent" aria-hidden="true" />}
      >
        <HorizontalBarChart
          items={serviceCallBars}
          emptyMessage="No external service calls recorded in the current server process."
        />

        {Object.keys(safeCounters).length > 0 && (
          <details className="pt-2">
            <summary className="text-xs font-mono font-semibold text-theme-subtle hover:text-theme-text cursor-pointer">
              Inspect raw counter payload
            </summary>
            <pre className="mt-3 text-xs font-mono text-theme-text overflow-x-auto bg-theme-surface p-4 rounded-lg border border-theme-border">
              {JSON.stringify(safeCounters, null, 2)}
            </pre>
          </details>
        )}
      </AdminPanel>
    </div>
  );
}
