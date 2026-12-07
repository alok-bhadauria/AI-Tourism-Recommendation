import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  Copy,
  Download,
  HardDriveDownload,
  MapPin,
  Printer,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Square,
  Users,
} from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import api from '../../utils/api';
import { useAiOperation } from '../../utils/useAiOperation';
import { getDestinationImage } from '../../utils/destinationMedia';
import { formatMoney } from '../../utils/formatters';
import {
  downloadOfflineTripJson,
  getOfflineTripKit,
  saveOfflineTripKit,
} from '../../utils/offlineTripKit';
import { useTranslation } from '../../i18n';
import { useUiStore } from '../../store/uiStore';
import { useToast } from '../../components/ui/ToastProvider';
import { BackpackTab } from '../../components/trip/BackpackTab';
import { BudgetTab } from '../../components/trip/BudgetTab';
import { ConnectivityTab } from '../../components/trip/ConnectivityTab';
import { ItineraryMapTab } from '../../components/trip/ItineraryMapTab';
import { LocalDiscoveryTab } from '../../components/trip/LocalDiscoveryTab';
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
  Modal,
  Select,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/primitives';

export default function TripWorkspacePage() {
  const { tripId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const autoGenStartedRef = useRef(false);
  const { showToast } = useToast();
  const { language } = useUiStore();
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState('itinerary');
  const [genInstructions, setGenInstructions] = useState('');
  const [shareOpen, setShareOpen] = useState(false);
  const [shareUrl, setShareUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [offlineKit, setOfflineKit] = useState(null);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['trip-detail', tripId],
    queryFn: async () => (await api.get(`/trips/${tripId}`)).data,
  });

  useEffect(() => {
    let active = true;
    getOfflineTripKit(tripId).then((cached) => {
      if (active && cached) setOfflineKit(cached);
    });
    return () => {
      active = false;
    };
  }, [tripId]);

  const effectiveData = data || (isError && offlineKit ? { trip: offlineKit.trip, package: offlineKit.package } : null);
  const trip = effectiveData?.trip;
  const pkg = effectiveData?.package;
  const isOfflineView = !data && Boolean(offlineKit);

  const { data: destData } = useQuery({
    queryKey: ['trip-destination', trip?.destinationSlug || trip?.destId],
    queryFn: async () =>
      (await api.get(`/destinations/${trip.destinationSlug || trip.destId}`)).data,
    enabled: Boolean(trip?.destinationSlug || trip?.destId) && !isOfflineView,
  });

  const { data: packingTemplates = [] } = useQuery({
    queryKey: ['packing-templates'],
    queryFn: async () => (await api.get('/packing-templates')).data,
    enabled: !isOfflineView,
  });

  const destinationCoords =
    destData?.geoCoords?.coordinates || offlineKit?.destination?.geoCoords?.coordinates;

  const generateAiOp = useAiOperation({ cooldownMs: 1500 });

  const patchItineraryMutation = useMutation({
    mutationFn: async (payload) => (await api.patch(`/itineraries/${pkg.id}`, payload)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
      showToast('success', 'Saved', 'Itinerary changes saved.');
    },
    onError: (err) => {
      showToast('error', 'Update Failed', err.message);
    },
  });

  const regenDayAiOp = useAiOperation({ cooldownMs: 1500 });
  const regenSectionAiOp = useAiOperation({ cooldownMs: 1500 });

  const addMarkerMutation = useMutation({
    mutationFn: async (markerPayload) =>
      (await api.post(`/itineraries/${pkg.id}/markers`, markerPayload)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
      showToast('success', 'Custom Pin Saved', 'Added your custom marker to the trip map.');
    },
    onError: (err) => showToast('error', 'Could not save marker', err.message),
  });

  const patchMarkerMutation = useMutation({
    mutationFn: async ({ markerId, payload }) =>
      (await api.patch(`/itineraries/${pkg.id}/markers/${markerId}`, payload)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
      showToast('success', 'Pin Updated', 'Custom marker saved.');
    },
    onError: (err) => showToast('error', 'Marker Update Failed', err.message),
  });

  const deleteMarkerMutation = useMutation({
    mutationFn: async (markerId) =>
      (await api.delete(`/itineraries/${pkg.id}/markers/${markerId}`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
      showToast('success', 'Pin Removed', 'Custom marker deleted.');
    },
    onError: (err) => showToast('error', 'Marker Delete Failed', err.message),
  });

  const updateRouteAiOp = useAiOperation({ cooldownMs: 1500 });

  const createTemplateMutation = useMutation({
    mutationFn: async (tplPayload) => (await api.post('/packing-templates', tplPayload)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packing-templates'] });
      showToast('success', 'Template Saved', 'Reusable 9-category packing template saved.');
    },
    onError: (err) => showToast('error', 'Template Save Failed', err.message),
  });

  const deleteTemplateMutation = useMutation({
    mutationFn: async (templateId) => (await api.delete(`/packing-templates/${templateId}`)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['packing-templates'] });
      showToast('success', 'Template Deleted', 'Removed saved packing template.');
    },
    onError: (err) => showToast('error', 'Delete Failed', err.message),
  });

  const shareMutation = useMutation({
    mutationFn: async () => (await api.post(`/trips/${tripId}/share`)).data,
    onSuccess: (res) => {
      const origin = window.location.origin;
      const full = `${origin}/trips/shared/${res.shareToken}`;
      setShareUrl(full);
      setShareOpen(true);
      queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
    },
    onError: (err) => {
      showToast('error', 'Share Link Failed', err.message);
    },
  });

  const statusMutation = useMutation({
    mutationFn: async (status) => (await api.patch(`/trips/${tripId}`, { status })).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      showToast('success', 'Trip Status Updated', 'Workflow state updated cleanly.');
    },
    onError: (err) => showToast('error', 'Status Update Failed', err.message),
  });

  const handleSaveOfflineKit = async () => {
    try {
      const saved = await saveOfflineTripKit({ trip, pkg, destination: destData || null });
      setOfflineKit(saved);
      showToast('success', 'Offline Trip Kit Saved', 'Complete structured trip stored in browser IndexedDB.');
    } catch (err) {
      showToast('error', 'Offline Save Failed', err.message);
    }
  };

  const handleApplyTemplate = (template) => {
    if (!pkg?.id || !template?.categories) return;
    const existingNames = new Set(
      Object.values(pkg.backpack || {})
        .flat()
        .map((entry) => String(entry.item || '').toLowerCase())
    );
    const updates = [];
    Object.entries(template.categories).forEach(([bucket, entries]) => {
      (entries || []).forEach((entry) => {
        const label = String(entry.item || '').trim();
        if (label && !existingNames.has(label.toLowerCase())) {
          existingNames.add(label.toLowerCase());
          updates.push({
            action: 'add',
            bucket,
            item: label,
            categoryNote: entry.categoryNote || `From template: ${template.name}`,
          });
        }
      });
    });
    if (updates.length === 0) {
      showToast('info', 'Already Included', 'All items from that template are already in this checklist.');
      return;
    }
    patchItineraryMutation.mutate({ backpackUpdates: updates });
  };

  const isAiRunning =
    generateAiOp.isRunning ||
    regenDayAiOp.isRunning ||
    regenSectionAiOp.isRunning ||
    updateRouteAiOp.isRunning;

  const isAiLocked =
    generateAiOp.isRunning ||
    generateAiOp.isCoolingDown ||
    regenDayAiOp.isRunning ||
    regenDayAiOp.isCoolingDown ||
    regenSectionAiOp.isRunning ||
    regenSectionAiOp.isCoolingDown ||
    updateRouteAiOp.isRunning ||
    updateRouteAiOp.isCoolingDown;

  const stopActiveAi = () => {
    generateAiOp.stop();
    regenDayAiOp.stop();
    regenSectionAiOp.stop();
    updateRouteAiOp.stop();
  };

  const triggerGenerate = (instructions) => {
    if (isAiLocked) return;
    generateAiOp.run(
      async (signal) =>
        (
          await api.post(
            `/trips/${tripId}/generate`,
            { instructions: instructions?.trim() || undefined },
            { signal, timeout: 120000 }
          )
        ).data,
      {
        label: 'Generate trip plan',
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
          queryClient.invalidateQueries({ queryKey: ['trips'] });
          setGenInstructions('');
          showToast('success', 'Trip Plan Generated', 'All planner stages completed.');
        },
        onError: (err) => {
          showToast('error', 'Generation Failed', err.recoveryHint || err.message);
        },
      }
    );
  };

  useEffect(() => {
    const wantsAuto = searchParams.get('autoGenerate') === '1';
    if (wantsAuto && !isLoading && trip && !pkg && !isOfflineView && !autoGenStartedRef.current) {
      autoGenStartedRef.current = true;
      setSearchParams({}, { replace: true });
      triggerGenerate('');
    }
  });

  const triggerRegenDay = (dayNumber, instructions) => {
    if (isAiLocked || !pkg?.id) return;
    regenDayAiOp.run(
      async (signal) =>
        (
          await api.post(
            `/itineraries/${pkg.id}/regenerate-day`,
            {
              dayNumber,
              instructions: instructions?.trim() || undefined,
            },
            { signal, timeout: 120000 }
          )
        ).data,
      {
        label: `Regenerate Day ${dayNumber}`,
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
          showToast('success', `Day ${dayNumber} Updated`, 'Day plan regenerated.');
        },
        onError: (err) => {
          showToast('error', 'Day Regeneration Failed', err.recoveryHint || err.message);
        },
      }
    );
  };

  const triggerRegenSection = (sectionKey, instructions) => {
    if (isAiLocked || !pkg?.id) return;
    regenSectionAiOp.run(
      async (signal) =>
        (
          await api.post(
            `/itineraries/${pkg.id}/sections/${sectionKey}/regenerate`,
            {
              instructions: instructions?.trim() || undefined,
            },
            { signal, timeout: 120000 }
          )
        ).data,
      {
        label: `Update ${sectionKey}`,
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
          showToast('success', 'Section Updated', `Updated ${sectionKey} cleanly.`);
        },
        onError: (err) => {
          showToast('error', 'Section Update Failed', err.recoveryHint || err.message);
        },
      }
    );
  };

  const triggerUpdateRoute = ({ originLocation, waypoints, preferredTransportModes }) => {
    if (isAiLocked || !pkg?.id) return;
    updateRouteAiOp.run(
      async (signal) => {
        await api.patch(
          `/trips/${tripId}`,
          {
            originLocation: originLocation || null,
            waypoints,
            preferredTransportModes,
          },
          { signal }
        );
        await api.post(
          `/itineraries/${pkg.id}/sections/connectivity/regenerate`,
          {
            instructions: `Recalculate multi-modal segments from ${originLocation || 'origin'} via ${(waypoints || []).join(', ')}`,
          },
          { signal }
        );
        return (
          await api.post(`/itineraries/${pkg.id}/sections/dayPlans/regenerate`, {}, { signal })
        ).data;
      },
      {
        label: 'Rebuild route and day plans',
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: ['trip-detail', tripId] });
          queryClient.invalidateQueries({ queryKey: ['trips'] });
          showToast('success', 'Route & Schedule Rebuilt', 'Updated connectivity segments and day plans.');
        },
        onError: (err) => {
          showToast('error', 'Route Rebuild Failed', err.recoveryHint || err.message);
        },
      }
    );
  };

  const isMutating =
    isAiLocked ||
    patchItineraryMutation.isPending ||
    addMarkerMutation.isPending ||
    patchMarkerMutation.isPending ||
    deleteMarkerMutation.isPending ||
    createTemplateMutation.isPending ||
    deleteTemplateMutation.isPending;

  const copyShareUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('info', 'Copy Link', 'Copy the share link directly from the input field.');
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-44 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (isError && !effectiveData) {
    return <ErrorState title="Could Not Load Trip Planner" message={error?.message} onRetry={refetch} />;
  }

  return (
    <div className="space-y-8">
      {isOfflineView && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/12 px-4 py-3 text-xs text-theme-text flex items-center justify-between gap-2">
          <span>
            Viewing cached Offline Trip Kit (saved {new Date(offlineKit.cachedAt).toLocaleString()}). Reconnect to sync edits.
          </span>
          <Button size="sm" variant="secondary" onClick={() => refetch()}>
            Reconnect
          </Button>
        </div>
      )}

      <div className="bg-theme-elevated border border-theme-border rounded-xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <div className="hidden sm:block photo-frame w-24 h-24 rounded-lg border border-theme-border shrink-0">
            <img
              src={getDestinationImage(destData || { slug: trip.destinationSlug, name: trip.destinationName })}
              alt={trip.destinationName}
              className="w-full h-full object-cover"
            />
          </div>
          <div>
            <Link
              to="/trips"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-theme-subtle hover:text-theme-accent mb-1.5"
            >
              <ArrowLeft size={13} /> Back to My Trips
            </Link>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-theme-text">
                {trip.title || trip.destinationName}
              </h1>
              <Badge variant={trip.status === 'saved' || trip.status === 'completed' ? 'verified' : trip.status === 'generated' ? 'accent' : 'warning'}>
                {trip.status}
              </Badge>
              {pkg?.validationStatus && (
                <Badge variant={pkg.validationStatus === 'validated' ? 'success' : 'warning'} className="gap-1">
                  <ShieldCheck size={11} />
                  {pkg.validationStatus === 'validated' ? 'Validated Plan' : 'Adjusted Fallback'}
                </Badge>
              )}
              {trip.travelerType && (
                <Badge variant="neutral">
                  {t(`travelerTypes.${trip.travelerType}`, trip.travelerType.replace('_', ' '))}
                </Badge>
              )}
            </div>
            <p className="text-sm text-theme-subtle flex flex-wrap items-center gap-4 mt-1.5">
              <span className="inline-flex items-center gap-1">
                <MapPin size={13} className="text-theme-accent" />
                {trip.originLocation ? `${trip.originLocation} -> ` : ''}
                {trip.destinationName}
              </span>
              <span className="inline-flex items-center gap-1">
                <Calendar size={13} className="text-theme-accent" />
                {trip.durationDays} days
              </span>
              <span className="inline-flex items-center gap-1">
                <Users size={13} className="text-theme-accent" />
                {trip.groupSize || 1} {Number(trip.groupSize || 1) === 1 ? 'traveller' : 'travellers'}
              </span>
              <span className="font-mono font-semibold text-theme-text">
                {pkg?.budget?.grandTotal
                  ? `Est. ${formatMoney(pkg.budget.grandTotal, pkg.budget.currencyCode || trip.currencyCode, language)}`
                  : trip.budgetLimit
                  ? `Cap ${formatMoney(trip.budgetLimit, trip.currencyCode, language)}`
                  : trip.currencyCode}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 print:hidden">
          {!isOfflineView && (
            <Select
              size="sm"
              ariaLabel="Trip lifecycle status"
              value={trip.status}
              disabled={statusMutation.isPending}
              options={['draft', 'generated', 'saved', 'completed', 'archived'].map((st) => ({
                value: st,
                label: `Status: ${st}`,
              }))}
              onChange={(val) => statusMutation.mutate(val)}
              className="min-w-[145px]"
            />
          )}
          {pkg && (
            <>
              <Button
                variant="ghost"
                size="sm"
                icon={HardDriveDownload}
                onClick={handleSaveOfflineKit}
              >
                Save Offline
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={Download}
                onClick={() => downloadOfflineTripJson({ trip, pkg })}
              >
                {t('workspace.exportJson')}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                icon={Printer}
                onClick={() => window.print()}
              >
                {t('workspace.printDossier')}
              </Button>
              {!isOfflineView && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Share2}
                  loading={shareMutation.isPending}
                  onClick={() => shareMutation.mutate()}
                >
                  {t('workspace.shareTrip')}
                </Button>
              )}
            </>
          )}
          {!isOfflineView && (
            <div className="flex items-center gap-2">
              {isAiRunning && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={Square}
                  onClick={stopActiveAi}
                  className="border-rose-500/40 text-rose-600 dark:text-rose-400"
                >
                  {t('aiGuard.stopGeneration')}
                </Button>
              )}
              <Button
                variant={pkg ? 'secondary' : 'primary'}
                size="sm"
                icon={pkg ? RefreshCw : Sparkles}
                loading={generateAiOp.isRunning}
                disabled={isAiLocked}
                onClick={() => triggerGenerate(genInstructions)}
              >
                {pkg ? t('workspace.regenerateAi') : 'Generate Full Trip Plan'}
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Empty State Before First Generation */}
      {!pkg ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles size={18} className="text-theme-accent" />
              Generate Your Complete Trip Plan
            </CardTitle>
            <CardDescription>
              IntelliWander&apos;s multi-stage AI planner will synthesize multi-modal route segments, a realistic day-by-day itinerary with Plan B alternatives, a 9-category packing checklist, 10-category group budget with live FX &amp; provenance tags, weather advisories, and local OSM POIs.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Input
              label="Optional Planning Guidance"
              placeholder="e.g., Focus on slow morning photography, vegetarian local cuisine, and sunrise viewpoints"
              value={genInstructions}
              onChange={(e) => setGenInstructions(e.target.value)}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                size="lg"
                icon={Sparkles}
                loading={generateAiOp.isRunning}
                disabled={isAiLocked}
                onClick={() => triggerGenerate(genInstructions)}
              >
                Generate Complete Plan Now
              </Button>
              {generateAiOp.isRunning && (
                <Button
                  size="lg"
                  variant="secondary"
                  icon={Square}
                  onClick={generateAiOp.stop}
                  className="border-rose-500/40 text-rose-600 dark:text-rose-400"
                >
                  {t('aiGuard.stopGeneration')}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Overview & Validation Warnings */}
          <Card>
            <CardContent className="p-5 space-y-3">
              {pkg.overview?.summary && (
                <p className="text-sm text-theme-text leading-relaxed">{pkg.overview.summary}</p>
              )}
              {(pkg.overview?.suitabilityHighlights || pkg.overview?.highlights || []).length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {(pkg.overview?.suitabilityHighlights || pkg.overview?.highlights || []).map((hl, idx) => (
                    <Badge key={idx} variant="neutral">
                      {hl}
                    </Badge>
                  ))}
                </div>
              )}
              {(pkg.validationWarnings || []).length > 0 && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                  <span className="font-bold flex items-center gap-1.5">
                    <AlertTriangle size={13} /> Planning Validation Notes
                  </span>
                  <ul className="list-disc list-inside space-y-0.5">
                    {pkg.validationWarnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </CardContent>
          </Card>

          {/* 5 Workspace Tabs */}
          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
            <TabsList className="w-full justify-start print:hidden">
              <TabsTrigger value="itinerary">
                {t('workspace.tabs.itinerary')} ({pkg.dayPlans?.length || 0}d)
              </TabsTrigger>
              <TabsTrigger value="connectivity">{t('workspace.tabs.connectivity')}</TabsTrigger>
              <TabsTrigger value="backpack">{t('workspace.tabs.backpack')}</TabsTrigger>
              <TabsTrigger value="budget">{t('workspace.tabs.budget')}</TabsTrigger>
              <TabsTrigger value="local">{t('workspace.tabs.local')}</TabsTrigger>
            </TabsList>

            <TabsContent value="itinerary">
              <ItineraryMapTab
                dayPlans={pkg.dayPlans || []}
                routeSegments={pkg.routeSegments || []}
                customMarkers={pkg.customMarkers || []}
                localPoisSummary={pkg.localPoisSummary}
                unmappedStops={pkg.connectivity?.unmappedStops || []}
                currencyCode={pkg.budget?.currencyCode || trip.currencyCode}
                destinationCoords={destinationCoords}
                destinationName={trip.destinationName}
                regionType={destData?.regionType || pkg.overview?.regionType || 'region'}
                destinationWaypoints={destData?.routeWaypoints || []}
                onSaveDayPlans={!isOfflineView ? (dayPlans) => patchItineraryMutation.mutate({ dayPlans }) : undefined}
                onRegenerateDay={!isOfflineView ? triggerRegenDay : undefined}
                onRegenerateSection={
                  !isOfflineView
                    ? (instructions) => triggerRegenSection('dayPlans', instructions)
                    : undefined
                }
                onAddMarker={!isOfflineView ? (marker) => addMarkerMutation.mutate(marker) : undefined}
                onPatchMarker={
                  !isOfflineView
                    ? (markerId, payload) => patchMarkerMutation.mutate({ markerId, payload })
                    : undefined
                }
                onDeleteMarker={
                  !isOfflineView ? (markerId) => deleteMarkerMutation.mutate(markerId) : undefined
                }
                isBusy={isMutating}
                isAiRunning={isAiRunning}
                onStopAi={stopActiveAi}
              />
            </TabsContent>

            <TabsContent value="connectivity">
              <ConnectivityTab
                trip={trip}
                connectivity={pkg.connectivity}
                routeSegments={pkg.routeSegments || []}
                freshnessMeta={pkg.freshnessMeta}
                offlineSavedAt={offlineKit?.cachedAt}
                onSaveOfflineKit={handleSaveOfflineKit}
                onDownloadJsonKit={() => downloadOfflineTripJson({ trip, pkg })}
                onUpdateRoute={!isOfflineView ? triggerUpdateRoute : undefined}
                onRegenerateSection={
                  !isOfflineView
                    ? (instructions) => triggerRegenSection('connectivity', instructions)
                    : undefined
                }
                isBusy={isMutating}
                isAiRunning={isAiRunning}
                onStopAi={stopActiveAi}
              />
            </TabsContent>

            <TabsContent value="backpack">
              <BackpackTab
                backpack={pkg.backpack}
                essentials={pkg.overview?.essentials}
                travelerType={trip.travelerType || 'solo_backpacker'}
                packingTemplates={packingTemplates}
                onToggleItem={
                  !isOfflineView
                    ? (bucket, id, checked) =>
                        patchItineraryMutation.mutate({
                          backpackUpdates: [{ action: 'toggle', bucket, id, checked }],
                        })
                    : undefined
                }
                onAddCustomItem={
                  !isOfflineView
                    ? (bucket, item, categoryNote) =>
                        patchItineraryMutation.mutate({
                          backpackUpdates: [{ action: 'add', bucket, item, categoryNote }],
                        })
                    : undefined
                }
                onEditCustomItem={
                  !isOfflineView
                    ? (bucket, id, item, categoryNote, checked) =>
                        patchItineraryMutation.mutate({
                          backpackUpdates: [{ action: 'edit', bucket, id, item, categoryNote, checked }],
                        })
                    : undefined
                }
                onDeleteCustomItem={
                  !isOfflineView
                    ? (bucket, id) =>
                        patchItineraryMutation.mutate({
                          backpackUpdates: [{ action: 'delete', bucket, id }],
                        })
                    : undefined
                }
                onSaveTemplate={!isOfflineView ? (tpl) => createTemplateMutation.mutate(tpl) : undefined}
                onApplyTemplate={!isOfflineView ? handleApplyTemplate : undefined}
                onDeleteTemplate={!isOfflineView ? (id) => deleteTemplateMutation.mutate(id) : undefined}
                onRegenerateSection={
                  !isOfflineView
                    ? (instructions) => triggerRegenSection('backpack', instructions)
                    : undefined
                }
                isBusy={isMutating}
                isAiRunning={isAiRunning}
                onStopAi={stopActiveAi}
              />
            </TabsContent>

            <TabsContent value="budget">
              <BudgetTab
                budget={pkg.budget}
                fallbackCurrency={trip.currencyCode}
                budgetLimit={trip.budgetLimit}
                onOverrideItem={
                  !isOfflineView
                    ? (override) =>
                        patchItineraryMutation.mutate({
                          budgetOverrides: [override],
                        })
                    : undefined
                }
                onUpdateGroupSize={
                  !isOfflineView ? (gs) => patchItineraryMutation.mutate({ groupSize: gs }) : undefined
                }
                onRegenerateSection={
                  !isOfflineView
                    ? (instructions) => triggerRegenSection('budget', instructions)
                    : undefined
                }
                isBusy={isMutating}
                isAiRunning={isAiRunning}
                onStopAi={stopActiveAi}
              />
            </TabsContent>

            <TabsContent value="local">
              <LocalDiscoveryTab
                localPoisSummary={pkg.localPoisSummary}
                weatherContext={pkg.weatherContext}
                freshnessMeta={pkg.freshnessMeta}
                customMarkers={pkg.customMarkers || []}
                destinationCoords={destinationCoords}
                destinationName={trip.destinationName}
                regionType={destData?.regionType || pkg.overview?.regionType || 'region'}
                destinationWaypoints={destData?.routeWaypoints || []}
                onRegeneratePois={
                  !isOfflineView ? () => triggerRegenSection('localPois') : undefined
                }
                onRegenerateWeather={
                  !isOfflineView ? () => triggerRegenSection('weatherContext') : undefined
                }
                isBusy={isMutating}
                isAiRunning={isAiRunning}
                onStopAi={stopActiveAi}
              />
            </TabsContent>
          </Tabs>
        </>
      )}

      {/* Public Share Link Modal */}
      <Modal
        isOpen={shareOpen}
        onClose={() => setShareOpen(false)}
        title="Share Public Read-Only Trip Plan"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <p className="text-xs text-theme-subtle">
            Anyone with this link can view the itinerary, connectivity hubs, packing checklist, and budget summary without seeing your email or private account details.
          </p>
          <div className="flex gap-2">
            <Input value={shareUrl} readOnly />
            <Button variant="secondary" icon={copied ? Check : Copy} onClick={copyShareUrl}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
