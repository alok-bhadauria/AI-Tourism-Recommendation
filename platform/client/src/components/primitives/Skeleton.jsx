import React from 'react';

export function Skeleton({ className = '' }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-lg bg-theme-border/45 ${className}`}
    />
  );
}

export function CardSkeleton() {
  return (
    <div className="bg-theme-surface border border-theme-border rounded-xl p-6 sm:p-7 space-y-3.5">
      <Skeleton className="h-5 w-1/2" />
      <Skeleton className="h-3.5 w-1/3" />
      <Skeleton className="h-16 w-full" />
      <div className="flex gap-2 pt-2">
        <Skeleton className="h-6 w-20 rounded-md" />
        <Skeleton className="h-6 w-24 rounded-md" />
      </div>
    </div>
  );
}
