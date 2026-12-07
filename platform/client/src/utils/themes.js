export const THEME_STORAGE_KEY = 'intelliwander-theme';

export const THEMES = [
  {
    id: 'expedition-light',
    name: 'Expedition',
    mode: 'light',
    preview: { bg: '#f8f7f3', surface: '#efede6', text: '#1c242b', accent: '#0f766e' },
  },
  {
    id: 'nord-light',
    name: 'Nord Slate',
    mode: 'light',
    preview: { bg: '#eceff4', surface: '#e2e7f0', text: '#2e3440', accent: '#3b6ea5' },
  },
  {
    id: 'sepia',
    name: 'Travelogue',
    mode: 'light',
    preview: { bg: '#f4edd8', surface: '#ebe1c5', text: '#4b382a', accent: '#8d5524' },
  },
  {
    id: 'carbon',
    name: 'Night Camp',
    mode: 'dark',
    preview: { bg: '#121417', surface: '#1b1f24', text: '#f3f4f6', accent: '#14b8a6' },
  },
  {
    id: 'midnight-atlas',
    name: 'Midnight Atlas',
    mode: 'dark',
    preview: { bg: '#0b1120', surface: '#111c33', text: '#e2e8f0', accent: '#38bdf8' },
  },
];

export function readStoredTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return THEMES.some((t) => t.id === saved) ? saved : 'expedition-light';
  } catch {
    return 'expedition-light';
  }
}

export function applyTheme(themeId) {
  const safeTheme = THEMES.some((t) => t.id === themeId) ? themeId : 'expedition-light';
  try {
    localStorage.setItem(THEME_STORAGE_KEY, safeTheme);
  } catch {
    // Ignore storage restriction cleanly
  }
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', safeTheme);
  }
  return safeTheme;
}
