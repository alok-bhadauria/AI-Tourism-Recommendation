import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calendar, Globe, MapPin } from 'lucide-react';
import { useParams } from 'react-router-dom';
import api from '../../utils/api';
import { getDestinationImage } from '../../utils/destinationMedia';
import { formatDistance, formatElevation, formatMoney } from '../../utils/formatters';
import { useUiStore } from '../../store/uiStore';
import { localizePlaceLabel } from '../../i18n/placeNames';
import { LeafletMap } from '../../components/maps/LeafletMap';
import { Badge, Card, ErrorState, Skeleton } from '../../components/primitives';

export default function SharedTripPage() {
  const { shareToken } = useParams();
  const { unitSystem, language } = useUiStore();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['shared-trip', shareToken],
    queryFn: async () => (await api.get(`/trips/shared/${shareToken}`)).data,
  });

  if (isLoading) {
    return (
      <div className="page-container py-12 space-y-4">
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="page-container py-14">
        <ErrorState
          title="Shared Itinerary Unavailable"
          message={error?.message}
          recoveryHint={error?.recoveryHint}
          onRetry={() => refetch()}
        />
      </div>
    );
  }

  const pkg = data.package || {};
  const dayPlans = pkg.dayPlans || [];
  const budget = pkg.budget || {};

  return (
    <div className="page-container py-8 sm:py-10 space-y-8">
      {/* Banner Header with Contextual Destination Photograph */}
      <div className="bg-theme-elevated border border-theme-border rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        <div className="photo-frame lg:col-span-4 aspect-[16/10] lg:aspect-auto">
          <img
            src={getDestinationImage({
              name: data.destinationName,
              regionType: pkg.overview?.regionType,
              terrainTags: pkg.overview?.terrainTags,
            })}
            alt={data.destinationName}
            className="w-full h-full object-cover"
          />
        </div>
        <div className="lg:col-span-8 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <Badge variant="accent">
              <Globe size={12} />
              <span>Read-Only Shared Trip Plan</span>
            </Badge>
            <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-theme-text">
              {data.title}
            </h1>
            <p className="text-sm text-theme-subtle flex items-center gap-2">
              <MapPin size={14} className="text-theme-accent shrink-0" />
              <span>
                {data.destinationName} ({localizePlaceLabel(data.country, language)}) · {data.durationDays} days ·{' '}
                <span className="capitalize">{data.travelStyle?.replace('_', ' ')}</span>
              </span>
            </p>
          </div>

          {budget.grandTotal != null && (
            <div className="p-4 rounded-xl bg-theme-bg border border-theme-border shrink-0">
              <p className="text-xs font-mono text-theme-subtle">Estimated Package Budget</p>
              <p className="font-mono font-extrabold text-2xl text-theme-text mt-0.5">
                {formatMoney(budget.grandTotal, budget.currencyCode || data.currencyCode, language)}
              </p>
            </div>
          )}
        </div>
      </div>

      {dayPlans.length > 0 && (
        <LeafletMap
          waypoints={dayPlans
            .filter((d) => Array.isArray(d.coords))
            .map((d) => ({
              name: d.title,
              coords: d.coords,
              elevation_m: d.elevationM,
            }))}
          routeSegments={pkg.routeSegments || []}
          customMarkers={pkg.customMarkers || []}
          heightClass="h-[360px]"
        />
      )}

      <div className="space-y-4">
        {dayPlans.map((day) => (
          <Card key={day.dayNumber} className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="font-display font-bold text-lg text-theme-text flex items-center gap-2">
                <Calendar size={16} className="text-theme-accent" />
                <span>{day.title}</span>
              </h3>
              <Badge variant="secondary">
                {formatDistance(day.distanceKm, unitSystem)}{' '}
                {day.elevationM ? `· ${formatElevation(day.elevationM, unitSystem)}` : ''}
              </Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {(day.activities || []).map((act, idx) => (
                <div key={idx} className="p-3.5 rounded-lg bg-theme-bg border border-theme-border text-sm">
                  <span className="font-mono text-xs text-theme-accent font-bold">
                    {act.timeSlot}
                  </span>
                  <p className="font-semibold text-theme-text mt-1">{act.title}</p>
                  {act.notes && <p className="text-xs text-theme-subtle mt-1 leading-relaxed">{act.notes}</p>}
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
