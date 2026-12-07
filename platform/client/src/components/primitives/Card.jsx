import React from 'react';

export function Card({ children, hover = false, className = '', ...props }) {
  return (
    <div
      className={`bg-theme-elevated border border-theme-border rounded-xl p-6 sm:p-7 transition-all duration-200 ${
        hover ? 'card-interactive hover:border-theme-accent/55' : ''
      } ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({ children, className = '', ...props }) {
  return (
    <div className={`flex flex-col gap-1.5 mb-4 ${className}`} {...props}>
      {children}
    </div>
  );
}

export function CardTitle({ children, className = '', ...props }) {
  return (
    <h3 className={`font-display font-bold text-lg sm:text-xl text-theme-text ${className}`} {...props}>
      {children}
    </h3>
  );
}

export function CardDescription({ children, className = '', ...props }) {
  return (
    <p className={`text-sm text-theme-subtle leading-relaxed ${className}`} {...props}>
      {children}
    </p>
  );
}

export function CardContent({ children, className = '', ...props }) {
  return (
    <div className={`text-[15px] text-theme-text/90 ${className}`} {...props}>
      {children}
    </div>
  );
}
