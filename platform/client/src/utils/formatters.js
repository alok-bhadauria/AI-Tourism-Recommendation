export const SUPPORTED_CURRENCIES = [
  'USD', 'INR', 'NPR', 'EUR', 'GBP', 'JPY', 'THB', 'IDR', 'AUD', 'CAD', 'SGD', 'AED', 'CHF',
];

// Curated baseline FX rates matching server core/currency.py (units per 1 USD)
let activeFxRates = {
  USD: 1.0,
  EUR: 0.92,
  GBP: 0.79,
  INR: 84.5,
  NPR: 135.2,
  JPY: 152.0,
  THB: 34.5,
  IDR: 15850.0,
  AUD: 1.54,
  CAD: 1.39,
  SGD: 1.34,
  AED: 3.67,
  CHF: 0.88,
  VND: 25400.0,
  MYR: 4.45,
  NZD: 1.68,
  LKR: 295.0,
};

let activeFxMeta = {
  fxAsOf: '2026-12-01',
  source: 'curated_fallback',
  fetchedAt: null,
};

export function setActiveFxSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return;
  if (snapshot.rates && typeof snapshot.rates === 'object') {
    activeFxRates = { ...activeFxRates, ...snapshot.rates };
  }
  activeFxMeta = {
    fxAsOf: snapshot.fxAsOf || activeFxMeta.fxAsOf,
    source: snapshot.source || activeFxMeta.source,
    fetchedAt: snapshot.fetchedAt || activeFxMeta.fetchedAt,
  };
}

export function getActiveFxMeta() {
  return activeFxMeta;
}

export function convertReferenceCurrency(amount, fromCode = 'USD', toCode = 'USD', overrideRates = null) {
  const num = Number(amount);
  if (amount == null || Number.isNaN(num)) return null;
  const src = String(fromCode || 'USD').toUpperCase();
  const dst = String(toCode || 'USD').toUpperCase();
  if (src === dst) return num;
  const rates = overrideRates || activeFxRates;
  const srcRate = rates[src];
  const dstRate = rates[dst];
  if (!srcRate || !dstRate) return num;
  return (num / srcRate) * dstRate;
}

export function formatMoney(amount, currencyCode = 'USD', locale = undefined) {
  if (amount == null || Number.isNaN(Number(amount))) return 'N/A';
  try {
    return new Intl.NumberFormat(locale || undefined, {
      style: 'currency',
      currency: currencyCode || 'USD',
      maximumFractionDigits: 0,
    }).format(Number(amount));
  } catch {
    return `${currencyCode} ${Number(amount).toFixed(0)}`;
  }
}

export function formatNumber(val, locale = undefined, options = {}) {
  if (val == null || Number.isNaN(Number(val))) return '--';
  try {
    return new Intl.NumberFormat(locale || undefined, options).format(Number(val));
  } catch {
    return String(val);
  }
}

export function formatLocalizedDate(dateInput, language = 'en', options = { dateStyle: 'medium' }) {
  if (!dateInput) return '--';
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return String(dateInput);
  const locale = language === 'hi' ? 'hi-IN' : 'en-US';
  try {
    return new Intl.DateTimeFormat(locale, options).format(d);
  } catch {
    return d.toLocaleDateString();
  }
}

export function formatElevation(meters, unitSystem = 'metric', locale = undefined) {
  if (meters == null || Number.isNaN(Number(meters))) return '--';
  const m = Number(meters);
  if (unitSystem === 'imperial') {
    return `${formatNumber(Math.round(m * 3.28084), locale)} ft`;
  }
  return `${formatNumber(Math.round(m), locale)} m`;
}

export function formatDistance(km, unitSystem = 'metric', locale = undefined) {
  if (km == null || Number.isNaN(Number(km))) return '--';
  const k = Number(km);
  if (unitSystem === 'imperial') {
    return `${formatNumber(Number((k * 0.621371).toFixed(1)), locale)} mi`;
  }
  const rounded = Number.isInteger(k) ? k : Number(k.toFixed(1));
  return `${formatNumber(rounded, locale)} km`;
}

export function formatTemperatureRange(lowC, highC, unitSystem = 'metric') {
  if (lowC == null && highC == null) return '--';
  const conv = (c) => (unitSystem === 'imperial' ? ((Number(c) * 9) / 5 + 32).toFixed(1) : Number(c).toFixed(1));
  const suffix = unitSystem === 'imperial' ? '°F' : '°C';
  if (lowC != null && highC != null) {
    return `${conv(lowC)}${suffix} – ${conv(highC)}${suffix}`;
  }
  const single = lowC ?? highC;
  return `${conv(single)}${suffix}`;
}

export function formatFreshnessLabel(source) {
  if (source === 'external_api') return { label: 'Live External API', variant: 'verified' };
  if (source === 'researched_api') return { label: 'Live Map & AI Research', variant: 'verified' };
  if (source === 'stored_db') return { label: 'Curated DB Catalog', variant: 'primary' };
  return { label: 'AI Estimate', variant: 'estimated' };
}

export function formatEpistemicBadge(status) {
  if (status === 'verified') return { label: 'Verified', variant: 'verified' };
  if (status === 'assumed') return { label: 'Assumed', variant: 'assumed' };
  return { label: 'Estimated', variant: 'estimated' };
}

export function normalizeDailyCosts(costs = {}) {
  const budget = costs.budget ?? costs.budgetLow ?? costs.budget_low ?? null;
  const moderate = costs.moderate ?? costs.midRange ?? costs.mid_range ?? null;
  const luxury = costs.luxury ?? costs.comfortHigh ?? costs.comfort_high ?? null;
  return {
    currencyCode: costs.currencyCode || costs.currency_code || 'USD',
    budget,
    moderate,
    luxury,
    budgetLow: budget,
    midRange: moderate,
    comfortHigh: luxury,
  };
}

function asArray(val) {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

export function normalizeConnectivity(conn = {}) {
  if (!conn || typeof conn !== 'object') {
    return {
      intlAirports: [],
      domesticAirports: [],
      railStations: [],
      roadGateways: [],
      primaryRoutes: [],
      alternativeRoutes: [],
    };
  }
  return {
    intlAirports: asArray(
      conn.intlAirports || conn.intl_airports || conn.nearestIntlAirport || conn.nearest_intl_airport
    ),
    domesticAirports: asArray(
      conn.domesticAirports ||
        conn.domestic_airports ||
        conn.nearestDomesticAirport ||
        conn.nearest_domestic_airport
    ),
    railStations: asArray(conn.railStations || conn.rail_stations || conn.railHeads || conn.rail_heads),
    roadGateways: asArray(conn.roadGateways || conn.road_gateways || conn.highwayCorridors || conn.highway_corridors),
    primaryRoutes: asArray(conn.primaryRoutes || conn.primary_routes),
    alternativeRoutes: asArray(conn.alternativeRoutes || conn.alternative_routes),
  };
}

export function formatDestCost(costs, displayCurrency = 'USD', locale = undefined) {
  const { currencyCode, budgetLow, midRange } = normalizeDailyCosts(costs);
  const baseVal = midRange ?? budgetLow;
  if (baseVal == null) return 'N/A';
  const converted = convertReferenceCurrency(baseVal, currencyCode, displayCurrency);
  return formatMoney(converted, displayCurrency, locale);
}
