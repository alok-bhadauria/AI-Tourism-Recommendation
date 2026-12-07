/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

const MAX_VISIBLE_TOASTS = 4;
const EXIT_ANIMATION_MS = 200;
const DEDUP_WINDOW_MS = 2000;

const DEFAULT_DURATIONS = {
  success: 4200,
  info: 4500,
  warning: 5500,
  error: 6500,
};

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const recentKeysRef = useRef(new Map());
  const timersRef = useRef(new Map());

  const finalizeRemove = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (id) => {
      setToasts((prev) =>
        prev.map((t) => (t.id === id ? { ...t, exiting: true } : t))
      );
      setTimeout(() => finalizeRemove(id), EXIT_ANIMATION_MS);
    },
    [finalizeRemove]
  );

  const showToast = useCallback(
    (type, title, message, duration) => {
      const safeType = DEFAULT_DURATIONS[type] ? type : 'info';
      const dedupKey = `${safeType}::${title || ''}::${message || ''}`;
      const now = Date.now();
      const prevTs = recentKeysRef.current.get(dedupKey);
      if (prevTs && now - prevTs < DEDUP_WINDOW_MS) {
        return;
      }
      recentKeysRef.current.set(dedupKey, now);

      const id = `${now}-${Math.random().toString(36).slice(2, 8)}`;
      const effectiveDuration = duration ?? DEFAULT_DURATIONS[safeType];

      setToasts((prev) => {
        const next = [...prev, { id, type: safeType, title, message, exiting: false }];
        if (next.length > MAX_VISIBLE_TOASTS) {
          return next.slice(next.length - MAX_VISIBLE_TOASTS);
        }
        return next;
      });

      if (effectiveDuration > 0) {
        const timer = setTimeout(() => dismissToast(id), effectiveDuration);
        timersRef.current.set(id, timer);
      }
    },
    [dismissToast]
  );

  const icons = {
    success: <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" aria-hidden="true" />,
    error: <AlertCircle className="h-5 w-5 text-rose-500 shrink-0 mt-0.5" aria-hidden="true" />,
    warning: <AlertTriangle className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" aria-hidden="true" />,
    info: <Info className="h-5 w-5 text-sky-500 shrink-0 mt-0.5" aria-hidden="true" />,
  };

  const borders = {
    success: 'border-emerald-500/45',
    error: 'border-rose-500/45',
    warning: 'border-amber-500/45',
    info: 'border-sky-500/45',
  };

  return (
    <ToastContext.Provider value={{ showToast, removeToast: dismissToast }}>
      {children}
      <div
        aria-live="polite"
        aria-relevant="additions text"
        className="fixed bottom-5 right-5 z-[9500] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2.5rem)] pointer-events-none"
      >
        {toasts.map((t) => {
          const isUrgent = t.type === 'error' || t.type === 'warning';
          return (
            <div
              key={t.id}
              role={isUrgent ? 'alert' : 'status'}
              aria-atomic="true"
              className={`pointer-events-auto flex items-start gap-3 p-4 rounded-xl bg-theme-surface text-theme-text border-2 shadow-xl ${
                t.exiting ? 'animate-toast-out' : 'animate-toast-in'
              } ${borders[t.type] || borders.info}`}
            >
              {icons[t.type] || icons.info}
              <div className="flex-1 min-w-0">
                {t.title && <h4 className="text-xs font-bold font-display">{t.title}</h4>}
                {t.message && (
                  <p className="text-[11px] text-theme-subtle leading-relaxed mt-0.5">{t.message}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="text-theme-subtle hover:text-theme-text p-0.5 rounded cursor-pointer shrink-0"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
