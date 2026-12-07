import React from 'react';

/**
 * Standardized editorial header for Admin Operations pages matching IntelliWander's
 * Field Journal typography & cartographic micro-labels.
 */
export function AdminPageHeader({ eyebrow, title, description, actions = null }) {
  return (
    <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-theme-border">
      <div className="space-y-1.5 max-w-2xl">
        {eyebrow && (
          <div className="flex items-center gap-2 text-[11px] font-mono font-semibold uppercase tracking-[0.16em] text-theme-accent">
            <span>{eyebrow}</span>
          </div>
        )}
        <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-theme-text">
          {title}
        </h1>
        {description && (
          <p className="text-sm text-theme-subtle leading-relaxed">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </header>
  );
}

/**
 * Compact or featured KPI tile preserving clear numeric hierarchy and theme contrast.
 */
export function AdminStatCard({
  label,
  value,
  hint,
  icon: Icon,
  accentColor,
  featured = false,
}) {
  return (
    <div
      className={`relative rounded-xl border p-4 sm:p-5 transition-colors ${
        featured
          ? 'bg-theme-elevated border-theme-accent/45 shadow-xs'
          : 'bg-theme-elevated border-theme-border hover:border-theme-accent/40'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-[11px] font-mono font-semibold uppercase tracking-[0.12em] text-theme-subtle">
          {label}
        </span>
        {Icon && (
          <span
            className="p-2 rounded-lg bg-theme-surface border border-theme-border/70 shrink-0"
            style={accentColor ? { color: accentColor } : undefined}
          >
            <Icon className="h-4 w-4 text-theme-accent" style={accentColor ? { color: accentColor } : undefined} aria-hidden="true" />
          </span>
        )}
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="text-2xl sm:text-[26px] font-display font-bold text-theme-text tabular-nums tracking-tight">
          {value}
        </span>
      </div>
      {hint && <p className="mt-1.5 text-xs text-theme-subtle">{hint}</p>}
    </div>
  );
}

/**
 * Consistent surface wrapper for analytics panels and operational tables.
 */
export function AdminPanel({ title, subtitle, action, children, className = '' }) {
  return (
    <section
      className={`bg-theme-elevated border border-theme-border rounded-xl p-5 sm:p-6 space-y-4 ${className}`}
    >
      {(title || subtitle || action) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-theme-border/70">
          <div>
            {title && (
              <h2 className="font-display font-bold text-base sm:text-lg text-theme-text">
                {title}
              </h2>
            )}
            {subtitle && <p className="text-xs text-theme-subtle mt-0.5">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
