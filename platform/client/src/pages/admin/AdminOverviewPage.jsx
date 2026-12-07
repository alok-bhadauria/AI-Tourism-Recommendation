import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Briefcase,
  Compass,
  Database,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import { Badge, Button, CardSkeleton, EmptyState, ErrorState, Skeleton } from '../../components/primitives';
import {
  DoughnutChart,
  HorizontalBarChart,
  TimeSeriesAreaChart,
} from '../../components/admin/AdminCharts';
import { CHART_PALETTE } from '../../components/admin/chartPalette';
import { AdminPageHeader, AdminPanel, AdminStatCard } from '../../components/admin/AdminPrimitives';

const RANGE_OPTIONS = [
  { label: '7D', value: 7 },
  { label: '30D', value: 30 },
  { label: '90D', value: 90 },
];

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${total % 60}s`;
  return `${total}s`;
}

function formatLabel(raw) {
  return String(raw || 'unspecified')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatRelativeTime(iso) {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  const diffMin = Math.floor((Date.now() - dt.getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function AdminOverviewPage() {
  const [days, setDays] = useState(30);
  const [trendMode, setTrendMode] = useState('activity'); // 'activity' | 'users'
  const [prefTab, setPrefTab] = useState('budget'); // 'budget' | 'traveler' | 'status'

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-overview', days],
    queryFn: async () => (await api.get('/admin/overview', { params: { days } })).data,
  });

  const analytics = data?.analytics;
  const counts = data?.counts;
  const tripBreakdown = data?.tripStatusBreakdown;

  const topDestinationBars = useMemo(
    () =>
      (analytics?.topDestinations || []).map((dest, idx) => ({
        label: dest.name,
        meta: `${dest.country} · ${formatLabel(dest.regionType)}`,
        value: dest.total,
        color: CHART_PALETTE[idx % CHART_PALETTE.length],
      })),
    [analytics]
  );

  const userCompositionSegments = useMemo(() => {
    const auth = analytics?.userBreakdown?.byAuthProvider || {};
    const active = Number(analytics?.userBreakdown?.activeCount || 0);
    const inactive = Number(analytics?.userBreakdown?.inactiveCount || 0);
    const passwordUsers = Number(auth.password || 0);
    const googleUsers = Number(auth.google || 0);

    if (passwordUsers + googleUsers === 0 && active + inactive === 0) return [];
    return [
      { label: 'Email & Password', value: passwordUsers, color: CHART_PALETTE[0] },
      { label: 'Google OAuth', value: googleUsers, color: CHART_PALETTE[2] },
      ...(inactive > 0 ? [{ label: 'Deactivated', value: inactive, color: CHART_PALETTE[4] }] : []),
    ];
  }, [analytics]);

  const activePrefBars = useMemo(() => {
    const prefs = analytics?.preferenceDistributions || {};
    const source =
      prefTab === 'budget'
        ? prefs.budgetTiers || {}
        : prefTab === 'traveler'
        ? prefs.travelerTypes || {}
        : tripBreakdown || {};

    return Object.entries(source)
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .map(([key, val], idx) => ({
        label: formatLabel(key),
        value: Number(val || 0),
        color: CHART_PALETTE[idx % CHART_PALETTE.length],
      }));
  }, [analytics, prefTab, tripBreakdown]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-14 w-80" />
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <CardSkeleton key={i} />
          ))}
        </div>
        <div className="grid lg:grid-cols-12 gap-6">
          <Skeleton className="lg:col-span-8 h-80" />
          <Skeleton className="lg:col-span-4 h-80" />
        </div>
      </div>
    );
  }

  if (isError) {
    return <ErrorState title="Admin Overview Unavailable" message={error?.message} onRetry={refetch} />;
  }

  const safeCounts = counts || {};
  const safeAnalytics = analytics || {};
  const userGrowth = safeAnalytics.userGrowth || [];
  const aiActivity = safeAnalytics.aiActivitySeries || [];
  const recentActivity = safeAnalytics.recentActivity || [];
  const regionBreakdown = safeAnalytics.regionBreakdown || {};
  const adminRoleCount = Number(safeAnalytics.userBreakdown?.byRole?.admin || 0);
  const activeCount = Number(safeAnalytics.userBreakdown?.activeCount ?? safeCounts.users ?? 0);

  return (
    <div className="space-y-7">
      <AdminPageHeader
        eyebrow="Operations // Intelligence"
        title="Platform Operations Overview"
        description="Real-time analytics across traveler accounts, AI itinerary orchestration, curated destinations, and runtime load."
        actions={
          <>
            <div
              className="inline-flex items-center p-1 rounded-lg bg-theme-surface border border-theme-border"
              role="group"
              aria-label="Analytics time range"
            >
              {RANGE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDays(opt.value)}
                  className={`px-3 py-1.5 rounded-md text-xs font-mono font-semibold transition-colors cursor-pointer ${
                    days === opt.value
                      ? 'bg-theme-elevated text-theme-accent border border-theme-border shadow-xs'
                      : 'text-theme-subtle hover:text-theme-text border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => refetch()}
              disabled={isFetching}
            >
              <RefreshCw
                size={14}
                className={`mr-2 ${isFetching ? 'animate-spin text-theme-accent' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>
          </>
        }
      />

      {/* Primary KPI Strip */}
      <section aria-label="Core platform metrics" className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <AdminStatCard
          featured
          label="Registered Users"
          value={Number(safeCounts.users ?? 0).toLocaleString()}
          hint={`${activeCount.toLocaleString()} active · ${adminRoleCount} admin`}
          icon={Users}
          accentColor={CHART_PALETTE[0]}
        />
        <AdminStatCard
          label="Planned Trips"
          value={Number(safeCounts.trips ?? 0).toLocaleString()}
          hint={`${Number(safeCounts.savedItineraries ?? 0).toLocaleString()} saved itineraries`}
          icon={Briefcase}
          accentColor={CHART_PALETTE[1]}
        />
        <AdminStatCard
          label="AI Recommendations"
          value={Number(safeCounts.recommendations ?? 0).toLocaleString()}
          hint="Ranked discovery requests"
          icon={Sparkles}
          accentColor={CHART_PALETTE[2]}
        />
        <AdminStatCard
          label="Destination Catalog"
          value={Number(safeCounts.destinations ?? 0).toLocaleString()}
          hint={`${Number(safeCounts.attractions ?? 0).toLocaleString()} mapped attractions`}
          icon={Compass}
          accentColor={CHART_PALETTE[3]}
        />
        <AdminStatCard
          label="Runtime Traffic"
          value={Number(data?.totalRequests ?? 0).toLocaleString()}
          hint={`Uptime ${formatDuration(data?.uptimeSeconds)} · ${data?.activeGuestQuotaBuckets ?? 0} guest buckets`}
          icon={Activity}
          accentColor={CHART_PALETTE[5]}
        />
      </section>

      {/* Primary Analytics Band */}
      <section className="grid lg:grid-cols-12 gap-6">
        <AdminPanel
          className="lg:col-span-8"
          title={trendMode === 'activity' ? `AI & Trip Planning Velocity (${days}d)` : `Traveler Account Growth (${days}d)`}
          subtitle={
            trendMode === 'activity'
              ? 'Daily itinerary generations and destination recommendations from persisted records'
              : 'Daily signups and cumulative registered account trajectory'
          }
          action={
            <div className="inline-flex p-1 rounded-lg bg-theme-surface border border-theme-border">
              <button
                type="button"
                onClick={() => setTrendMode('activity')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  trendMode === 'activity'
                    ? 'bg-theme-elevated text-theme-text border border-theme-border shadow-xs'
                    : 'text-theme-subtle hover:text-theme-text'
                }`}
              >
                AI Activity
              </button>
              <button
                type="button"
                onClick={() => setTrendMode('users')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  trendMode === 'users'
                    ? 'bg-theme-elevated text-theme-text border border-theme-border shadow-xs'
                    : 'text-theme-subtle hover:text-theme-text'
                }`}
              >
                User Growth
              </button>
            </div>
          }
        >
          {trendMode === 'activity' ? (
            <TimeSeriesAreaChart
              data={aiActivity}
              series={[
                { key: 'trips', label: 'Trips Planned', color: CHART_PALETTE[0] },
                { key: 'recommendations', label: 'AI Recommendations', color: CHART_PALETTE[1] },
              ]}
              emptyMessage={`No trips or AI recommendation runs recorded in the past ${days} days.`}
            />
          ) : (
            <TimeSeriesAreaChart
              data={userGrowth}
              series={[
                { key: 'cumulativeUsers', label: 'Total Accounts', color: CHART_PALETTE[2] },
                { key: 'newUsers', label: 'New Signups', color: CHART_PALETTE[3] },
              ]}
              emptyMessage={`No account registrations recorded in the past ${days} days.`}
            />
          )}
        </AdminPanel>

        <AdminPanel
          className="lg:col-span-4"
          title="Account Composition"
          subtitle="Authentication providers & active status"
        >
          <DoughnutChart
            segments={userCompositionSegments}
            centerLabel="Accounts"
            emptyMessage="No user accounts persisted yet."
          />
          <div className="pt-3 border-t border-theme-border/70 flex items-center justify-between text-xs text-theme-subtle">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-theme-accent" aria-hidden="true" />
              Admin accounts: <strong className="text-theme-text font-mono">{adminRoleCount}</strong>
            </span>
            <Link to="/admin/users" className="font-semibold text-theme-accent hover:underline">
              Manage users →
            </Link>
          </div>
        </AdminPanel>
      </section>

      {/* Secondary Travel Intelligence & Activity Band */}
      <section className="grid md:grid-cols-2 xl:grid-cols-3 gap-6">
        <AdminPanel
          title="Most Planned Destinations"
          subtitle="Ranked by combined user trips & recommendations"
          action={
            <Link to="/admin/catalog" className="text-xs font-semibold text-theme-accent hover:underline">
              Catalog →
            </Link>
          }
        >
          <HorizontalBarChart
            items={topDestinationBars}
            emptyMessage="Destinations will rank automatically as travelers generate itineraries."
          />
        </AdminPanel>

        <AdminPanel
          title="Demand & Trip Breakdown"
          subtitle="Real distributions from persisted trip metadata"
          action={
            <div className="inline-flex p-0.5 rounded-lg bg-theme-surface border border-theme-border">
              {[
                { id: 'budget', label: 'Budget' },
                { id: 'traveler', label: 'Style' },
                { id: 'status', label: 'Status' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPrefTab(tab.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    prefTab === tab.id
                      ? 'bg-theme-elevated text-theme-text border border-theme-border shadow-xs'
                      : 'text-theme-subtle hover:text-theme-text'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          }
        >
          <HorizontalBarChart
            items={activePrefBars}
            emptyMessage="No trip metadata distributions recorded yet."
          />
        </AdminPanel>

        <AdminPanel
          title="Recent Platform Activity"
          subtitle="Latest persisted itineraries and registrations"
        >
          {recentActivity.length === 0 ? (
            <EmptyState
              icon={Database}
              title="No recent records"
              description="New traveler signups and generated trip plans will stream here."
            />
          ) : (
            <ul className="divide-y divide-theme-border/60">
              {recentActivity.map((event, idx) => (
                <li key={`${event.type}-${idx}`} className="py-2.5 first:pt-0 last:pb-0 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="mt-0.5 p-1.5 rounded-lg bg-theme-surface border border-theme-border/80 shrink-0">
                      {event.type === 'user_joined' ? (
                        <UserPlus className="h-3.5 w-3.5 text-theme-accent" aria-hidden="true" />
                      ) : (
                        <Compass className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-theme-text truncate">{event.title}</p>
                      <p className="text-[11px] text-theme-subtle capitalize truncate">{event.subtitle}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <Badge variant={event.type === 'user_joined' ? 'accent' : 'primary'} className="text-[10px] py-0.5 px-1.5">
                      {event.status}
                    </Badge>
                    <span className="block text-[10px] font-mono text-theme-subtle">
                      {formatRelativeTime(event.timestamp)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </AdminPanel>
      </section>

      {/* Catalog Coverage & Quick Actions Strip */}
      <AdminPanel
        title="Curated Terrain Coverage"
        subtitle="Breakdown of curated catalog destinations by geographic archetype"
        action={
          <div className="flex items-center gap-2">
            <Link to="/admin/telemetry" className="text-xs font-semibold text-theme-accent hover:underline">
              AI Cost &amp; Telemetry
            </Link>
            <span className="text-theme-border">|</span>
            <Link to="/admin/services" className="text-xs font-semibold text-theme-accent hover:underline">
              Service Probes
            </Link>
          </div>
        }
      >
        {Object.keys(regionBreakdown).length === 0 ? (
          <p className="text-xs text-theme-subtle">No curated destinations loaded.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {Object.entries(regionBreakdown).map(([region, count], idx) => (
              <div
                key={region}
                className="p-3.5 rounded-xl bg-theme-surface/65 border border-theme-border/80 flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                  />
                  <span className="text-xs font-semibold text-theme-text capitalize truncate">
                    {formatLabel(region)}
                  </span>
                </div>
                <span className="text-sm font-mono font-bold text-theme-text tabular-nums">
                  {Number(count || 0).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </AdminPanel>
    </div>
  );
}
