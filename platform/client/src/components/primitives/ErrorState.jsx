import React from 'react';
import { AlertCircle, RefreshCw, WifiOff } from 'lucide-react';
import { Button } from './Button';

export function ErrorState({
  title = 'Unable to load data',
  message = 'Something interrupted communication with IntelliWander services.',
  recoveryHint = '',
  isOffline = false,
  onRetry,
}) {
  const Icon = isOffline ? WifiOff : AlertCircle;
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center text-center p-8 border border-rose-500/25 rounded-2xl bg-theme-surface"
    >
      <div className="p-3 bg-rose-500/12 text-rose-500 rounded-xl mb-3">
        <Icon className="h-7 w-7" />
      </div>
      <h3 className="text-sm font-bold text-theme-text mb-1 font-display tracking-wide">{title}</h3>
      <p className="text-xs text-theme-subtle max-w-md leading-relaxed">{message}</p>
      {recoveryHint && (
        <p className="text-[11px] text-theme-accent font-medium mt-2 max-w-md">{recoveryHint}</p>
      )}
      {onRetry && (
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry} className="mt-4">
          Retry
        </Button>
      )}
    </div>
  );
}
