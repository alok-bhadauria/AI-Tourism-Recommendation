import L from 'leaflet';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';

// Fix default Leaflet icon resolution under Vite bundling
L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIcon2x,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

export const DAY_ROUTE_COLORS = [
  '#0f766e', // Day 1: Pine Teal
  '#d97706', // Day 2: Compass Amber
  '#2563eb', // Day 3: Alpine Blue
  '#7c3aed', // Day 4: Summit Violet
  '#059669', // Day 5: Meadow Emerald
  '#e11d48', // Day 6: Canyon Rose
  '#0891b2', // Day 7: Fjord Cyan
];

export const CUSTOM_MARKER_CATEGORIES = [
  { value: 'custom_user', label: 'Personal Note / Pin', color: '#f43f5e' },
  { value: 'accommodation', label: 'Stay / Hotel Check-In', color: '#2563eb' },
  { value: 'cuisine_restaurant', label: 'Food / Cafe Stop', color: '#d97706' },
  { value: 'attraction', label: 'Must-Visit Spot', color: '#0f766e' },
  { value: 'transit_hub', label: 'Meeting / Pickup Point', color: '#4f46e5' },
  { value: 'medical_pharmacy', label: 'Emergency / Clinic', color: '#dc2626' },
  { value: 'trailhead_viewpoint', label: 'Viewpoint / Trailhead', color: '#059669' },
];

export const ROUTE_MODE_META = {
  air: { label: 'Flight (Air Corridor)', color: '#8b5cf6', dashArray: '8 7', weight: 3 },
  train: { label: 'Train / Rail', color: '#4f46e5', dashArray: '10 5', weight: 3.5 },
  road: { label: 'Road / Drive', color: '#d97706', dashArray: undefined, weight: 3.5 },
  walking: { label: 'Walking Route', color: '#0f766e', dashArray: '3 5', weight: 3 },
  hiking_trail: { label: 'Trek / Trail', color: '#059669', dashArray: '6 4', weight: 4 },
};

export const POI_CATEGORY_META = {
  attraction: { label: 'Attractions', color: '#0f766e', badge: 'AT' },
  accommodation: { label: 'Stays & Hotels', color: '#2563eb', badge: 'ST' },
  cuisine_restaurant: { label: 'Local Cuisine', color: '#d97706', badge: 'FD' },
  shop_service: { label: 'Shops & Services', color: '#7c3aed', badge: 'SH' },
  medical_pharmacy: { label: 'Medical & Pharmacy', color: '#dc2626', badge: 'RX' },
  restroom: { label: 'Restrooms', color: '#475569', badge: 'WC' },
  water_refill: { label: 'Water Refills', color: '#0284c7', badge: 'H2' },
  atm_bank: { label: 'ATMs & Banks', color: '#059669', badge: '$' },
  transit_hub: { label: 'Airports, Rail & Bus', color: '#4f46e5', badge: 'TR' },
};

const POI_ALIASES = {
  hospital_clinic: { label: 'Hospitals & Clinics', color: '#dc2626', badge: 'RX' },
  pharmacy: { label: 'Pharmacies', color: '#e11d48', badge: 'RX' },
  grocery_water: { label: 'Water & Groceries', color: '#0284c7', badge: 'H2' },
  lodging: { label: 'Stays & Hostels', color: '#2563eb', badge: 'ST' },
  restaurant_cafe: { label: 'Food & Cafes', color: '#d97706', badge: 'FD' },
  trailhead_viewpoint: { label: 'Trailheads & Viewpoints', color: '#059669', badge: 'VP' },
  custom_user: { label: 'Your Pins', color: '#f43f5e', badge: '★' },
};

export function resolvePoiMeta(poiType) {
  return (
    POI_CATEGORY_META[poiType] ||
    POI_ALIASES[poiType] || { label: String(poiType || 'Point of Interest'), color: '#0f766e', badge: 'PO' }
  );
}

export function getOsmDirectionsUrl(coords) {
  if (!Array.isArray(coords) || coords.length !== 2) return null;
  const [lon, lat] = coords;
  return `https://www.openstreetmap.org/directions?to=${encodeURIComponent(`${lat},${lon}`)}#map=14/${lat}/${lon}`;
}

export function createStopPinIcon(label, color = '#0f766e') {
  const safeText = String(label || '•').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return L.divIcon({
    className: 'iw-map-stop-icon',
    html: `<div style="display:flex;align-items:center;justify-content:center;min-width:28px;height:28px;padding:0 6px;border-radius:9999px;background:${color};color:#ffffff;border:2.5px solid #ffffff;box-shadow:0 3px 10px rgba(15,23,42,0.38);font-family:Inter,system-ui,sans-serif;font-size:11px;font-weight:800;letter-spacing:0.02em;white-space:nowrap;">${safeText}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

export function createPoiPinIcon(meta) {
  const color = meta?.color || '#0f766e';
  const badge = String(meta?.badge || '•').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return L.divIcon({
    className: 'iw-map-poi-icon',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:7px;background:${color};color:#ffffff;border:2px solid #ffffff;box-shadow:0 2px 6px rgba(15,23,42,0.32);font-family:JetBrains Mono,monospace;font-size:9px;font-weight:700;">${badge}</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -11],
  });
}

export function createCustomPinIcon(color = '#e11d48') {
  return L.divIcon({
    className: 'iw-map-custom-icon',
    html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:9999px;background:${color};color:#ffffff;border:3px solid #fff1f2;box-shadow:0 3px 10px rgba(225,29,72,0.45);font-size:13px;font-weight:800;">★</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}
