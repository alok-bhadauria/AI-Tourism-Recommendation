import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, CheckCircle2, Coins, Cpu, RefreshCw, Timer } from 'lucide-react';
import api from '../../utils/api';
import { Badge, Button, CardSkeleton, ErrorState, Skeleton } from '../../components/primitives';
import {
  DoughnutChart,
  HorizontalBarChart,
  VerticalBarChart,
} from '../../components/admin/AdminCharts';
import { CHART_PALETTE } from '../../components/admin/chartPalette';
import { AdminPageHeader, AdminPanel, AdminStatCard } from '../../components/admin/AdminPrimitives';

export default function AdminTelemetryPage() {
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-telemetry'],
    queryFn: async () => (await api.get('/admin/telemetry')).data,
  });

  const statusBuckets = data?.statusBuckets;
  const aiOperations = data?.aiOperations;
  const externalServices = data?.externalServices;
  const errorCodes = data?.errorCodes;

  const statusBarItems = useMemo(() => {
    const safeBuckets = statusBuckets || {};
    return Object.entries(safeBuckets).map(([bucket, val]) => ({
      label: bucket,
      value: Number(val || 0),
      color: bucket.startsWith('5')
        ? '#e11d48'
        : bucket.startsWith('4')
        ? '#d97706'
        : bucket.startsWith('3')
        ? '#2563eb'
        : '#059669',
    }));
  }, [statusBuckets]);

  const outcomeSegments = useMemo(() => {
    const outcomes = aiOperations?.outcomes || {};
    return [
      { label: 'Successful', value: Number(outcomes.successful || 0), color: '#059669' },
      { label: 'Cancelled (499)', value: Number(outcomes.cancelled || 0), color: '#0891b2' },
      { label: 'Provider Error', value: Number(outcomes.provider_error || 0), color: '#d97706' },
      { label: 'Failed', value: Number(outcomes.failed || 0), color: '#e11d48' },
      { label: 'Guest Blocked (401)', value: Number(outcomes.guest_blocked || 0), color: '#7c3aed' },
    ];
  }, [aiOperations]);

  const upstreamBars = useMemo(() => {
    const safeExt = externalServices || {};
    return Object.entries(safeExt).map(([svc, val], idx) => {
      const total =
        val && typeof val === 'object'
          ? Object.values(val).reduce((acc, n) => acc + (Number(n) || 0), 0)
          : Number(val) || 0;
      return {
        label: svc.toUpperCase(),
        meta:
          val && typeof val === 'object'
            ? Object.entries(val)
                .map(([k, v]) => `${k}: ${v}`)
                .join(' · ')
            : undefined,
        value: total,
        color: CHART_PALETTE[idx % CHART_PALETTE.length],
      };
    });
  }, [externalServices]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-14 w-72" />
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (isError) {
    return <ErrorState title="Telemetry Unavailable" message={error?.message} onRetry={refetch} />;
  }

  const aiOps = aiOperations || {};
  const aiByType = aiOps.byOperation || {};
  const safeErrorCodes = errorCodes || {};
  const safeExternal = externalServices || {};

  return (
    <div className="space-y-7">
      <AdminPageHeader
        eyebrow="Operations // Telemetry & Cost"
        title="API Telemetry & AI Cost Ledger"
        description="In-process HTTP status breakdown, token consumption, estimated OpenRouter spend, and error frequency monitors."
        actions={
          <Button type="button" variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw size={14} className={`mr-2 ${isFetching ? 'animate-spin text-theme-accent' : ''}`} aria-hidden="true" />
            <span>Refresh Telemetry</span>
          </Button>
        }
      />

      <section className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <AdminStatCard
          label="Server Uptime"
          value={`${Math.round(data?.uptimeSeconds || 0).toLocaleString()}s`}
          hint="Current worker lifetime"
          icon={Timer}
          accentColor={CHART_PALETTE[3]}
        />
        <AdminStatCard
          label="HTTP Requests Served"
          value={Number(data?.totalRequests ?? 0).toLocaleString()}
          hint="Authenticated + public routes"
          icon={Activity}
          accentColor={CHART_PALETTE[2]}
        />
        <AdminStatCard
          label="AI Tokens Consumed"
          value={Number(aiOps.tokens?.total || 0).toLocaleString()}
          hint={`Prompt ${Number(aiOps.tokens?.prompt || 0).toLocaleString()} · Completion ${Number(
            aiOps.tokens?.completion || 0
          ).toLocaleString()}`}
          icon={Cpu}
          accentColor={CHART_PALETTE[1]}
        />
        <AdminStatCard
          featured
          label="Tracked AI Spend (USD)"
          value={`$${Number(aiOps.estimatedCostUsd ?? 0).toFixed(4)}`}
          hint={`Provider reported: $${Number(aiOps.reportedCostUsd ?? 0).toFixed(4)}`}
          icon={Coins}
          accentColor={CHART_PALETTE[0]}
        />
      </section>

      <section className="grid lg:grid-cols-12 gap-6">
        <AdminPanel
          className="lg:col-span-6"
          title="HTTP Status Distribution"
          subtitle="Traffic grouped by response status class"
        >
          <VerticalBarChart items={statusBarItems} emptyMessage="No HTTP traffic recorded yet." />
        </AdminPanel>

        <AdminPanel
          className="lg:col-span-6"
          title="AI Execution Outcomes"
          subtitle="Successes, disconnect cancellations (499), and guest quota blocks"
        >
          <DoughnutChart
            segments={outcomeSegments}
            centerLabel="AI Calls"
            emptyMessage="No AI planning calls recorded in this process."
          />
        </AdminPanel>
      </section>

      {Object.keys(aiByType).length > 0 && (
        <AdminPanel
          title="AI Workload Breakdown by Operation"
          subtitle="Per-capability execution counts and error distribution"
        >
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Object.entries(aiByType).map(([opName, opOutcomes]) => (
              <div
                key={opName}
                className="p-4 rounded-xl bg-theme-surface/65 border border-theme-border space-y-2"
              >
                <span className="text-xs font-mono font-bold text-theme-accent block">{opName}</span>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(opOutcomes).map(([k, v]) => (
                    <Badge key={k} variant="primary" className="text-[11px] font-mono">
                      {k}: <strong>{v}</strong>
                    </Badge>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </AdminPanel>
      )}

      <section className="grid lg:grid-cols-2 gap-6">
        <AdminPanel
          title="Application Error Frequencies"
          subtitle="Structured domain & validation error codes encountered"
        >
          {Object.keys(safeErrorCodes).length === 0 ? (
            <div className="flex items-center gap-2.5 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
              <span>Zero application errors recorded in the active uptime window.</span>
            </div>
          ) : (
            <div className="divide-y divide-theme-border/70 border border-theme-border rounded-xl overflow-hidden">
              {Object.entries(safeErrorCodes).map(([code, count]) => (
                <div key={code} className="flex items-center justify-between px-4 py-2.5 bg-theme-surface/40 text-xs font-mono">
                  <span className="font-semibold text-amber-700 dark:text-amber-300">{code}</span>
                  <Badge variant="warning">{count}</Badge>
                </div>
              ))}
            </div>
          )}
        </AdminPanel>

        <AdminPanel
          title="Upstream Service Call Volume"
          subtitle="External network & geocoding interactions per dependency"
        >
          <HorizontalBarChart
            items={upstreamBars}
            emptyMessage="No upstream service telemetry captured yet."
          />
          {Object.keys(safeExternal).length > 0 && (
            <details className="pt-2">
              <summary className="text-xs font-mono font-semibold text-theme-subtle hover:text-theme-text cursor-pointer">
                Inspect raw upstream counters
              </summary>
              <pre className="mt-3 text-xs font-mono text-theme-text overflow-x-auto bg-theme-surface p-4 rounded-lg border border-theme-border">
                {JSON.stringify(safeExternal, null, 2)}
              </pre>
            </details>
          )}
        </AdminPanel>
      </section>
    </div>
  );
}
