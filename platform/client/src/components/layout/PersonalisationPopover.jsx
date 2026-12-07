import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, RotateCcw, Ruler, Settings as SettingsIcon, Sparkles } from 'lucide-react';
import { useTranslation } from '../../i18n';
import { useAuthStore } from '../../store/authStore';
import { SUPPORTED_LANGUAGES, useUiStore } from '../../store/uiStore';
import api from '../../utils/api';
import { SUPPORTED_CURRENCIES } from '../../utils/formatters';
import { THEMES } from '../../utils/themes';
import { Select } from '../primitives/Select';
import { useToast } from '../ui/ToastProvider';

export function PersonalisationPopover() {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const { isAuthenticated, setAuthenticatedUser } = useAuthStore();
  const { showToast } = useToast();
  const { t } = useTranslation();

  const {
    activeTheme,
    setTheme,
    displayCurrency,
    setDisplayCurrency,
    language,
    setLanguage,
    unitSystem,
    setUnitSystem,
    density,
    setDensity,
    reduceMotion,
    setReduceMotion,
    fxAsOf,
    fxSource,
  } = useUiStore();

  useEffect(() => {
    const onOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) setOpen(false);
    };
    const onEscape = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, []);

  const syncAccountSetting = async (payload, label) => {
    if (!isAuthenticated) return;
    try {
      const res = await api.patch('/users/me', payload);
      if (res.data?.user) setAuthenticatedUser(res.data.user);
      showToast('success', t('app.save'), `${label}`);
    } catch {
      // Keep local preference active cleanly
    }
  };

  const handleResetDefaults = () => {
    setTheme('expedition-light');
    setDisplayCurrency('USD');
    setLanguage('en');
    setUnitSystem('metric');
    setDensity('comfortable');
    setReduceMotion(false);
    syncAccountSetting({ preferredCurrency: 'USD', preferredLang: 'en' }, 'Default preferences');
  };

  const activeThemeObj = THEMES.find((th) => th.id === activeTheme) || THEMES[0];

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={t('nav.openSettings')}
        className="flex items-center gap-2 border border-theme-border bg-theme-surface/75 hover:bg-theme-surface hover:border-theme-accent/55 text-theme-text px-3 py-2 rounded-lg text-[13px] font-medium cursor-pointer"
      >
        <span
          className="w-3 h-3 rounded-sm border border-black/20 shrink-0"
          style={{ backgroundColor: activeThemeObj.preview.accent }}
        />
        <SettingsIcon size={14} className="text-theme-accent sm:hidden" />
        <span className="hidden sm:inline font-mono text-xs font-semibold">
          {displayCurrency} · {language.toUpperCase()} · {unitSystem === 'metric' ? 'KM/°C' : 'MI/°F'}
        </span>
        <ChevronDown size={13} className={`opacity-65 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('settings.title')}
          className="absolute right-0 mt-2.5 w-[330px] sm:w-[375px] bg-theme-elevated border border-theme-border rounded-xl shadow-2xl p-4 z-50 space-y-4 animate-scale-in"
        >
          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-theme-border/70">
            <div>
              <h3 className="font-display font-bold text-sm text-theme-text">{t('settings.title')}</h3>
              <p className="text-[11px] text-theme-subtle">{t('settings.subtitle')}</p>
            </div>
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-theme-subtle hover:text-theme-accent px-2 py-1 rounded-md border border-theme-border hover:border-theme-accent/45 cursor-pointer"
            >
              <RotateCcw size={11} />
              <span>{t('settings.resetDefaults')}</span>
            </button>
          </div>

          {/* 1. Theme Selector */}
          <div className="space-y-2">
            <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-theme-subtle block">
              {t('settings.theme')}
            </span>
            <div className="grid grid-cols-5 gap-1.5">
              {THEMES.map((themeItem) => {
                const selected = activeTheme === themeItem.id;
                return (
                  <button
                    key={themeItem.id}
                    type="button"
                    title={themeItem.name}
                    onClick={() => setTheme(themeItem.id)}
                    className={`p-1.5 rounded-lg border text-center cursor-pointer transition-all ${
                      selected
                        ? 'border-theme-accent ring-2 ring-theme-accent/25 bg-theme-bg'
                        : 'border-theme-border bg-theme-bg/50 hover:border-theme-accent/50'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-0.5 mb-1">
                      <span
                        className="w-3 h-3 rounded-sm border border-black/15"
                        style={{ backgroundColor: themeItem.preview.bg }}
                      />
                      <span
                        className="w-3 h-3 rounded-sm border border-black/15"
                        style={{ backgroundColor: themeItem.preview.accent }}
                      />
                    </div>
                    <span className="block text-[10px] font-semibold truncate text-theme-text">
                      {themeItem.name.split(' ')[0]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Currency & Language (Custom Themed Select) */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-theme-subtle block">
                {t('settings.currency')}
              </span>
              <Select
                size="sm"
                ariaLabel={t('settings.currency')}
                value={displayCurrency}
                options={SUPPORTED_CURRENCIES.map((code) => ({ value: code, label: code }))}
                onChange={(val) => {
                  setDisplayCurrency(val);
                  syncAccountSetting({ preferredCurrency: val }, `${t('settings.currency')} (${val})`);
                }}
              />
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-theme-subtle flex items-center gap-1">
                <Globe size={11} /> <span>{t('settings.language')}</span>
              </span>
              <Select
                size="sm"
                ariaLabel={t('settings.language')}
                value={language}
                options={SUPPORTED_LANGUAGES.map((lang) => ({ value: lang.code, label: lang.label }))}
                onChange={(val) => {
                  setLanguage(val);
                  syncAccountSetting({ preferredLang: val }, `${t('settings.language')} (${val.toUpperCase()})`);
                }}
              />
            </div>
          </div>

          {/* Live / Baseline FX Attribution */}
          <p className="text-[11px] font-mono text-theme-subtle bg-theme-bg/70 px-2.5 py-1.5 rounded-lg border border-theme-border/60">
            {fxAsOf
              ? fxSource === 'external_api'
                ? t('settings.fxRatesLive', { date: fxAsOf })
                : t('settings.fxRatesFallback', { date: fxAsOf })
              : 'Loading reference FX rates…'}
          </p>

          {/* 3. Measurement Units & Interface Density */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-theme-subtle flex items-center gap-1">
                <Ruler size={11} /> <span>{t('settings.units')}</span>
              </span>
              <div className="grid grid-cols-2 gap-1 bg-theme-bg p-1 rounded-lg border border-theme-border">
                {[
                  { id: 'metric', label: 'km · °C' },
                  { id: 'imperial', label: 'mi · °F' },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setUnitSystem(opt.id)}
                    className={`py-1.5 rounded-md text-[11px] font-mono font-semibold cursor-pointer ${
                      unitSystem === opt.id
                        ? 'bg-theme-accent text-white'
                        : 'text-theme-subtle hover:text-theme-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-theme-subtle flex items-center gap-1">
                <Sparkles size={11} /> <span>{t('settings.density')}</span>
              </span>
              <div className="grid grid-cols-2 gap-1 bg-theme-bg p-1 rounded-lg border border-theme-border">
                {[
                  { id: 'comfortable', label: t('settings.comfortable') },
                  { id: 'compact', label: t('settings.compact') },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDensity(opt.id)}
                    className={`py-1.5 rounded-md text-[11px] font-semibold cursor-pointer truncate px-1 ${
                      density === opt.id
                        ? 'bg-theme-accent text-white'
                        : 'text-theme-subtle hover:text-theme-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 4. Reduced Motion Toggle */}
          <button
            type="button"
            onClick={() => setReduceMotion(!reduceMotion)}
            className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-theme-bg border border-theme-border hover:border-theme-accent/50 text-xs cursor-pointer"
          >
            <span className="font-semibold text-theme-text">{t('settings.reduceMotion')}</span>
            <span
              className={`inline-flex items-center gap-1 font-mono text-[11px] px-2 py-0.5 rounded ${
                reduceMotion ? 'bg-theme-accent text-white' : 'bg-theme-surface text-theme-subtle'
              }`}
            >
              {reduceMotion && <Check size={10} />}
              {reduceMotion ? t('settings.on') : t('settings.off')}
            </span>
          </button>

          {isAuthenticated && (
            <p className="text-[11px] text-theme-subtle leading-snug">{t('settings.syncNote')}</p>
          )}
        </div>
      )}
    </div>
  );
}
