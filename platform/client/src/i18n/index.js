import { useCallback } from 'react';
import { useUiStore } from '../store/uiStore';
import { en } from './translations/en';
import { hi } from './translations/hi';

const DICTIONARIES = {
  en,
  hi,
};

function getByPath(obj, path) {
  if (!obj || !path) return undefined;
  const parts = String(path).split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object' || !(p in cur)) return undefined;
    cur = cur[p];
  }
  return cur;
}

function interpolate(str, vars) {
  if (typeof str !== 'string' || !vars || typeof vars !== 'object') return str;
  return str.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    key in vars && vars[key] != null ? String(vars[key]) : match
  );
}

export function translate(language, key, varsOrFallback = undefined, fallback = undefined) {
  const vars = varsOrFallback && typeof varsOrFallback === 'object' ? varsOrFallback : undefined;
  const fallbackText =
    typeof varsOrFallback === 'string'
      ? varsOrFallback
      : typeof fallback === 'string'
        ? fallback
        : undefined;

  const dict = DICTIONARIES[language] || DICTIONARIES.en;
  let value = getByPath(dict, key);
  if (value === undefined && dict !== DICTIONARIES.en) {
    value = getByPath(DICTIONARIES.en, key);
  }
  if (typeof value === 'string') {
    return interpolate(value, vars);
  }
  if (fallbackText !== undefined) {
    return interpolate(fallbackText, vars);
  }
  return key;
}

export function getIntlLocale(language) {
  if (language === 'hi') return 'hi-IN';
  return 'en-US';
}

export function useTranslation() {
  const language = useUiStore((s) => s.language);

  const t = useCallback(
    (key, varsOrFallback = undefined, fallback = undefined) =>
      translate(language, key, varsOrFallback, fallback),
    [language]
  );

  return {
    t,
    language,
    isHindi: language === 'hi',
    locale: getIntlLocale(language),
  };
}
