import React, { useEffect, useMemo, useState } from 'react';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  AlertTriangle,
  Compass,
  ExternalLink,
  Layers,
  MapPin,
  Maximize2,
  Navigation,
  Plus,
  Radar,
  Route,
  X,
} from 'lucide-react';
import {
  createCustomPinIcon,
  createPoiPinIcon,
  createStopPinIcon,
  DAY_ROUTE_COLORS,
  getOsmDirectionsUrl,
  resolvePoiMeta,
  ROUTE_MODE_META,
} from './mapIcons';

const MAP_LAYERS = {
  street: {
    label: 'Street',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  },
  topo: {
    label: 'Terrain',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution:
      'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM | Style: OpenTopoMap',
  },
  atlas: {
    label: 'Atlas',
    url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
  },
};

function resolveRegionRadiusMeters(regionType) {
  if (regionType === 'trek_corridor') return 22000;
  if (regionType === 'region') return 18000;
  if (regionType === 'island') return 11000;
  return 6500;
}

function resolveSegmentLatLngs(seg) {
  if (Array.isArray(seg?.coordinates) && seg.coordinates.length >= 2) {
    return seg.coordinates
      .filter((c) => Array.isArray(c) && c.length === 2)
      .map((c) => [c[1], c[0]]);
  }
  if (
    Array.isArray(seg?.fromCoords) &&
    seg.fromCoords.length === 2 &&
    Array.isArray(seg?.toCoords) &&
    seg.toCoords.length === 2
  ) {
    return [
      [seg.fromCoords[1], seg.fromCoords[0]],
      [seg.toCoords[1], seg.toCoords[0]],
    ];
  }
  return [];
}

function MapViewportSync({ points, fitSignal }) {
  const map = useMap();

  useEffect(() => {
    if (!points || points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 12, { animate: false });
      return;
    }
    map.fitBounds(points, { padding: [42, 42], maxZoom: 14 });
  }, [map, points, fitSignal]);

  return null;
}

function MapClickCatcher({ active, onMapClick }) {
  useMapEvents({
    click(e) {
      if (active && onMapClick) {
        onMapClick([Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))]);
      }
    },
  });
  return null;
}

/**
 * Personalized Interactive OpenStreetMap + React-Leaflet journey map supporting:
 * - Exploration region perimeters & per-day sightseeing cluster zones
 * - Numbered day/stop sequence badges + intra-day sightseeing paths
 * - Category-coded POIs across all 9 services with "Add to Trip"
 * - User custom star pins & multi-modal transit corridors
 */
