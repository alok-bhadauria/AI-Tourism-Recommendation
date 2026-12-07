import { create } from 'zustand';
import { api } from '../utils/api';
import { setActiveFxSnapshot } from '../utils/formatters';
import { applyTheme, readStoredTheme } from '../utils/themes';

const CURRENCY_KEY = 'intelliwander-currency';
const LANG_KEY = 'intelliwander-lang';
const UNITS_KEY = 'intelliwander-units';
const DENSITY_KEY = 'intelliwander-density';
const MOTION_KEY = 'intelliwander-motion';

function readPref(key, fallback, allowed = null) {
  try {
    const val = localStorage.getItem(key);
    if (!val) return fallback;
    if (allowed && !allowed.includes(val)) return fallback;
    return val;
  } catch {
    return fallback;
  }
}

function writePref(key, val) {
  try {
    localStorage.setItem(key, val);
  } catch {
    // Ignore storage quota / privacy mode restrictions cleanly
  }
}

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी (Hindi)' },
];

export const useUiStore = create((set, get) => ({
  activeTheme: readStoredTheme(),
  displayCurrency: readPref(CURRENCY_KEY, 'USD'),
  language: readPref(LANG_KEY, 'en', SUPPORTED_LANGUAGES.map((l) => l.code)),
  unitSystem: readPref(UNITS_KEY, 'metric', ['metric', 'imperial']),
  density: readPref(DENSITY_KEY, 'comfortable', ['comfortable', 'compact']),
  reduceMotion: readPref(MOTION_KEY, 'system') === 'reduced',

  fxRates: null,
  fxAsOf: null,
  fxSource: 'baseline',
  fxLoaded: false,

  sidebarOpen: typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  commandPaletteOpen: false,
  notificationsOpen: false,

  fetchFxRates: async (force = false) => {
    if (get().fxLoaded && !force) return;
    try {
      const res = await api.get(`/context/fx-rates${force ? '?refresh=true' : ''}`);
      const data = res?.data;
      if (data?.rates) {
        setActiveFxSnapshot(data);
        set({
          fxRates: data.rates,
          fxAsOf: data.fxAsOf || '2026-12-01',
          fxSource: data.source || 'curated_fallback',
          fxLoaded: true,
        });
      }
    } catch {
      set({ fxLoaded: true });
    }
  },

  setTheme: (themeId) => {
    const applied = applyTheme(themeId);
    set({ activeTheme: applied });
  },

  setDisplayCurrency: (code) => {
    const next = String(code || 'USD').toUpperCase();
    writePref(CURRENCY_KEY, next);
    set({ displayCurrency: next });
  },

  setLanguage: (langCode) => {
    const next = SUPPORTED_LANGUAGES.some((l) => l.code === langCode) ? langCode : 'en';
    writePref(LANG_KEY, next);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('lang', next);
    }
    set({ language: next });
  },

  setUnitSystem: (units) => {
    const next = units === 'imperial' ? 'imperial' : 'metric';
    writePref(UNITS_KEY, next);
    set({ unitSystem: next });
  },

  setDensity: (density) => {
    const next = density === 'compact' ? 'compact' : 'comfortable';
    writePref(DENSITY_KEY, next);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-density', next);
    }
    set({ density: next });
  },

  setReduceMotion: (reduced) => {
    const val = Boolean(reduced);
    writePref(MOTION_KEY, val ? 'reduced' : 'system');
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-motion', val ? 'reduced' : 'system');
    }
    set({ reduceMotion: val });
  },

  syncFromUser: (user) => {
    if (!user) return;
    set((prev) => {
      const next = {};
      if (user.preferredCurrency && !readPref(CURRENCY_KEY, '')) {
        next.displayCurrency = user.preferredCurrency;
        writePref(CURRENCY_KEY, user.preferredCurrency);
      }
      if (user.preferredLang && SUPPORTED_LANGUAGES.some((l) => l.code === user.preferredLang)) {
        next.language = user.preferredLang;
        writePref(LANG_KEY, user.preferredLang);
        if (typeof document !== 'undefined') {
          document.documentElement.setAttribute('lang', user.preferredLang);
        }
      }
      return Object.keys(next).length > 0 ? next : prev;
    });
  },

  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
  setSidebarOpen: (open) => set({ sidebarOpen: open }),

  toggleCommandPalette: () => set((s) => ({ commandPaletteOpen: !s.commandPaletteOpen })),
  setCommandPaletteOpen: (open) => set({ commandPaletteOpen: open }),

  toggleNotifications: () => set((s) => ({ notificationsOpen: !s.notificationsOpen })),
  setNotificationsOpen: (open) => set({ notificationsOpen: open }),
}));
