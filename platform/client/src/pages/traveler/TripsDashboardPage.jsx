import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  Briefcase,
  Calendar,
  Compass,
  MapPin,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../../utils/api';
import { getDestinationImage } from '../../utils/destinationMedia';
import { SUPPORTED_CURRENCIES, formatMoney } from '../../utils/formatters';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { useTranslation } from '../../i18n';
import { TRAVELER_PROFILES } from '../../utils/travelerProfiles';
import { useToast } from '../../components/ui/ToastProvider';
import {
  Badge,
  Button,
  CardSkeleton,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Select,
} from '../../components/primitives';

const STATUS_BADGE = {
  draft: 'warning',
  generated: 'accent',
  saved: 'verified',
  completed: 'success',
  archived: 'neutral',
};

const TRAVEL_STYLES = [
  { id: 'relaxed', label: 'Relaxed Pace' },
  { id: 'balanced', label: 'Balanced Pace' },
  { id: 'fast_paced', label: 'Fast-Paced' },
];

export default function TripsDashboardPage() {
  const { user } = useAuthStore();
  const { language, displayCurrency } = useUiStore();
  const { t } = useTranslation();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [statusFilter, setStatusFilter] = useState('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const [destId, setDestId] = useState('');
  const [title, setTitle] = useState('');
  const [originLocation, setOriginLocation] = useState(user?.homeOrigin || '');
  const [waypointsInput, setWaypointsInput] = useState('');
  const [startDate, setStartDate] = useState('');
  const [durationDays, setDurationDays] = useState('5');
  const [currencyCode, setCurrencyCode] = useState(
    user?.preferredCurrency || displayCurrency || 'USD'
  );
  const [budgetTier, setBudgetTier] = useState('moderate');
  const [budgetLimit, setBudgetLimit] = useState('');
  const [travelStyle, setTravelStyle] = useState('balanced');
  const [travelerType, setTravelerType] = useState('solo_backpacker');
  const [groupSize, setGroupSize] = useState('1');
  const [preferredTransportModes, setPreferredTransportModes] = useState(['air', 'train', 'road', 'walking']);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['trips', statusFilter],
    queryFn: async () => {
      const params = { page: 1, limit: 30 };
      if (statusFilter !== 'all') params.status = statusFilter;
      return (await api.get('/trips', { params })).data;
    },
  });

  const { data: destListData } = useQuery({
    queryKey: ['destinations-select'],
    queryFn: async () => (await api.get('/destinations', { params: { page: 1, limit: 50 } })).data,
    enabled: createOpen,
  });

  const createTripMutation = useMutation({
    mutationFn: async () => {
      const waypoints = waypointsInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const payload = {
        destId,
        title: title.trim() || undefined,
        originLocation: originLocation.trim() || undefined,
        waypoints,
        startDate: startDate ? new Date(`${startDate}T00:00:00Z`).toISOString() : undefined,
        durationDays: Number(durationDays) || 5,
        currencyCode,
        budgetTier,
        budgetLimit: budgetLimit ? Number(budgetLimit) : undefined,
        travelStyle,
        travelerType,
        groupSize: Number(groupSize) || 1,
        preferredTransportModes,
      };
      return (await api.post('/trips', payload)).data;
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      setCreateOpen(false);
      showToast('success', 'Trip Created', `${created.title || created.destinationName} is ready.`);
      navigate(`/trips/${created.id}`);
    },
    onError: (err) => {
      showToast('error', 'Could Not Create Trip', err.message);
    },
  });

  const updateStatusMutation = useMutation({
    mutationFn: async ({ tripId, status }) => (await api.patch(`/trips/${tripId}`, { status })).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      showToast('success', 'Trip Updated', 'Trip status saved.');
    },
    onError: (err) => {
      showToast('error', 'Update Failed', err.message);
    },
  });

  const deleteTripMutation = useMutation({
    mutationFn: async (tripId) => (await api.delete(`/trips/${tripId}`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      setDeleteTarget(null);
      showToast('success', 'Trip Deleted', 'Trip and its generated package were removed.');
    },
    onError: (err) => {
      showToast('error', 'Delete Failed', err.message);
    },
  });

  const trips = data?.items || [];
  const destinations = destListData?.items || [];

  const handleCreateSubmit = (e) => {
    e.preventDefault();
    if (!destId) {
      showToast('warning', 'Destination Required', 'Select a destination from the catalog first.');
      return;
    }
    createTripMutation.mutate();
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-widest text-theme-accent">
            Trip Planner
          </span>
          <h1 className="text-3xl font-display font-extrabold text-theme-text mt-1">
            My Trips &amp; Saved Plans
          </h1>
          <p className="text-sm text-theme-subtle mt-1">
            Manage upcoming journeys, generate day-by-day plans with packing lists, and share read-only itineraries.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link to="/explore">
            <Button variant="secondary" icon={Compass}>
              Explore Destinations
            </Button>
          </Link>
          <Button icon={Plus} onClick={() => setCreateOpen(true)}>
            New Trip
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-theme-elevated border border-theme-border rounded-xl p-3">
        <div className="flex flex-wrap gap-1.5">
          {['all', 'draft', 'generated', 'saved', 'completed', 'archived'].map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold capitalize transition-colors cursor-pointer ${
                statusFilter === tab
                  ? 'bg-theme-accent text-white'
                  : 'text-theme-subtle hover:text-theme-text hover:bg-theme-bg/60'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
        <span className="text-xs text-theme-subtle font-mono px-2">
          {data?.total ?? 0} total {data?.total === 1 ? 'trip' : 'trips'}
        </span>
      </div>

      {isLoading ? (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-6">
          {[1, 2, 3].map((idx) => (
            <CardSkeleton key={idx} />
          ))}
        </div>
      ) : isError ? (
        <ErrorState title="Could Not Load Trips" message={error?.message} onRetry={refetch} />
      ) : trips.length === 0 ? (
        <EmptyState
          icon={Briefcase}
          title={statusFilter === 'all' ? 'No Trips Planned Yet' : `No ${statusFilter} Trips`}
          description="Pick a destination from Explore or start a new journey to build your day-by-day schedule, packing list, and group budget."
          actionLabel="Plan Your First Trip"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-6 stagger-grid">
          {trips.map((trip) => (
            <div
              key={trip.id}
              className="group bg-theme-elevated border border-theme-border rounded-xl overflow-hidden card-interactive hover:border-theme-accent/55 flex flex-col justify-between"
            >
              <div>
                <div className="photo-frame aspect-[16/9] w-full">
                  <img
                    src={getDestinationImage({
                      slug: trip.destinationSlug,
                      name: trip.destinationName,
                    })}
                    alt={trip.destinationName}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-2.5 right-2.5">
                    <Badge variant={STATUS_BADGE[trip.status] || 'neutral'}>{trip.status}</Badge>
                  </div>
                </div>

                <div className="p-5 space-y-4">
                  <div>
                    <h3 className="font-display font-bold text-lg text-theme-text leading-snug">
                      {trip.title || trip.destinationName}
                    </h3>
                    <p className="text-xs text-theme-subtle flex items-center gap-1.5 mt-1">
                      <MapPin size={12} className="text-theme-accent shrink-0" />
                      <span>
                        {trip.originLocation ? `${trip.originLocation} -> ` : ''}
                        {trip.destinationName}
                      </span>
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-xs bg-theme-bg border border-theme-border/70 rounded-lg p-3">
                    <div>
                      <span className="text-theme-subtle block">Duration</span>
                      <span className="font-semibold text-theme-text flex items-center gap-1 mt-0.5">
                        <Calendar size={12} className="text-theme-accent" />
                        {trip.durationDays} days
                      </span>
                    </div>
                    <div>
                      <span className="text-theme-subtle block">Style &amp; Group</span>
                      <span className="font-semibold text-theme-text capitalize mt-0.5 block truncate">
                        {t(`travelerTypes.${trip.travelerType || 'solo_backpacker'}`, (trip.travelStyle || 'balanced').replace('_', ' '))}
                        {(trip.groupSize || 1) > 1 ? ` · ${trip.groupSize} pax` : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-theme-subtle block">Est. Cost</span>
                      <span className="font-mono font-semibold text-theme-text mt-0.5 block">
                        {trip.estimatedTotalCost
                          ? formatMoney(trip.estimatedTotalCost, trip.currencyCode, language)
                          : 'Estimate not generated yet'}
                      </span>
                    </div>
                    <div>
                      <span className="text-theme-subtle block">Budget Cap</span>
                      <span className="font-mono font-semibold text-theme-text mt-0.5 block">
                        {trip.budgetLimit
                          ? formatMoney(trip.budgetLimit, trip.currencyCode, language)
                          : 'No ceiling'}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="px-5 py-3.5 bg-theme-surface/55 border-t border-theme-border/70 space-y-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="flex items-center gap-1.5 text-theme-subtle">
                    <Sparkles
                      size={12}
                      className={trip.hasPackage ? 'text-emerald-500' : 'text-amber-500'}
                    />
                    {trip.hasPackage ? 'Knowledge Package Ready' : 'Draft — Generate Package'}
                  </span>
                  {trip.startDate && (
                    <span className="font-mono text-theme-subtle">
                      {new Date(trip.startDate).toLocaleDateString()}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <Link to={`/trips/${trip.id}`} className="flex-1">
                    <Button variant="primary" size="sm" className="w-full">
                      {trip.hasPackage ? 'Open Package' : 'Build Package'}
                    </Button>
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    title={trip.status === 'archived' ? 'Restore to Draft' : 'Archive Trip'}
                    onClick={() =>
                      updateStatusMutation.mutate({
                        tripId: trip.id,
                        status: trip.status === 'archived' ? 'draft' : 'archived',
                      })
                    }
                  >
                    <Archive size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="Delete Trip"
                    className="text-rose-500 hover:text-rose-600"
                    onClick={() => setDeleteTarget(trip)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create New Trip Modal */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Plan a New Journey"
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-theme-text block">Destination *</span>
            <Select
              ariaLabel="Destination"
              placeholder="Select curated destination…"
              value={destId}
              options={destinations.map((dest) => ({
                value: dest.id,
                label: `${dest.name} — ${dest.country}`,
                hint: (dest.regionType || '').replace('_', ' '),
              }))}
              onChange={setDestId}
            />
          </div>

          <Input
            label="Trip Title (optional)"
            placeholder="e.g., Autumn Himalayan Ridge Expedition"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />

          <div className="grid sm:grid-cols-2 gap-4">
            <Input
              label="Departure / Home Origin"
              placeholder="e.g., Delhi, Mumbai, London"
              value={originLocation}
              onChange={(e) => setOriginLocation(e.target.value)}
            />
            <Input
              label="Target Start Date (optional)"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </div>

          <Input
            label="Intermediate Waypoints (comma separated, optional)"
            placeholder="e.g., Agra, Jaipur"
            value={waypointsInput}
            onChange={(e) => setWaypointsInput(e.target.value)}
          />

          <div className="grid sm:grid-cols-4 gap-4">
            <Input
              label="Duration (Days)"
              type="number"
              min="1"
              max="30"
              value={durationDays}
              onChange={(e) => setDurationDays(e.target.value)}
            />
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-theme-text block">Budget Comfort Tier</span>
              <Select
                ariaLabel="Budget Comfort Tier"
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
              label="Budget Ceiling (optional)"
              type="number"
              min="10"
              placeholder="e.g., 10000"
              value={budgetLimit}
              onChange={(e) => setBudgetLimit(e.target.value)}
            />
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-theme-text block">{t('preferences.travelerType')}</span>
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
            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-theme-text block">Travel Pace &amp; Style</span>
              <Select
                ariaLabel="Travel Pace and Style"
                value={travelStyle}
                options={TRAVEL_STYLES.map((s) => ({ value: s.id, label: s.label }))}
                onChange={setTravelStyle}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-theme-text block">{t('preferences.preferredModes')}</span>
            <div className="flex flex-wrap gap-1.5">
              {['air', 'train', 'road', 'walking', 'hiking_trail'].map((mode) => {
                const active = preferredTransportModes.includes(mode);
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() =>
                      setPreferredTransportModes((prev) =>
                        prev.includes(mode) ? prev.filter((m) => m !== mode) : [...prev, mode]
                      )
                    }
                    className={`px-2.5 py-1 rounded-md text-xs font-semibold capitalize border cursor-pointer ${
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

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createTripMutation.isPending}>
              Create &amp; Start Planning
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Trip?"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-theme-subtle">
            Are you sure you want to permanently remove{' '}
            <strong className="text-theme-text">
              {deleteTarget?.title || deleteTarget?.destinationName}
            </strong>{' '}
            and its Trip Knowledge Package? Shared links will immediately stop working.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
              Keep Trip
            </Button>
            <Button
              variant="danger"
              loading={deleteTripMutation.isPending}
              onClick={() => deleteTripMutation.mutate(deleteTarget.id)}
            >
              Delete Permanently
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
