import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Briefcase,
  ChevronDown,
  LogIn,
  LogOut,
  Menu,
  Search,
  Settings,
  Shield,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { APP_NAME } from '../../config/env';
import { useTranslation } from '../../i18n';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { BrandMark } from '../ui/BrandMark';
import { PersonalisationPopover } from './PersonalisationPopover';

export function Navbar({ showSidebarToggle = false }) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const { user, isAuthenticated, openAuthModal, logout } = useAuthStore();
  const { toggleSidebar, toggleNotifications, toggleCommandPalette } = useUiStore();
  const { t } = useTranslation();

  const location = useLocation();
  const navigate = useNavigate();
  const profileRef = useRef(null);

  const searchParams = new URLSearchParams(location.search);
  const isExploreRoute = location.pathname === '/explore';
  const isTrekRoute = isExploreRoute && searchParams.get('regionType') === 'trek_corridor';

  useEffect(() => {
    const handleClick = (e) => {
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        setProfileOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  const handleLogout = async () => {
    setProfileOpen(false);
    setMobileMenuOpen(false);
    await logout();
    navigate('/');
  };

  const navLinkClass = (active) =>
    `relative text-[14px] font-display font-semibold px-3 py-2 rounded-lg transition-colors ${
      active
        ? 'text-theme-text bg-theme-surface border border-theme-border/80'
        : 'text-theme-subtle hover:text-theme-text hover:bg-theme-surface/60'
    }`;

  return (
    <header className="sticky top-0 z-40 h-[70px] bg-theme-bg/92 backdrop-blur-md border-b border-theme-border w-full">
      <div className="page-container h-full flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 sm:gap-4">
          {showSidebarToggle && isAuthenticated && (
            <button
              type="button"
              onClick={toggleSidebar}
              className="lg:hidden p-2 rounded-lg border border-theme-border text-theme-text hover:bg-theme-surface cursor-pointer"
              aria-label="Toggle travel menu"
            >
              <Menu size={18} />
            </button>
          )}

          <Link to="/" className="flex items-center gap-3 select-none group">
            <BrandMark size={36} className="shadow-xs group-hover:scale-105 transition-transform" />
            <div className="flex flex-col">
              <span className="font-display font-extrabold text-[19px] leading-none tracking-tight text-theme-text">
                {APP_NAME}
              </span>
              <span className="hidden sm:block text-[10px] font-mono uppercase tracking-[0.16em] text-theme-subtle mt-0.5">
                {t('app.tagline')}
              </span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-1.5 ml-4" aria-label="Main navigation">
            <Link to="/explore" className={navLinkClass(isExploreRoute && !isTrekRoute)}>
              {t('nav.explore')}
            </Link>
            <Link to="/explore?regionType=trek_corridor" className={navLinkClass(isTrekRoute)}>
              {t('nav.treksAndCorridors')}
            </Link>
            {isAuthenticated && (
              <>
                <NavLink to="/trips" className={({ isActive }) => navLinkClass(isActive)}>
                  {t('nav.myTrips')}
                </NavLink>
                <NavLink to="/preferences" className={({ isActive }) => navLinkClass(isActive)}>
                  {t('nav.preferences')}
                </NavLink>
              </>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          {isAuthenticated && (
            <button
              type="button"
              onClick={toggleCommandPalette}
              title={t('nav.commandSearch')}
              aria-label={t('nav.commandSearch')}
              className="hidden xl:flex items-center gap-1.5 p-2 rounded-lg border border-theme-border bg-theme-surface/60 hover:bg-theme-surface text-xs text-theme-subtle hover:text-theme-text cursor-pointer"
            >
              <Search size={14} className="text-theme-accent" />
            </button>
          )}

          <PersonalisationPopover />

          {isAuthenticated && (
            <button
              type="button"
              onClick={toggleNotifications}
              className="p-2.5 rounded-lg border border-theme-border text-theme-subtle hover:text-theme-text hover:bg-theme-surface cursor-pointer"
              aria-label={t('nav.notifications')}
            >
              <Bell size={16} />
            </button>
          )}

          {!isAuthenticated ? (
            <div className="hidden sm:flex items-center gap-2">
              <button
                type="button"
                onClick={() => openAuthModal({ mode: 'login' })}
                className="text-[13px] font-display font-semibold text-theme-text hover:text-theme-accent px-3 py-2 rounded-lg cursor-pointer"
              >
                {t('nav.signIn')}
              </button>
              <button
                type="button"
                onClick={() => openAuthModal({ mode: 'register' })}
                className="bg-theme-accent hover:opacity-92 text-white text-[13px] font-display font-bold px-4 py-2 rounded-lg flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <LogIn size={14} />
                <span>{t('nav.register')}</span>
              </button>
            </div>
          ) : (
            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((o) => !o)}
                className="flex items-center gap-2 hover:bg-theme-surface px-2.5 py-1.5 rounded-lg border border-transparent hover:border-theme-border cursor-pointer"
              >
                <div className="w-8 h-8 rounded-lg bg-theme-accent/15 border border-theme-accent/35 text-theme-accent font-display font-bold text-xs flex items-center justify-center">
                  {(user?.firstName?.[0] || user?.email?.[0] || 'U').toUpperCase()}
                </div>
                <span className="hidden sm:inline text-[13px] font-semibold text-theme-text">
                  {user?.firstName || t('nav.profile')}
                </span>
                <ChevronDown size={13} className="text-theme-subtle" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2.5 w-64 bg-theme-elevated border border-theme-border rounded-xl shadow-2xl py-2.5 z-50 animate-scale-in">
                  <div className="px-4 py-2.5 border-b border-theme-border/60 mb-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-theme-text truncate">
                        {user?.firstName} {user?.lastName}
                      </p>
                      {user?.role === 'admin' && (
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-theme-accent/15 text-theme-accent border border-theme-accent/30">
                          {t('nav.admin')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-theme-subtle truncate mt-0.5">{user?.email}</p>
                  </div>

                  <div className="px-2 space-y-1">
                    <Link
                      to="/trips"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-theme-text hover:bg-theme-bg rounded-lg"
                    >
                      <Briefcase size={14} className="text-theme-accent" />
                      <span>{t('nav.myTrips')}</span>
                    </Link>
                    <Link
                      to="/preferences"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-theme-text hover:bg-theme-bg rounded-lg"
                    >
                      <SlidersHorizontal size={14} className="text-theme-accent" />
                      <span>{t('nav.preferences')}</span>
                    </Link>
                    <Link
                      to="/profile"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2 text-[13px] text-theme-text hover:bg-theme-bg rounded-lg"
                    >
                      <Settings size={14} className="text-theme-accent" />
                      <span>{t('nav.profile')}</span>
                    </Link>
                    {user?.role === 'admin' && (
                      <Link
                        to="/admin"
                        onClick={() => setProfileOpen(false)}
                        className="flex items-center gap-2.5 px-3 py-2 text-[13px] font-semibold text-theme-accent hover:bg-theme-bg rounded-lg"
                      >
                        <Shield size={14} />
                        <span>{t('nav.admin')}</span>
                      </Link>
                    )}
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-[13px] text-rose-500 hover:bg-rose-500/10 rounded-lg text-left cursor-pointer"
                    >
                      <LogOut size={14} />
                      <span>{t('nav.signOut')}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="md:hidden p-2 rounded-lg border border-theme-border text-theme-text hover:bg-theme-surface cursor-pointer"
            aria-label="Toggle mobile menu"
          >
            {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-theme-surface border-b border-theme-border px-5 py-4 space-y-2 shadow-lg animate-fade-in">
          <Link
            to="/explore"
            onClick={() => setMobileMenuOpen(false)}
            className="block px-3 py-2.5 rounded-lg text-sm font-semibold text-theme-text hover:bg-theme-bg"
          >
            {t('nav.explore')}
          </Link>
          <Link
            to="/explore?regionType=trek_corridor"
            onClick={() => setMobileMenuOpen(false)}
            className="block px-3 py-2.5 rounded-lg text-sm font-semibold text-theme-text hover:bg-theme-bg"
          >
            {t('nav.treksAndCorridors')}
          </Link>
          {isAuthenticated ? (
            <>
              <Link
                to="/trips"
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2.5 rounded-lg text-sm font-semibold text-theme-text hover:bg-theme-bg"
              >
                {t('nav.myTrips')}
              </Link>
              <Link
                to="/preferences"
                onClick={() => setMobileMenuOpen(false)}
                className="block px-3 py-2.5 rounded-lg text-sm font-semibold text-theme-text hover:bg-theme-bg"
              >
                {t('nav.preferences')}
              </Link>
            </>
          ) : (
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openAuthModal({ mode: 'login' });
                }}
                className="flex-1 py-2.5 rounded-lg border border-theme-border text-sm font-semibold text-theme-text cursor-pointer"
              >
                {t('nav.signIn')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  openAuthModal({ mode: 'register' });
                }}
                className="flex-1 py-2.5 rounded-lg bg-theme-accent text-white text-sm font-semibold cursor-pointer"
              >
                {t('nav.register')}
              </button>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
