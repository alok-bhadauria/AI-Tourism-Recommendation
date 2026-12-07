import React from 'react';
import { NavLink } from 'react-router-dom';
import { Briefcase, Compass, Search, Shield, SlidersHorizontal, User } from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';

export function Sidebar() {
  const { user } = useAuthStore();
  const { sidebarOpen, setSidebarOpen, toggleCommandPalette } = useUiStore();

  const closeMobile = () => {
    if (window.innerWidth < 1024) setSidebarOpen(false);
  };

  const links = [
    { to: '/explore', label: 'Explore & Discover', icon: Compass },
    { to: '/trips', label: 'My Trips & Plans', icon: Briefcase },
    { to: '/preferences', label: 'Travel Preferences', icon: SlidersHorizontal },
    { to: '/profile', label: 'Account Settings', icon: User },
  ];

  const baseCls =
    'flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[13px] font-semibold transition-colors';

  return (
    <aside
      aria-label="Travel planner navigation"
      className={`fixed lg:sticky top-[72px] left-0 h-[calc(100vh-72px)] w-[276px] bg-theme-surface border-r border-theme-border z-30 flex flex-col justify-between p-4 ${
        sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:hidden'
      }`}
    >
      <div className="space-y-6">
        <div className="space-y-1">
          <span className="px-3 text-[10px] font-bold uppercase tracking-widest text-theme-subtle">
            Traveler Hub
          </span>
          {links.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={closeMobile}
              className={({ isActive }) =>
                `${baseCls} ${
                  isActive
                    ? 'bg-theme-bg text-theme-text border border-theme-border shadow-xs'
                    : 'text-theme-subtle hover:text-theme-text hover:bg-theme-bg/50'
                }`
              }
            >
              <item.icon size={15} className="text-theme-accent shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </div>

        {user?.role === 'admin' && (
          <div className="space-y-1">
            <span className="px-3 text-[10px] font-bold uppercase tracking-widest text-theme-subtle">
              Platform Governance
            </span>
            <NavLink
              to="/admin"
              onClick={closeMobile}
              className={`${baseCls} text-theme-accent hover:bg-theme-bg/60`}
            >
              <Shield size={15} />
              <span>Admin Operations Console</span>
            </NavLink>
          </div>
        )}
      </div>

      <div className="pt-4 border-t border-theme-border">
        <button
          type="button"
          onClick={toggleCommandPalette}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-theme-subtle hover:text-theme-text hover:bg-theme-bg/50 cursor-pointer"
        >
          <Search size={14} className="text-theme-accent" />
          <span>Quick Jump &amp; Themes</span>
        </button>
      </div>
    </aside>
  );
}
