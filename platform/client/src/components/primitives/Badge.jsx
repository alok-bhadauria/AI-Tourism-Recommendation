import React from 'react';

export function Badge({ children, variant = 'primary', className = '', ...props }) {
  const baseStyle =
    'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold tracking-tight select-none border';

  const variants = {
    primary: 'bg-theme-bg text-theme-text border-theme-border',
    secondary: 'bg-theme-border/30 text-theme-subtle border-theme-border/50',
    neutral: 'bg-theme-bg/70 text-theme-subtle border-theme-border/60',
    accent: 'bg-theme-accent/10 text-theme-accent border-theme-accent/30',
    verified: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
    success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30',
    estimated: 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30',
    warning: 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30',
    danger: 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30',
    assumed: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30',
  };

  return (
    <span className={`${baseStyle} ${variants[variant] || variants.primary} ${className}`} {...props}>
      {children}
    </span>
  );
}
