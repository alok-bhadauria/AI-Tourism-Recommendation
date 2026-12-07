import React, { useMemo, useState } from 'react';
import {
  BedDouble,
  Clock,
  Compass,
  Edit3,
  ExternalLink,
  MapPin,
  Mountain,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Square as SquareIcon,
  Trash2,
  X,
} from 'lucide-react';
import { formatDistance, formatElevation, formatMoney } from '../../utils/formatters';
import { useTranslation } from '../../i18n';
import { useUiStore } from '../../store/uiStore';
import { CUSTOM_MARKER_CATEGORIES, DAY_ROUTE_COLORS, getOsmDirectionsUrl, resolvePoiMeta } from '../maps/mapIcons';
import { LeafletMap } from '../maps/LeafletMap';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Select } from '../primitives';

export function ItineraryMapTab({
  dayPlans = [],
  routeSegments = [],
  customMarkers = [],
  localPoisSummary,
  unmappedStops = [],
  currencyCode = 'USD',
  destinationCoords,
  destinationName = 'Destination',
  regionType = 'region',
  destinationWaypoints = [],
  onSaveDayPlans,
  onRegenerateDay,
  onRegenerateSection,
  onAddMarker,
  onPatchMarker,
  onDeleteMarker,
  isBusy = false,
  isAiRunning = false,
  onStopAi,
}) {
  const [selectedDayNum, setSelectedDayNum] = useState(dayPlans[0]?.dayNumber || 1);
  const [poiFilter, setPoiFilter] = useState('all');
  const { unitSystem, language } = useUiStore();
  const { t } = useTranslation();
  const [editingDay, setEditingDay] = useState(null);
  const [dayPrompt, setDayPrompt] = useState('');
  const [sectionPrompt, setSectionPrompt] = useState('');

  // Custom marker UI state
  const [dropPinActive, setDropPinActive] = useState(false);
  const [pendingPinCoords, setPendingPinCoords] = useState(null);
  const [newPinName, setNewPinName] = useState('');
  const [newPinNote, setNewPinNote] = useState('');
  const [newPinCategory, setNewPinCategory] = useState('custom_user');
  const [editingMarkerId, setEditingMarkerId] = useState(null);
  const [editMarkerName, setEditMarkerName] = useState('');
  const [editMarkerNote, setEditMarkerNote] = useState('');
  const [editMarkerCategory, setEditMarkerCategory] = useState('custom_user');

  const activeDay = useMemo(
    () => dayPlans.find((d) => d.dayNumber === selectedDayNum) || dayPlans[0],
    [dayPlans, selectedDayNum]
  );

  const flatPois = useMemo(() => {
    const rawCats = localPoisSummary?.categories || {};
    const seen = new Set();
    const list = [];
    Object.values(rawCats)
      .flat()
      .forEach((poi) => {
        if (poi && poi.id && !seen.has(poi.id)) {
          seen.add(poi.id);
          list.push(poi);
        }
      });
    return list;
  }, [localPoisSummary]);

  const poiTypeCounts = useMemo(() => {
    const counts = {};
    flatPois.forEach((p) => {
      const k = p.poiType || 'attraction';
      counts[k] = (counts[k] || 0) + 1;
    });
    return counts;
  }, [flatPois]);

  const filteredMapPois = useMemo(() => {
    if (poiFilter === 'all') return flatPois;
    return flatPois.filter((p) => (p.poiType || 'attraction') === poiFilter);
  }, [flatPois, poiFilter]);

  const handleAddPoiToItinerary = (poi) => {
    if (!onSaveDayPlans || !poi || dayPlans.length === 0) return;
    const targetDayNumber = selectedDayNum === 'all' ? dayPlans[0].dayNumber : selectedDayNum;
    const updatedDays = dayPlans.map((d) => {
      if (d.dayNumber !== targetDayNumber) return d;
      const exists = (d.activities || []).some(
        (act) => String(act.title || '').toLowerCase() === String(poi.name || '').toLowerCase()
      );
      if (exists) return d;
      return {
        ...d,
        activities: [
          ...(d.activities || []),
          {
            timeSlot: 'Flexible',
            title: poi.name,
            category: poi.poiType || 'attraction',
            coords: poi.coords,
            estimatedCost: 0,
            notes: 'Added from interactive trip map.',
          },
        ],
      };
    });
    onSaveDayPlans(updatedDays);
  };

  const mapWaypoints = useMemo(() => {
    const pts = [];
    const seenCoordTitle = new Set();
    const daysToPlot = selectedDayNum === 'all' ? dayPlans : activeDay ? [activeDay] : [];
    daysToPlot.forEach((d) => {
      const dayColor = DAY_ROUTE_COLORS[(Math.max(1, d.dayNumber || 1) - 1) % DAY_ROUTE_COLORS.length];
      if (Array.isArray(d.coords) && d.coords.length === 2) {
        pts.push({
          name: `Day ${d.dayNumber}: ${d.title || d.endPoint || 'Stop'}`,
          subtitle: d.accommodationHint || `Day ${d.dayNumber} Base`,
          coords: d.coords,
          elevation_m: d.elevationM,
          dayNumber: d.dayNumber,
          badgeLabel: `D${d.dayNumber}`,
          color: dayColor,
        });
      }
      (d.activities || []).forEach((act, aIdx) => {
        if (Array.isArray(act.coords) && act.coords.length === 2) {
          const key = `${d.dayNumber}-${act.title}`;
          if (!seenCoordTitle.has(key)) {
            seenCoordTitle.add(key);
            pts.push({
              name: `${act.title}`,
              subtitle: `Day ${d.dayNumber} · ${act.timeSlot || 'Scheduled'} (${act.category || 'activity'})`,
              note: act.notes,
              coords: act.coords,
              dayNumber: d.dayNumber,
              badgeLabel: `${d.dayNumber}.${aIdx + 1}`,
              color: dayColor,
            });
          }
        }
      });
    });

    (destinationWaypoints || []).forEach((wp, idx) => {
      if (Array.isArray(wp.coords) && wp.coords.length === 2) {
        const dup = pts.some((p) => String(p.name).toLowerCase().includes(String(wp.name || '').toLowerCase()));
        if (!dup) {
          pts.push({
            name: wp.name,
            subtitle: `${destinationName} Landmark Waypoint`,
            coords: wp.coords,
            elevation_m: wp.elevation_m,
            badgeLabel: `W${idx + 1}`,
            color: '#475569',
          });
        }
      }
    });
    return pts;
  }, [dayPlans, activeDay, selectedDayNum, destinationWaypoints, destinationName]);

  const dayZones = useMemo(() => {
    const daysToPlot = selectedDayNum === 'all' ? dayPlans : activeDay ? [activeDay] : [];
    return daysToPlot
      .map((d) => {
        const dayColor = DAY_ROUTE_COLORS[(Math.max(1, d.dayNumber || 1) - 1) % DAY_ROUTE_COLORS.length];
        const actLatLngs = (d.activities || [])
          .filter((a) => Array.isArray(a.coords) && a.coords.length === 2)
          .map((a) => [a.coords[1], a.coords[0]]);
        const fallbackCenter =
          Array.isArray(d.coords) && d.coords.length === 2
            ? [d.coords[1], d.coords[0]]
            : actLatLngs[0] || null;
        if (!fallbackCenter && actLatLngs.length === 0) return null;
        const avgLat = actLatLngs.length
          ? actLatLngs.reduce((s, ll) => s + ll[0], 0) / actLatLngs.length
          : fallbackCenter[0];
        const avgLon = actLatLngs.length
          ? actLatLngs.reduce((s, ll) => s + ll[1], 0) / actLatLngs.length
          : fallbackCenter[1];
        return {
          dayNumber: d.dayNumber,
          label: `Day ${d.dayNumber} Zone · ${d.endPoint || destinationName}`,
          center: [avgLat, avgLon],
          radiusMeters: selectedDayNum === 'all' ? 1800 : 2600,
          pathLatLngs: actLatLngs,
          color: dayColor,
        };
      })
      .filter(Boolean);
  }, [dayPlans, activeDay, selectedDayNum, destinationName]);

  const regionOverlay = useMemo(() => {
    if (!Array.isArray(destinationCoords) || destinationCoords.length !== 2) return null;
    return {
      center: [destinationCoords[1], destinationCoords[0]],
      regionType,
      label: `${destinationName} Exploration Region`,
    };
  }, [destinationCoords, regionType, destinationName]);

  const mapCenter = useMemo(() => {
    if (mapWaypoints[0]?.coords?.length === 2) {
      return [mapWaypoints[0].coords[1], mapWaypoints[0].coords[0]];
    }
    if (Array.isArray(destinationCoords) && destinationCoords.length === 2) {
      return [destinationCoords[1], destinationCoords[0]];
    }
    return null;
  }, [mapWaypoints, destinationCoords]);

  const startEditDay = (day) => {
    setEditingDay(JSON.parse(JSON.stringify(day)));
  };

  const handleSaveEdit = () => {
    if (!editingDay || !onSaveDayPlans) return;
    const updated = dayPlans.map((d) =>
      d.dayNumber === editingDay.dayNumber ? editingDay : d
    );
    onSaveDayPlans(updated);
    setEditingDay(null);
  };

  const updateActivityField = (idx, field, value) => {
    setEditingDay((prev) => {
      const next = { ...prev };
      next.activities = (prev.activities || []).map((act, i) =>
        i === idx ? { ...act, [field]: field === 'estimatedCost' ? Number(value) || 0 : value } : act
      );
      return next;
    });
  };

  const displayDays = selectedDayNum === 'all' ? dayPlans : activeDay ? [activeDay] : [];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Pinned Map Panel on Desktop & 2K */}
        <Card className="xl:col-span-5 xl:sticky xl:top-24">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  <MapPin size={16} className="text-theme-accent" />
                  {t('workspace.interactiveMap')}
                </CardTitle>
                <CardDescription>
                  {selectedDayNum === 'all'
                    ? `All ${dayPlans.length} days & multi-modal routes`
                    : `Day ${activeDay?.dayNumber} route markers & OSM overlays`}
                </CardDescription>
              </div>
              {onAddMarker && (
                <Button
                  size="sm"
                  variant={dropPinActive ? 'primary' : 'secondary'}
                  icon={Plus}
                  onClick={() => {
                    setDropPinActive((v) => !v);
                    setPendingPinCoords(null);
                  }}
                >
                  {dropPinActive ? 'Click Map to Pin…' : t('workspace.addCustomMarker')}
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5 pt-2">
              <button
                type="button"
                onClick={() => setSelectedDayNum('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                  selectedDayNum === 'all'
                    ? 'bg-theme-accent text-white'
                    : 'bg-theme-bg border border-theme-border text-theme-subtle hover:text-theme-text'
                }`}
              >
                All Days
              </button>
              {dayPlans.map((d) => (
                <button
                  key={d.dayNumber}
                  type="button"
                  onClick={() => {
                    setEditingDay(null);
                    setSelectedDayNum(d.dayNumber);
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    selectedDayNum === d.dayNumber
                      ? 'bg-theme-accent text-white'
                      : 'bg-theme-bg border border-theme-border text-theme-subtle hover:text-theme-text'
                  }`}
                >
                  Day {d.dayNumber}
                </button>
              ))}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {flatPois.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setPoiFilter('all')}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer ${
                    poiFilter === 'all'
                      ? 'bg-theme-accent text-white border-theme-accent'
                      : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
                  }`}
                >
                  All POIs ({flatPois.length})
                </button>
                {Object.entries(poiTypeCounts).map(([catKey, cnt]) => {
                  const meta = resolvePoiMeta(catKey);
                  return (
                    <button
                      key={catKey}
                      type="button"
                      onClick={() => setPoiFilter(catKey)}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border cursor-pointer inline-flex items-center gap-1 ${
                        poiFilter === catKey
                          ? 'bg-theme-accent text-white border-theme-accent'
                          : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
                      }`}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: poiFilter === catKey ? '#ffffff' : meta.color }}
                      />
                      <span>
                        {meta.label} ({cnt})
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <LeafletMap
              center={mapCenter}
              zoom={selectedDayNum === 'all' ? 10 : 12}
              waypoints={mapWaypoints}
              pois={filteredMapPois}
              routeSegments={routeSegments}
              customMarkers={customMarkers}
              regionOverlay={regionOverlay}
              dayZones={dayZones}
              dropPinActive={dropPinActive}
              onAddPoiToItinerary={onSaveDayPlans ? handleAddPoiToItinerary : null}
              onMapClick={(coords) => {
                setPendingPinCoords(coords);
                setDropPinActive(false);
              }}
              coverageNotice={localPoisSummary?.coverageNotice}
              unmappedStops={unmappedStops}
              heightClass="h-[360px] xl:h-[440px]"
            />

            {pendingPinCoords && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newPinName.trim() || !onAddMarker) return;
                  onAddMarker({
                    name: newPinName.trim(),
                    note: newPinNote.trim(),
                    category: newPinCategory || 'custom_user',
                    coords: pendingPinCoords,
                  });
                  setPendingPinCoords(null);
                  setNewPinName('');
                  setNewPinNote('');
                  setNewPinCategory('custom_user');
                }}
                className="p-3 rounded-xl bg-theme-bg border border-theme-accent/50 space-y-2.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-theme-accent">
                    Save Pin ({pendingPinCoords[1]}, {pendingPinCoords[0]})
                  </span>
                  <button
                    type="button"
                    onClick={() => setPendingPinCoords(null)}
                    className="text-theme-subtle hover:text-theme-text cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>
                <Input
                  placeholder="Pin title (e.g., Hotel Check-In, Sunrise Spot)..."
                  value={newPinName}
                  onChange={(e) => setNewPinName(e.target.value)}
                  required
                />
                <Select
                  size="sm"
                  ariaLabel="Marker category"
                  value={newPinCategory}
                  options={CUSTOM_MARKER_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
                  onChange={setNewPinCategory}
                />
                <Input
                  placeholder="Note (optional)"
                  value={newPinNote}
                  onChange={(e) => setNewPinNote(e.target.value)}
                />
                <div className="flex justify-end gap-2">
                  <Button type="submit" size="sm" loading={isBusy}>
                    Save Custom Marker
                  </Button>
                </div>
              </form>
            )}

            {customMarkers.length > 0 && (
              <div className="space-y-2 pt-1">
                <span className="text-xs font-mono font-bold uppercase tracking-wider text-theme-subtle block">
                  {t('workspace.customMarkersTitle', { count: customMarkers.length })}
                </span>
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {customMarkers.map((m) => {
                    const isEditingPin = editingMarkerId === m.id;
                    const dirUrl = getOsmDirectionsUrl(m.coords);
                    return (
                      <div
                        key={m.id}
                        className="p-2.5 rounded-lg bg-theme-bg border border-theme-border text-xs space-y-1.5"
                      >
                        {isEditingPin ? (
                          <div className="space-y-1.5">
                            <Input
                              value={editMarkerName}
                              onChange={(e) => setEditMarkerName(e.target.value)}
                            />
                            <Select
                              size="sm"
                              ariaLabel="Edit marker category"
                              value={editMarkerCategory}
                              options={CUSTOM_MARKER_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
                              onChange={setEditMarkerCategory}
                            />
                            <Input
                              placeholder="Note"
                              value={editMarkerNote}
                              onChange={(e) => setEditMarkerNote(e.target.value)}
                            />
                            <div className="flex justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setEditingMarkerId(null)}
                              >
                                Cancel
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => {
                                  if (onPatchMarker) {
                                    onPatchMarker(m.id, {
                                      name: editMarkerName.trim() || m.name,
                                      category: editMarkerCategory || 'custom_user',
                                      note: editMarkerNote.trim(),
                                    });
                                  }
                                  setEditingMarkerId(null);
                                }}
                              >
                                Save
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-semibold text-theme-text truncate">★ {m.name}</p>
                                <span className="px-1.5 py-0.5 rounded bg-rose-500/12 text-rose-600 dark:text-rose-300 text-[10px] font-mono">
                                  {resolvePoiMeta(m.category || 'custom_user').label}
                                </span>
                              </div>
                              {m.note && <p className="text-[11px] text-theme-subtle mt-0.5">{m.note}</p>}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {dirUrl && (
                                <a
                                  href={dirUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="p-1 text-theme-accent hover:underline"
                                  title={t('workspace.openDirections')}
                                >
                                  <ExternalLink size={12} />
                                </a>
                              )}
                              {onPatchMarker && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMarkerId(m.id);
                                    setEditMarkerName(m.name || '');
                                    setEditMarkerNote(m.note || '');
                                    setEditMarkerCategory(m.category || 'custom_user');
                                  }}
                                  className="p-1 text-theme-subtle hover:text-theme-text cursor-pointer"
                                  aria-label={`Edit ${m.name}`}
                                >
                                  <Edit3 size={12} />
                                </button>
                              )}
                              {onDeleteMarker && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteMarker(m.id)}
                                  className="p-1 text-rose-500 hover:text-rose-600 cursor-pointer"
                                  aria-label={`Delete ${m.name}`}
                                >
                                  <Trash2 size={12} />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Day Cards & Inline Schedule Editor */}
        <div className="xl:col-span-7 space-y-5">
        {displayDays.map((day) => {
          const isEditingThis = editingDay?.dayNumber === day.dayNumber;
          const renderedDay = isEditingThis ? editingDay : day;

          return (
            <Card key={day.dayNumber}>
              <CardHeader>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant="accent">Day {day.dayNumber}</Badge>
                      {renderedDay.elevationM && (
                        <span className="text-xs font-mono text-theme-subtle inline-flex items-center gap-1">
                          <Mountain size={12} /> {formatElevation(renderedDay.elevationM, unitSystem)}
                        </span>
                      )}
                      {renderedDay.distanceKm !== undefined && renderedDay.distanceKm !== null && (
                        <span className="text-xs font-mono text-theme-subtle">
                          · {formatDistance(renderedDay.distanceKm, unitSystem)}
                        </span>
                      )}
                    </div>
                    {isEditingThis ? (
                      <Input
                        className="mt-2"
                        value={editingDay.title || ''}
                        onChange={(e) => setEditingDay({ ...editingDay, title: e.target.value })}
                      />
                    ) : (
                      <CardTitle className="mt-2 text-lg">{renderedDay.title}</CardTitle>
                    )}
                    <CardDescription className="mt-1">
                      {renderedDay.startPoint} &rarr; {renderedDay.endPoint}
                    </CardDescription>
                  </div>

                  <div className="flex items-center gap-2">
                    {isEditingThis ? (
                      <>
                        <Button size="sm" variant="ghost" icon={X} onClick={() => setEditingDay(null)}>
                          Cancel
                        </Button>
                        <Button size="sm" icon={Save} loading={isBusy} onClick={handleSaveEdit}>
                          Save Edits
                        </Button>
                      </>
                    ) : (
                      onSaveDayPlans && (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={Edit3}
                          onClick={() => startEditDay(day)}
                        >
                          Edit Day
                        </Button>
                      )
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-5">
                {renderedDay.accommodationHint && (
                  <div className="flex items-center gap-2 text-xs bg-theme-bg border border-theme-border rounded-xl px-3.5 py-2.5">
                    <BedDouble size={14} className="text-theme-accent shrink-0" />
                    <span className="font-semibold text-theme-text">Stay Base:</span>
                    {isEditingThis ? (
                      <input
                        type="text"
                        className="flex-1 bg-transparent border-b border-theme-border focus:outline-none text-theme-text"
                        value={editingDay.accommodationHint || ''}
                        onChange={(e) =>
                          setEditingDay({ ...editingDay, accommodationHint: e.target.value })
                        }
                      />
                    ) : (
                      <span className="text-theme-subtle">{renderedDay.accommodationHint}</span>
                    )}
                  </div>
                )}

                <div className="space-y-3">
                  {(renderedDay.activities || []).map((act, idx) => (
                    <div
                      key={idx}
                      className="p-3.5 rounded-xl bg-theme-bg/70 border border-theme-border flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                    >
                      <div className="space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-theme-accent">
                            <Clock size={12} />
                            {isEditingThis ? (
                              <input
                                type="text"
                                className="w-24 bg-theme-surface border border-theme-border rounded px-1.5 py-0.5 text-xs"
                                value={act.timeSlot || ''}
                                onChange={(e) => updateActivityField(idx, 'timeSlot', e.target.value)}
                              />
                            ) : (
                              act.timeSlot || 'Flexible'
                            )}
                          </span>
                          {act.category && <Badge variant="neutral">{act.category}</Badge>}
                        </div>

                        {isEditingThis ? (
                          <Input
                            value={act.title || ''}
                            onChange={(e) => updateActivityField(idx, 'title', e.target.value)}
                          />
                        ) : (
                          <h4 className="text-sm font-bold text-theme-text">{act.title}</h4>
                        )}

                        {isEditingThis ? (
                          <Input
                            placeholder="Activity notes..."
                            value={act.notes || ''}
                            onChange={(e) => updateActivityField(idx, 'notes', e.target.value)}
                          />
                        ) : (
                          act.notes && <p className="text-xs text-theme-subtle">{act.notes}</p>
                        )}
                      </div>

                      <div className="text-xs font-mono font-semibold text-theme-text shrink-0">
                        {isEditingThis ? (
                          <input
                            type="number"
                            className="w-24 bg-theme-surface border border-theme-border rounded px-2 py-1 text-right"
                            value={act.estimatedCost ?? 0}
                            onChange={(e) => updateActivityField(idx, 'estimatedCost', e.target.value)}
                          />
                        ) : act.estimatedCost > 0 ? (
                          formatMoney(act.estimatedCost, currencyCode, language)
                        ) : (
                          <span className="text-theme-subtle">Included / Free</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {(renderedDay.planBOptions || []).length > 0 && (
                  <div className="p-3.5 rounded-xl bg-theme-bg border border-theme-border/70 space-y-1.5">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-theme-accent flex items-center gap-1.5">
                      <Compass size={12} />
                      Plan B Weather / Crowd Alternatives
                    </span>
                    <ul className="space-y-1 text-xs text-theme-subtle list-disc list-inside">
                      {renderedDay.planBOptions.map((opt, idx) => (
                        <li key={idx}>{opt}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {onRegenerateDay && (
                  <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-theme-border/60">
                    <Input
                      placeholder={`Custom instruction for Day ${day.dayNumber} (e.g., Make afternoon easier, indoor lunch)...`}
                      value={dayPrompt}
                      onChange={(e) => setDayPrompt(e.target.value)}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={Sparkles}
                      loading={isAiRunning}
                      disabled={isBusy}
                      onClick={() => {
                        onRegenerateDay(day.dayNumber, dayPrompt);
                        setDayPrompt('');
                      }}
                    >
                      Regenerate Day {day.dayNumber}
                    </Button>
                    {isAiRunning && onStopAi && (
                      <Button
                        size="sm"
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
              </CardContent>
            </Card>
          );
        })}
        </div>
      </div>

      {onRegenerateSection && (
        <div className="flex flex-col sm:flex-row gap-2 bg-theme-elevated border border-theme-border rounded-xl p-4">
          <Input
            placeholder="Instructions for regenerating the entire multi-day itinerary..."
            value={sectionPrompt}
            onChange={(e) => setSectionPrompt(e.target.value)}
          />
          <Button
            variant="secondary"
            icon={RefreshCw}
            loading={isAiRunning}
            disabled={isBusy}
            onClick={() => {
              onRegenerateSection(sectionPrompt);
              setSectionPrompt('');
            }}
          >
            Regenerate Full Schedule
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
