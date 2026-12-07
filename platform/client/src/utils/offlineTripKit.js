/**
 * Browser-side Offline Trip Kit manager powered by native IndexedDB + portable JSON export.
 * Explicitly respects OpenStreetMap tile policy (never bulk-scrapes raster tiles); stores complete
 * structured trip knowledge, routes, markers, packing lists, weather advisories & local POIs offline.
 */

const DB_NAME = 'intelliwander-offline-db';
const DB_VERSION = 1;
const STORE_NAME = 'trip_kits';

function openOfflineDb() {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'tripId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open offline storage.'));
  });
}

export async function saveOfflineTripKit({ trip, pkg, destination = null }) {
  if (!trip?.id || !pkg) {
    throw new Error('Generate the trip plan before saving offline.');
  }
  const db = await openOfflineDb();
  const payload = {
    tripId: trip.id,
    title: trip.title || trip.destinationName,
    destinationName: trip.destinationName,
    destinationSlug: trip.destinationSlug,
    durationDays: trip.durationDays,
    currencyCode: pkg?.budget?.currencyCode || trip.currencyCode,
    cachedAt: new Date().toISOString(),
    trip,
    package: pkg,
    destination,
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(payload);
    tx.oncomplete = () => resolve(payload);
    tx.onerror = () => reject(tx.error || new Error('Failed to write offline trip kit.'));
  });
}

export async function getOfflineTripKit(tripId) {
  if (!tripId) return null;
  try {
    const db = await openOfflineDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(tripId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deleteOfflineTripKit(tripId) {
  if (!tripId) return;
  const db = await openOfflineDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(tripId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function downloadOfflineTripJson({ trip, pkg }) {
  const exportPayload = {
    exportedBy: 'IntelliWander Offline Trip Kit',
    exportedAt: new Date().toISOString(),
    osmTileNotice:
      'Structured route geometry, waypoints, custom pins, and POI coordinates are embedded for offline reference. OpenStreetMap raster tiles require online access per OSM tile usage terms.',
    trip,
    package: pkg,
  };
  const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  const safeSlug = (trip?.destinationSlug || trip?.destinationName || 'trip')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  link.download = `intelliwander-${safeSlug}-offline-kit.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
