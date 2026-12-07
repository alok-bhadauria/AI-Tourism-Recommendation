import React from 'react';
import { Compass } from 'lucide-react';
import { Button } from './Button';

export function EmptyState({
  icon: Icon = Compass,
  title = 'No results found',
  description = 'Try broadening your search filters or exploring curated destinations.',
  actionText,
  actionLabel,
  onAction,
}) {
  const ctaLabel = actionLabel || actionText;
  return (
    <div className="flex flex-col items-center justify-center text-center p-8 border border-dashed border-theme-border rounded-2xl bg-theme-surface/35">
      <div className="p-3 bg-theme-border/35 text-theme-subtle rounded-xl mb-3">
        <Icon className="h-7 w-7" />
      </div>
      <h3 className="text-sm font-bold text-theme-text mb-1 font-display tracking-wide">{title}</h3>
      <p className="text-xs text-theme-subtle max-w-sm mb-4 leading-relaxed">{description}</p>
      {ctaLabel && onAction && (
        <Button variant="secondary" size="sm" onClick={onAction}>
          {ctaLabel}
        </Button>
      )}
    </div>
  );
}
