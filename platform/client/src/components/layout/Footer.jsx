import React, { useState } from 'react';
import { Compass, Database, Lock, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import { APP_NAME } from '../../config/env';
import { useTranslation } from '../../i18n';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { Modal } from '../primitives';
import { BrandMark } from '../ui/BrandMark';

export function Footer() {
  const { isAuthenticated, openAuthModal } = useAuthStore();
  const { displayCurrency, unitSystem, language } = useUiStore();
  const { t } = useTranslation();
  const [activeInfoKey, setActiveInfoKey] = useState(null);

  const infoContent = {
    about: {
      title: t('footer.aboutTitle'),
      body: t('footer.aboutBody'),
    },
    sources: {
      title: t('footer.sourcesTitle'),
      body: t('footer.sourcesBody'),
    },
    privacy: {
      title: t('footer.privacyTitle'),
      body: t('footer.privacyBody'),
    },
  };

  const activeInfo = activeInfoKey ? infoContent[activeInfoKey] : null;

  return (
    <footer className="bg-theme-surface border-t border-theme-border mt-20">
      <div className="page-container py-12 lg:py-14">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-10">
          {/* Brand Column */}
          <div className="lg:col-span-4 space-y-4">
            <Link to="/" className="inline-flex items-center gap-2.5 select-none">
              <BrandMark size={34} />
              <span className="font-display font-extrabold text-lg text-theme-text">
                {APP_NAME}
              </span>
            </Link>
            <p className="text-sm text-theme-subtle leading-relaxed max-w-sm">
              {t('footer.brandBlurb')}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs font-mono text-theme-subtle">
              <span className="px-2.5 py-1 rounded-md bg-theme-bg border border-theme-border">
                {displayCurrency} · {language.toUpperCase()} · {unitSystem === 'metric' ? 'METRIC' : 'IMPERIAL'}
              </span>
            </div>
          </div>

          {/* Column 1: Discover */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="font-display font-bold text-xs uppercase tracking-[0.14em] text-theme-text">
              {t('footer.colDiscover')}
            </h4>
            <ul className="space-y-2 text-sm text-theme-subtle">
              <li>
                <Link to="/explore" className="hover:text-theme-accent transition-colors">
                  {t('footer.linkDestinations')}
                </Link>
              </li>
              <li>
                <Link to="/explore?regionType=trek_corridor" className="hover:text-theme-accent transition-colors">
                  {t('footer.linkTreks')}
                </Link>
              </li>
              <li>
                <Link to="/explore?regionType=region" className="hover:text-theme-accent transition-colors">
                  {t('footer.linkHighland')}
                </Link>
              </li>
              <li>
                <Link to="/explore?regionType=island" className="hover:text-theme-accent transition-colors">
                  {t('footer.linkCoastal')}
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 2: Trip Planning */}
          <div className="lg:col-span-2 space-y-3">
            <h4 className="font-display font-bold text-xs uppercase tracking-[0.14em] text-theme-text">
              {t('footer.colPlanning')}
            </h4>
            <ul className="space-y-2 text-sm text-theme-subtle">
              <li>
                <Link to="/" className="hover:text-theme-accent transition-colors">
                  {t('footer.linkAiPlanner')}
                </Link>
              </li>
              {isAuthenticated ? (
                <>
                  <li>
                    <Link to="/trips" className="hover:text-theme-accent transition-colors">
                      {t('footer.linkMyTrips')}
                    </Link>
                  </li>
                  <li>
                    <Link to="/preferences" className="hover:text-theme-accent transition-colors">
                      {t('footer.linkPreferences')}
                    </Link>
                  </li>
                  <li>
                    <Link to="/profile" className="hover:text-theme-accent transition-colors">
                      {t('footer.linkProfile')}
                    </Link>
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <button
                      type="button"
                      onClick={() => openAuthModal({ mode: 'login' })}
                      className="hover:text-theme-accent transition-colors cursor-pointer"
                    >
                      {t('nav.signIn')}
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => openAuthModal({ mode: 'register' })}
                      className="hover:text-theme-accent transition-colors cursor-pointer"
                    >
                      {t('nav.register')}
                    </button>
                  </li>
                </>
              )}
            </ul>
          </div>

          {/* Column 3: Information & Data */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="font-display font-bold text-xs uppercase tracking-[0.14em] text-theme-text">
              {t('footer.colAbout')}
            </h4>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setActiveInfoKey('about')}
                className="w-full text-left p-2.5 rounded-lg bg-theme-bg/75 border border-theme-border hover:border-theme-accent/55 flex items-center gap-2 text-xs font-semibold text-theme-text cursor-pointer"
              >
                <Compass size={14} className="text-theme-accent shrink-0" />
                <span>{t('footer.infoAbout')}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveInfoKey('sources')}
                className="w-full text-left p-2.5 rounded-lg bg-theme-bg/75 border border-theme-border hover:border-theme-accent/55 flex items-center gap-2 text-xs font-semibold text-theme-text cursor-pointer"
              >
                <Database size={14} className="text-theme-accent shrink-0" />
                <span>{t('footer.infoDataSources')}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveInfoKey('privacy')}
                className="w-full text-left p-2.5 rounded-lg bg-theme-bg/75 border border-theme-border hover:border-theme-accent/55 flex items-center gap-2 text-xs font-semibold text-theme-text cursor-pointer"
              >
                <Lock size={14} className="text-theme-accent shrink-0" />
                <span>{t('footer.infoPrivacy')}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="border-t border-theme-border/80 mt-10 pt-6 flex flex-col sm:flex-row justify-between items-center gap-3 text-xs text-theme-subtle">
          <div className="flex items-center gap-2">
            <Sparkles size={13} className="text-theme-accent" />
            <span>
              &copy; {new Date().getFullYear()} {APP_NAME} — OpenStreetMap (ODbL), OpenWeatherMap &amp; Frankfurter ECB.
            </span>
          </div>
          <span className="font-mono text-[11px]">{t('footer.epistemicLegend')}</span>
        </div>
      </div>

      <Modal
        isOpen={Boolean(activeInfo)}
        onClose={() => setActiveInfoKey(null)}
        title={activeInfo?.title || ''}
        maxWidth="max-w-lg"
      >
        {activeInfo && <p className="text-sm text-theme-text leading-relaxed">{activeInfo.body}</p>}
      </Modal>
    </footer>
  );
}
