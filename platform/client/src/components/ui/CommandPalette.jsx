import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Briefcase, Compass, Mountain, Palette, Search, Shield, SlidersHorizontal } from 'lucide-react';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { THEMES } from '../../utils/themes';

function CommandPaletteDialog({ onClose }) {
  const { setTheme } = useUiStore();
  const { user, isAuthenticated } = useAuthStore();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef(null);

  const navItems = [
    { label: 'Explore Destinations & Trail Corridors', icon: Compass, action: () => navigate('/explore') },
    { label: 'Browse High-Altitude Treks', icon: Mountain, action: () => navigate('/explore?regionType=trek_corridor') },
  ];

  if (isAuthenticated) {
    navItems.push(
      { label: 'Go to My Saved Trips', icon: Briefcase, action: () => navigate('/trips') },
      { label: 'Edit Travel Preferences & Style', icon: SlidersHorizontal, action: () => navigate('/preferences') }
    );
  }

  if (user?.role === 'admin') {
    navItems.push({ label: 'Admin Operations Panel', icon: Shield, action: () => navigate('/admin') });
  }

  const themeItems = THEMES.map((t) => ({
    label: `Theme: ${t.name}`,
    icon: Palette,
    action: () => setTheme(t.id),
  }));

  const items = [...navItems, ...themeItems];
  const filtered = items.filter((item) =>
    item.label.toLowerCase().includes(query.trim().toLowerCase())
  );

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((p) => (p + 1) % Math.max(1, filtered.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((p) => (p - 1 + Math.max(1, filtered.length)) % Math.max(1, filtered.length));
      } else if (e.key === 'Enter' && filtered[selectedIndex]) {
        e.preventDefault();
        filtered[selectedIndex].action();
        onClose();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filtered, selectedIndex, onClose]);

  return (
    <div
      className="fixed inset-0 bg-black/55 backdrop-blur-sm z-50 flex items-start justify-center pt-[14vh] px-4 animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Quick Travel Finder"
    >
      <div
        className="w-full max-w-lg bg-theme-surface border border-theme-border rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 py-3 border-b border-theme-border">
          <Search className="h-4 w-4 text-theme-subtle" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to destinations, saved trips, or themes…"
            className="flex-1 bg-transparent text-sm text-theme-text outline-none placeholder:text-theme-subtle"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-[10px] font-mono px-2 py-0.5 rounded border border-theme-border text-theme-subtle hover:text-theme-text cursor-pointer"
          >
            Close
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto p-2 space-y-1">
          {filtered.length > 0 ? (
            filtered.map((item, idx) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  item.action();
                  onClose();
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-semibold text-left cursor-pointer ${
                  idx === selectedIndex
                    ? 'bg-theme-bg text-theme-text border border-theme-border'
                    : 'text-theme-subtle hover:text-theme-text hover:bg-theme-bg/50'
                }`}
              >
                <item.icon className="h-4 w-4 shrink-0 text-theme-accent" />
                <span className="flex-1">{item.label}</span>
                {idx === selectedIndex && <ArrowRight className="h-3.5 w-3.5 opacity-70" />}
              </button>
            ))
          ) : (
            <p className="text-center text-xs text-theme-subtle py-6">No matching pages or themes.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function CommandPalette() {
  const { commandPaletteOpen, setCommandPaletteOpen } = useUiStore();
  if (!commandPaletteOpen) return null;
  return <CommandPaletteDialog onClose={() => setCommandPaletteOpen(false)} />;
}
