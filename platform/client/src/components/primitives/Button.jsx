import React from 'react';

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  className = '',
  icon: Icon,
  ...props
}) {
  const baseStyle =
    'inline-flex items-center justify-center font-display font-semibold rounded-lg transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent focus-visible:ring-offset-2 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 select-none active:scale-[0.98]';

  const variants = {
    primary: 'bg-theme-accent text-white hover:opacity-92 shadow-sm',
    secondary:
      'bg-theme-surface text-theme-text border border-theme-border hover:border-theme-accent/55 hover:bg-theme-bg',
    subtle:
      'bg-transparent text-theme-subtle hover:text-theme-text hover:bg-theme-surface/75',
    ghost:
      'bg-transparent text-theme-subtle hover:text-theme-text hover:bg-theme-surface/75',
    danger:
      'bg-rose-600 text-white hover:bg-rose-700 shadow-sm',
  };

  const sizes = {
    sm: 'px-3.5 py-2 text-[13px]',
    md: 'px-5 py-2.5 text-sm',
    lg: 'px-7 py-3.5 text-base',
  };

  return (
    <button
      disabled={disabled || loading}
      aria-busy={loading}
      className={`${baseStyle} ${variants[variant] || variants.primary} ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {loading ? (
        <span
          className="mr-2 animate-spin h-4 w-4 border-2 border-current border-t-transparent rounded-full"
          aria-hidden="true"
        />
      ) : Icon ? (
        <span className="mr-2" aria-hidden="true">
          <Icon className="h-4 w-4" />
        </span>
      ) : null}
      {children}
    </button>
  );
}