export function LeafletMap({
  center = null,
  zoom = 11,
  waypoints = [],
  pois = [],
  routeSegments = [],
  customMarkers = [],
  regionOverlay = null,
  dayZones = [],
  onMapClick = null,
  dropPinActive = false,
  onAddPoiToItinerary = null,
  coverageNotice = null,
  unmappedStops = [],
  heightClass = 'h-[400px]',
}) {
  const [showRoutes, setShowRoutes] = useState(true);
  const [showAlternatives, setShowAlternatives] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [mapStyle, setMapStyle] = useState('atlas');
  const [fitScope, setFitScope] = useState('all'); // 'all' | 'route'
  const [fitNonce, setFitNonce] = useState(0);
  const [selectedFeature, setSelectedFeature] = useState(null);

  const routeCoords = useMemo(
    () =>
      waypoints
        .filter((w) => Array.isArray(w.coords) && w.coords.length === 2)
        .map((w) => [w.coords[1], w.coords[0]]),
    [waypoints]
  );

  const normalizedSegments = useMemo(() => {
    return (routeSegments || [])
      .map((seg) => {
        const latLngs = resolveSegmentLatLngs(seg);
        if (latLngs.length < 2) return null;
        const midIdx = Math.floor(latLngs.length / 2);
        const midPoint =
          latLngs.length === 2
            ? [(latLngs[0][0] + latLngs[1][0]) / 2, (latLngs[0][1] + latLngs[1][1]) / 2]
            : latLngs[midIdx];
        return { ...seg, latLngs, midPoint };
      })
      .filter(Boolean);
  }, [routeSegments]);

  const hasAlternatives = useMemo(
    () => normalizedSegments.some((s) => s.isAlternative),
    [normalizedSegments]
  );

  const visibleSegments = useMemo(() => {
    if (!showRoutes) return [];
    return normalizedSegments.filter((s) => showAlternatives || !s.isAlternative);
  }, [normalizedSegments, showRoutes, showAlternatives]);

  const segmentPoints = useMemo(() => {
    const pts = [];
    visibleSegments.forEach((seg) => {
      seg.latLngs.forEach((ll) => pts.push(ll));
    });
    return pts;
  }, [visibleSegments]);

  const poiCoords = useMemo(
    () =>
      pois
        .filter((p) => Array.isArray(p.coords) && p.coords.length === 2)
        .map((p) => [p.coords[1], p.coords[0]]),
    [pois]
  );

  const markerCoords = useMemo(
    () =>
      (customMarkers || [])
        .filter((m) => Array.isArray(m.coords) && m.coords.length === 2)
        .map((m) => [m.coords[1], m.coords[0]]),
    [customMarkers]
  );

  const zonePoints = useMemo(() => {
    const pts = [];
    (dayZones || []).forEach((z) => {
      (z.pathLatLngs || []).forEach((ll) => pts.push(ll));
      if (Array.isArray(z.center) && z.center.length === 2) pts.push(z.center);
    });
    return pts;
  }, [dayZones]);

  const allPoints = useMemo(
    () => [...routeCoords, ...poiCoords, ...markerCoords, ...zonePoints, ...segmentPoints],
    [routeCoords, poiCoords, markerCoords, zonePoints, segmentPoints]
  );

  const routeFocusPoints = useMemo(
    () =>
      routeCoords.length > 0 || segmentPoints.length > 0 || zonePoints.length > 0
        ? [...routeCoords, ...zonePoints, ...segmentPoints]
        : allPoints,
    [routeCoords, zonePoints, segmentPoints, allPoints]
  );

  const activeFitPoints = fitScope === 'route' ? routeFocusPoints : allPoints;
  const initialCenter = allPoints[0] || regionOverlay?.center || center;
  const activeModes = Array.from(new Set(visibleSegments.map((s) => s.mode || 'road')));
  const layerCfg = MAP_LAYERS[mapStyle] || MAP_LAYERS.atlas;
  const hasAnyZone = Boolean(regionOverlay?.center || (dayZones && dayZones.length > 0));
  const resolvedRegionRadius =
    regionOverlay?.radiusMeters || resolveRegionRadiusMeters(regionOverlay?.regionType);

  return (
    <div className="relative rounded-2xl overflow-hidden border border-theme-border bg-theme-surface">
      {/* Compact Travel Map Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-theme-elevated border-b border-theme-border text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setFitScope('all');
              setFitNonce((n) => n + 1);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
              fitScope === 'all'
                ? 'bg-theme-accent text-white border-theme-accent'
                : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
            }`}
            title="Fit all trip locations, regions, and nearby places"
          >
            <Maximize2 size={11} />
            <span>Fit All</span>
          </button>

          {routeFocusPoints.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setFitScope('route');
                setFitNonce((n) => n + 1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
                fitScope === 'route'
                  ? 'bg-theme-accent text-white border-theme-accent'
                  : 'bg-theme-bg border-theme-border text-theme-subtle hover:text-theme-text'
              }`}
              title="Zoom strictly to current trip route stops"
            >
              <Navigation size={11} />
              <span>Trip Route</span>
            </button>
          )}

          {hasAnyZone && (
            <button
              type="button"
              onClick={() => setShowZones((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
                showZones
                  ? 'bg-theme-bg border-theme-accent/50 text-theme-accent'
                  : 'bg-theme-bg border-theme-border text-theme-subtle'
              }`}
              title="Toggle exploration regions and daily sightseeing zones"
            >
              <Radar size={11} />
              <span>{showZones ? 'Zones On' : 'Zones Hidden'}</span>
            </button>
          )}

          {(normalizedSegments.length > 0 || (dayZones && dayZones.some((z) => (z.pathLatLngs || []).length > 1))) && (
            <button
              type="button"
              onClick={() => setShowRoutes((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
                showRoutes
                  ? 'bg-theme-bg border-theme-accent/50 text-theme-accent'
                  : 'bg-theme-bg border-theme-border text-theme-subtle'
              }`}
            >
              <Route size={11} />
              <span>{showRoutes ? 'Routes On' : 'Routes Hidden'}</span>
            </button>
          )}

          {hasAlternatives && showRoutes && (
            <button
              type="button"
              onClick={() => setShowAlternatives((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-semibold cursor-pointer ${
                showAlternatives
                  ? 'bg-theme-bg border-theme-border text-theme-text'
                  : 'bg-theme-bg border-theme-border text-theme-subtle'
              }`}
            >
              <Compass size={11} />
              <span>{showAlternatives ? 'Alt Routes Shown' : 'Show Alt Routes'}</span>
            </button>
          )}
        </div>

        <div className="inline-flex items-center gap-1 bg-theme-bg border border-theme-border rounded-md p-0.5">
          <Layers size={11} className="text-theme-subtle mx-1.5" />
          {Object.entries(MAP_LAYERS).map(([key, cfg]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMapStyle(key)}
              className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                mapStyle === key
                  ? 'bg-theme-accent text-white'
                  : 'text-theme-subtle hover:text-theme-text'
              }`}
            >
              {cfg.label}
            </button>
          ))}
        </div>
      </div>

      {coverageNotice && (
        <div
          role="note"
          className="flex items-start gap-2 px-4 py-2 bg-amber-500/12 border-b border-amber-500/30 text-xs text-theme-text"
        >
          <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0 mt-0.5" />
          <span>{coverageNotice}</span>
        </div>
      )}

      {Array.isArray(unmappedStops) && unmappedStops.length > 0 && (
        <div className="flex items-start gap-2 px-4 py-2 bg-sky-500/10 border-b border-sky-500/25 text-[11px] text-theme-text">
          <AlertTriangle className="h-3.5 w-3.5 text-sky-500 shrink-0 mt-0.5" />
          <span>
            Unmapped stops (exact path omitted cleanly): {unmappedStops.join(' · ')}
          </span>
        </div>
      )}

      {allPoints.length === 0 && !initialCenter ? (
        <div className={`${heightClass} flex flex-col items-center justify-center text-theme-subtle gap-2 p-6 text-center`}>
          <MapPin className="h-6 w-6" />
          <span className="text-xs font-medium text-theme-text">No geographic coordinates available yet</span>
          <span className="text-[11px] text-theme-subtle max-w-xs">
            Coordinates will appear automatically once destination research or custom stops resolve cleanly.
          </span>
        </div>
      ) : (
        <MapContainer
          center={initialCenter}
          zoom={zoom}
          scrollWheelZoom={true}
          className={`w-full ${heightClass} z-10 ${dropPinActive ? 'cursor-crosshair' : ''}`}
        >
          <TileLayer attribution={layerCfg.attribution} url={layerCfg.url} />
          <MapViewportSync points={activeFitPoints} fitSignal={fitNonce} />
          <MapClickCatcher active={dropPinActive} onMapClick={onMapClick} />

          {/* Destination Regional Exploration Boundary */}
          {showZones && regionOverlay?.center && (
            <Circle
              center={regionOverlay.center}
              radius={resolvedRegionRadius}
              pathOptions={{
                color: '#0f766e',
                fillColor: '#0f766e',
                fillOpacity: 0.05,
                weight: 1.5,
                dashArray: '8 6',
              }}
            >
              <Popup>
                <div className="text-xs font-sans space-y-0.5">
                  <p className="font-bold">{regionOverlay.label || 'Destination Exploration Region'}</p>
                  <p className="opacity-75">
                    Coverage envelope (~{(resolvedRegionRadius / 1000).toFixed(1)} km radius)
                  </p>
                </div>
              </Popup>
            </Circle>
          )}

          {/* Per-Day Sightseeing Zones & Sequential Activity Paths */}
          {(dayZones || []).map((zone, idx) => {
            const color =
              zone.color || DAY_ROUTE_COLORS[((zone.dayNumber || idx + 1) - 1) % DAY_ROUTE_COLORS.length];
            return (
              <React.Fragment key={`zone-${zone.dayNumber || idx}`}>
                {showZones && zone.center && (
                  <Circle
                    center={zone.center}
                    radius={zone.radiusMeters || 2400}
                    pathOptions={{
                      color,
                      fillColor: color,
                      fillOpacity: 0.09,
                      weight: 1.5,
                      dashArray: '4 4',
                    }}
                  >
                    <Popup>
                      <div className="text-xs font-sans space-y-0.5">
                        <p className="font-bold">{zone.label}</p>
                        <p className="opacity-75">Active day sightseeing cluster</p>
                      </div>
                    </Popup>
                  </Circle>
                )}
                {showRoutes && Array.isArray(zone.pathLatLngs) && zone.pathLatLngs.length >= 2 && (
                  <Polyline
                    positions={zone.pathLatLngs}
                    pathOptions={{
                      color,
                      weight: 2.75,
                      dashArray: '5 5',
                      opacity: 0.85,
                    }}
                  >
                    <Popup>
                      <div className="text-xs font-sans">
                        <p className="font-bold">{zone.label}</p>
                        <p className="opacity-75">Intra-day stop sequence ({zone.pathLatLngs.length} pins)</p>
                      </div>
                    </Popup>
                  </Polyline>
                )}
              </React.Fragment>
            );
          })}

          {/* Distinct Multi-Modal Route Segments */}
          {visibleSegments.map((seg, idx) => {
            const meta = ROUTE_MODE_META[seg.mode] || ROUTE_MODE_META.road;
            const hrs = seg.estimatedHours ?? seg.durationHours;
            return (
              <React.Fragment key={seg.id || `seg-${idx}`}>
                <Polyline
                  positions={seg.latLngs}
                  pathOptions={{
                    color: meta.color,
                    weight: seg.isAlternative ? Math.max(2, meta.weight - 1) : meta.weight,
                    dashArray: seg.isAlternative ? '4 7' : meta.dashArray,
                    opacity: seg.isAlternative ? 0.6 : 0.9,
                  }}
                  eventHandlers={{
                    click: () =>
                      setSelectedFeature({
                        kind: 'segment',
                        title: seg.title || `${seg.fromName} → ${seg.toName}`,
                        subtitle: `${meta.label}${seg.distanceKm ? ` · ${seg.distanceKm} km` : ''}${hrs ? ` · ~${hrs}h` : ''}`,
                        note: seg.notes || seg.note,
                        honesty:
                          seg.geometryType === 'endpoint_indicative' || seg.geometryType === 'endpoint_corridor'
                            ? 'Approximate endpoint corridor (not turn-by-turn verified)'
                            : 'Mapped waypoint leg',
                      }),
                  }}
                >
                  <Popup>
                    <div className="text-xs font-sans space-y-1 max-w-[230px]">
                      <p className="font-bold">{seg.title || `${seg.fromName} → ${seg.toName}`}</p>
                      <p className="uppercase font-mono text-[10px]" style={{ color: meta.color }}>
                        {meta.label}
                        {seg.isAlternative ? ' (Alternate)' : ''}
                        {seg.distanceKm ? ` · ${seg.distanceKm} km` : ''}
                        {hrs ? ` · ~${hrs}h` : ''}
                      </p>
                      {(seg.notes || seg.note) && <p className="opacity-85">{seg.notes || seg.note}</p>}
                    </div>
                  </Popup>
                </Polyline>
                {seg.midPoint && !seg.isAlternative && (
                  <CircleMarker
                    center={seg.midPoint}
                    radius={3.5}
                    pathOptions={{
                      color: '#ffffff',
                      fillColor: meta.color,
                      fillOpacity: 1,
                      weight: 1.5,
                    }}
                  >
                    <Popup>
                      <div className="text-xs font-sans space-y-0.5">
                        <p className="font-bold">Direction: {seg.fromName} → {seg.toName}</p>
                        <p className="text-[11px] opacity-80">
                          {meta.label}{seg.distanceKm ? ` · ${seg.distanceKm} km` : ''}{hrs ? ` (~${hrs}h)` : ''}
                        </p>
                      </div>
                    </Popup>
                  </CircleMarker>
                )}
              </React.Fragment>
            );
          })}

          {/* Fallback Day-to-Day Waypoint Polyline only when explicit routes and dayPaths are absent */}
          {showRoutes && visibleSegments.length === 0 && zonePoints.length === 0 && routeCoords.length > 1 && (
            <Polyline
              positions={routeCoords}
              pathOptions={{ color: '#0f766e', weight: 3, dashArray: '6 4', opacity: 0.85 }}
            />
          )}

          {/* Personalized Numbered Day / Stop Markers */}
          {waypoints.map((wp, idx) => {
            if (!Array.isArray(wp.coords) || wp.coords.length !== 2) return null;
            const dirUrl = getOsmDirectionsUrl(wp.coords);
            const stopColor =
              wp.color || DAY_ROUTE_COLORS[((wp.dayNumber || idx + 1) - 1) % DAY_ROUTE_COLORS.length];
            const badgeLabel = wp.badgeLabel || (wp.dayNumber ? `D${wp.dayNumber}` : `${idx + 1}`);
            return (
              <Marker
                key={`wp-${wp.name}-${idx}`}
                position={[wp.coords[1], wp.coords[0]]}
                icon={createStopPinIcon(badgeLabel, stopColor)}
                zIndexOffset={500}
                eventHandlers={{
                  click: () =>
                    setSelectedFeature({
                      kind: 'stop',
                      title: wp.name,
                      subtitle: wp.subtitle || (wp.elevation_m != null ? `Trip Stop · Elevation ${wp.elevation_m}m` : 'Itinerary Stop'),
                      note: wp.note,
                      dirUrl,
                    }),
                }}
              >
                <Popup>
                  <div className="text-xs font-sans space-y-1">
                    <p className="font-bold">{wp.name}</p>
                    {wp.subtitle && <p className="opacity-75">{wp.subtitle}</p>}
                    {wp.elevation_m != null && <p>Elevation: {wp.elevation_m}m</p>}
                    {dirUrl && (
                      <a
                        href={dirUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-teal-700 font-semibold underline"
                      >
                        OSM Directions <ExternalLink size={10} />
                      </a>
                    )}
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {/* Category-Coded External / Curated OSM POIs */}
          {pois.map((poi, idx) => {
            if (!Array.isArray(poi.coords) || poi.coords.length !== 2) return null;
            const meta = resolvePoiMeta(poi.poiType);
            const dirUrl = getOsmDirectionsUrl(poi.coords);
            return (
              <Marker
                key={`poi-${poi.id || poi.name}-${idx}`}
                position={[poi.coords[1], poi.coords[0]]}
                icon={createPoiPinIcon(meta)}
                zIndexOffset={200}
                eventHandlers={{
                  click: () =>
                    setSelectedFeature({
                      kind: 'poi',
                      poi,
                      title: poi.name,
                      subtitle: `${meta.label} · ${poi.dataSource === 'external_api' ? 'OpenStreetMap' : 'Curated DB'}`,
                      dirUrl,
                    }),
                }}
              >
                <Popup>
                  <div className="text-xs font-sans space-y-1.5 min-w-[175px]">
                    <div>
                      <p className="font-bold">{poi.name}</p>
                      <p className="opacity-75">{meta.label}</p>
                      {poi.dataSource && (
                        <p className="text-[10px] opacity-60">
                          Source: {poi.dataSource === 'external_api' ? 'OpenStreetMap' : 'Curated DB'}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {dirUrl && (
                        <a
                          href={dirUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-teal-700 font-semibold underline"
                        >
                          Directions <ExternalLink size={10} />
                        </a>
                      )}
                      {onAddPoiToItinerary && (
                        <button
                          type="button"
                          onClick={() => onAddPoiToItinerary(poi)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-700 text-white font-semibold cursor-pointer hover:bg-teal-800"
                        >
                          <Plus size={10} /> Add to Trip
                        </button>
                      )}
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}

          {/* User-created Custom Markers (Star Badge Pins) */}
          {(customMarkers || []).map((marker) => {
            if (!Array.isArray(marker.coords) || marker.coords.length !== 2) return null;
            const dirUrl = getOsmDirectionsUrl(marker.coords);
            const catMeta = resolvePoiMeta(marker.category || 'custom_user');
            return (
              <Marker
                key={marker.id || marker.name}
                position={[marker.coords[1], marker.coords[0]]}
                icon={createCustomPinIcon(catMeta.color || '#e11d48')}
                zIndexOffset={800}
                eventHandlers={{
                  click: () =>
                    setSelectedFeature({
                      kind: 'custom',
                      title: `★ ${marker.name}`,
                      subtitle: `Your Saved Pin · ${catMeta.label}`,
                      note: marker.note,
                      dirUrl,
                    }),
                }}
              >
                <Popup>
                  <div className="text-xs font-sans space-y-1">
                    <p className="font-bold text-rose-700">★ {marker.name}</p>
                    <p className="text-[10px] uppercase font-mono opacity-70">{catMeta.label}</p>
                    {marker.note && <p className="opacity-85">{marker.note}</p>}
                    {dirUrl && (
                      <a
                        href={dirUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-teal-700 font-semibold underline"
                      >
                        OSM Directions <ExternalLink size={10} />
                      </a>
                    )}
                  </div>
                </Popup>
              </Marker>
            );
          })}
        </MapContainer>
      )}

      {/* Selected Location / Segment Detail Strip */}
      {selectedFeature && (
        <div className="px-4 py-2.5 bg-theme-bg border-t border-theme-border flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-theme-text truncate">{selectedFeature.title}</p>
            <p className="text-[11px] text-theme-subtle">
              {selectedFeature.subtitle}
              {selectedFeature.honesty ? ` · ${selectedFeature.honesty}` : ''}
            </p>
            {selectedFeature.note && <p className="text-[11px] text-theme-subtle mt-0.5">{selectedFeature.note}</p>}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {selectedFeature.kind === 'poi' && onAddPoiToItinerary && (
              <button
                type="button"
                onClick={() => onAddPoiToItinerary(selectedFeature.poi)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-theme-accent text-white font-semibold cursor-pointer"
              >
                <Plus size={12} /> Add to Itinerary
              </button>
            )}
            {selectedFeature.dirUrl && (
              <a
                href={selectedFeature.dirUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-theme-border text-theme-accent font-semibold hover:bg-theme-surface"
              >
                Directions <ExternalLink size={11} />
              </a>
            )}
            <button
              type="button"
              onClick={() => setSelectedFeature(null)}
              className="p-1 text-theme-subtle hover:text-theme-text cursor-pointer"
              aria-label="Close selected location panel"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      {/* Personalized Legend & Layer Summary */}
      {(activeModes.length > 0 || (customMarkers || []).length > 0 || pois.length > 0 || waypoints.length > 0 || hasAnyZone) && (
        <div className="flex flex-wrap items-center gap-3 px-4 py-2 bg-theme-elevated border-t border-theme-border text-[11px] text-theme-subtle">
          {activeModes.map((mode) => {
            const meta = ROUTE_MODE_META[mode] || ROUTE_MODE_META.road;
            return (
              <span key={mode} className="inline-flex items-center gap-1.5">
                <span
                  className="inline-block w-4 h-0.5"
                  style={{
                    backgroundColor: meta.dashArray ? 'transparent' : meta.color,
                    borderBottom: meta.dashArray ? `2px dashed ${meta.color}` : undefined,
                  }}
                />
                <span>{meta.label}</span>
              </span>
            );
          })}
          {waypoints.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-teal-700 text-white text-[9px] font-bold">
                D
              </span>
              <span>Trip Stops ({waypoints.length})</span>
            </span>
          )}
          {pois.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-sm bg-amber-600 border border-white" />
              <span>Area POIs ({pois.length})</span>
            </span>
          )}
          {(dayZones?.length > 0 || regionOverlay?.center) && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-full border-2 border-dashed border-teal-700 bg-teal-500/15" />
              <span>Sightseeing Regions ({(dayZones?.length || 0) + (regionOverlay?.center ? 1 : 0)})</span>
            </span>
          )}
          {(customMarkers || []).length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-rose-600 text-white text-[9px] font-bold">
                ★
              </span>
              <span>Your Pins ({customMarkers.length})</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
