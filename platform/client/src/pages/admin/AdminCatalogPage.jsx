import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, MapPin, Plus, Search, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../../utils/api';
import { useToast } from '../../components/ui/ToastProvider';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Modal,
  Select,
  Skeleton,
  TextArea,
} from '../../components/primitives';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPrimitives';

const REGION_TYPES = [
  { value: 'all', label: 'All Terrains' },
  { value: 'city', label: 'City' },
  { value: 'region', label: 'Region' },
  { value: 'trek_corridor', label: 'Trek Corridor' },
  { value: 'island', label: 'Island' },
];

const DIFFICULTY_OPTIONS = [
  { value: 'all', label: 'All Difficulties' },
  { value: 'easy', label: 'Easy' },
  { value: 'moderate', label: 'Moderate' },
  { value: 'challenging', label: 'Challenging' },
  { value: 'strenuous', label: 'Strenuous' },
];

function difficultyVariant(level) {
  if (level === 'easy') return 'verified';
  if (level === 'strenuous') return 'danger';
  if (level === 'challenging') return 'warning';
  return 'primary';
}

export default function AdminCatalogPage() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [regionFilter, setRegionFilter] = useState('all');
  const [difficultyFilter, setDifficultyFilter] = useState('all');

  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [country, setCountry] = useState('India');
  const [regionType, setRegionType] = useState('region');
  const [summary, setSummary] = useState('');
  const [tagsText, setTagsText] = useState('mountains, nature, quiet');
  const [lat, setLat] = useState('32.2396');
  const [lon, setLon] = useState('77.1887');
  const [difficultyLevel, setDifficultyLevel] = useState('moderate');

  const [page, setPage] = useState(1);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['admin-catalog-destinations', page],
    queryFn: async () => (await api.get('/destinations', { params: { page, limit: 50 } })).data,
  });

  const createDestMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/admin/destinations', {
          slug: slug.trim().toLowerCase(),
          name: name.trim(),
          country: country.trim(),
          regionType,
          summary: summary.trim(),
          tags: tagsText
            .split(',')
            .map((t) => t.trim().toLowerCase())
            .filter(Boolean),
          terrainTags: [regionType],
          difficultyLevel,
          geoCoords: {
            type: 'Point',
            coordinates: [Number(lon) || 0, Number(lat) || 0],
          },
          bestSeasons: ['spring', 'autumn'],
          baselineDailyCosts: {
            currencyCode: 'INR',
            budget: 2500,
            moderate: 5000,
            luxury: 11000,
          },
        })
      ).data,
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['admin-catalog-destinations'] });
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      setCreateOpen(false);
      setSlug('');
      setName('');
      setSummary('');
      showToast('success', 'Destination Created', `${created.name} added to curated catalog.`);
    },
    onError: (err) => {
      showToast('error', 'Create Failed', err.message);
    },
  });

  const deleteDestMutation = useMutation({
    mutationFn: async (slugOrId) => (await api.delete(`/admin/destinations/${slugOrId}`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-catalog-destinations'] });
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      setConfirmDeleteTarget(null);
      showToast('success', 'Destination Removed', 'Removed from curated catalog.');
    },
    onError: (err) => {
      showToast('error', 'Delete Failed', err.message);
    },
  });

  const destinations = useMemo(() => data?.items || [], [data]);

  const filteredDestinations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return destinations.filter((dest) => {
      if (regionFilter !== 'all' && dest.regionType !== regionFilter) return false;
      if (difficultyFilter !== 'all' && dest.difficultyLevel !== difficultyFilter) return false;
      if (q) {
        const hay = `${dest.name || ''} ${dest.slug || ''} ${dest.country || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [destinations, searchTerm, regionFilter, difficultyFilter]);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-14 w-72" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (isError) {
    return <ErrorState title="Could Not Load Catalog" message={error?.message} onRetry={refetch} />;
  }

  const total = Number(data?.total ?? destinations.length);
  const hasFilters = Boolean(searchTerm.trim() || regionFilter !== 'all' || difficultyFilter !== 'all');

  return (
    <div className="space-y-7">
      <AdminPageHeader
        eyebrow="Catalog // Curated Regions"
        title={`Curated Destination Catalog (${total.toLocaleString()})`}
        description="Inspect grounded destination entities synced with the TF-IDF recommendation index, add curated entries, or remove stale locations."
        actions={
          <Button icon={Plus} onClick={() => setCreateOpen(true)}>
            Add Destination
          </Button>
        }
      />

      <AdminPanel className="space-y-4">
        {/* Filter Toolbar */}
        <div className="grid sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-6">
            <label htmlFor="catalog-search" className="text-xs font-semibold text-theme-subtle block mb-1.5">
              Search Catalog Page
            </label>
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-theme-subtle pointer-events-none"
                aria-hidden="true"
              />
              <Input
                id="catalog-search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by destination, country, or slug..."
                className="pl-10 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="sm:col-span-3 space-y-1.5">
            <span className="text-xs font-semibold text-theme-subtle block">Terrain Archetype</span>
            <Select
              ariaLabel="Filter by region type"
              value={regionFilter}
              onChange={setRegionFilter}
              options={REGION_TYPES}
            />
          </div>

          <div className="sm:col-span-3 space-y-1.5">
            <span className="text-xs font-semibold text-theme-subtle block">Difficulty</span>
            <Select
              ariaLabel="Filter by difficulty"
              value={difficultyFilter}
              onChange={setDifficultyFilter}
              options={DIFFICULTY_OPTIONS}
            />
          </div>
        </div>

        {hasFilters && (
          <div className="flex items-center justify-between text-xs text-theme-subtle">
            <span>
              Showing <strong className="text-theme-text">{filteredDestinations.length}</strong> of{' '}
              <strong className="text-theme-text">{destinations.length}</strong> destinations on this page
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchTerm('');
                setRegionFilter('all');
                setDifficultyFilter('all');
              }}
            >
              Reset filters
            </Button>
          </div>
        )}

        {filteredDestinations.length === 0 ? (
          <EmptyState
            icon={MapPin}
            title="No destinations match filters"
            description="Adjust the search query or difficulty/terrain filters to view destinations."
          />
        ) : (
          <div className="border border-theme-border rounded-xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-theme-border bg-theme-surface/80 text-theme-subtle font-mono uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4">Destination</th>
                  <th className="py-3 px-4">Country &amp; Archetype</th>
                  <th className="py-3 px-4">Difficulty</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-theme-border/70 text-theme-text">
                {filteredDestinations.map((dest) => (
                  <tr key={dest.id} className="hover:bg-theme-surface/55 transition-colors">
                    <td className="py-3.5 px-4">
                      <span className="font-semibold text-sm text-theme-text block">{dest.name}</span>
                      <span className="text-[11px] font-mono text-theme-subtle">{dest.slug}</span>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-theme-text">{dest.country}</span>
                        <Badge variant="accent" className="capitalize">
                          {String(dest.regionType || 'region').replace('_', ' ')}
                        </Badge>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <Badge variant={difficultyVariant(dest.difficultyLevel)} className="capitalize">
                        {dest.difficultyLevel}
                      </Badge>
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/destinations/${dest.slug || dest.id}`}
                          className="p-2 rounded-lg text-theme-subtle hover:text-theme-accent hover:bg-theme-surface transition-colors"
                          title="View Public Detail"
                          aria-label={`View ${dest.name}`}
                        >
                          <ExternalLink size={15} />
                        </Link>
                        <button
                          type="button"
                          disabled={deleteDestMutation.isPending}
                          onClick={() => setConfirmDeleteTarget(dest)}
                          className="p-2 rounded-lg text-theme-subtle hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer transition-colors"
                          title="Delete Destination"
                          aria-label={`Delete ${dest.name}`}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {total > 50 && (
          <div className="flex items-center justify-between pt-2 text-xs font-mono text-theme-subtle">
            <span>
              Page {page} of {Math.ceil(total / 50)}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page * 50 >= total}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </AdminPanel>

      {/* Create Destination Modal */}
      <Modal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add Curated Destination"
        maxWidth="max-w-xl"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createDestMutation.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid sm:grid-cols-2 gap-4">
            <Input
              label="Destination Name"
              placeholder="e.g., Ziro Valley"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
            <Input
              label="URL Slug"
              placeholder="e.g., ziro-valley-arunachal"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              required
            />
          </div>

          <div className="grid sm:grid-cols-3 gap-4">
            <Input
              label="Country"
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              required
            />
            <div className="space-y-1.5">
              <span className="text-[13px] font-semibold text-theme-subtle block">Region Type</span>
              <Select
                ariaLabel="Region Type"
                value={regionType}
                options={['region', 'city', 'trek_corridor', 'island'].map((rt) => ({
                  value: rt,
                  label: rt.replace('_', ' '),
                }))}
                onChange={setRegionType}
              />
            </div>
            <div className="space-y-1.5">
              <span className="text-[13px] font-semibold text-theme-subtle block">Difficulty</span>
              <Select
                ariaLabel="Difficulty"
                value={difficultyLevel}
                options={['easy', 'moderate', 'challenging', 'strenuous'].map((dl) => ({
                  value: dl,
                  label: dl,
                }))}
                onChange={setDifficultyLevel}
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <Input
              label="Latitude"
              type="number"
              step="0.0001"
              value={lat}
              onChange={(e) => setLat(e.target.value)}
              required
            />
            <Input
              label="Longitude"
              type="number"
              step="0.0001"
              value={lon}
              onChange={(e) => setLon(e.target.value)}
              required
            />
          </div>

          <Input
            label="Tags (comma-separated)"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
          />

          <TextArea
            label="Curated Editorial Summary (min 10 chars)"
            rows={3}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            required
          />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={createDestMutation.isPending}>
              Create Destination
            </Button>
          </div>
        </form>
      </Modal>

      {/* Safe Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(confirmDeleteTarget)}
        onClose={() => setConfirmDeleteTarget(null)}
        title="Confirm Destination Removal"
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-theme-text">
            <AlertTriangle size={18} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Remove <strong>{confirmDeleteTarget?.name}</strong> from curated catalog?
              </p>
              <p className="text-theme-subtle mt-1">
                This deletes the destination document (<code className="font-mono">{confirmDeleteTarget?.slug}</code>) and refreshes the TF-IDF recommendation index.
              </p>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setConfirmDeleteTarget(null)}>
              Keep Destination
            </Button>
            <Button
              type="button"
              variant="danger"
              loading={deleteDestMutation.isPending}
              onClick={() =>
                deleteDestMutation.mutate(confirmDeleteTarget?.slug || confirmDeleteTarget?.id)
              }
            >
              Delete Destination
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
