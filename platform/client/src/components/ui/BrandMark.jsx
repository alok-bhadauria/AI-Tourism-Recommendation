import React from 'react';

/**
 * Authoritative IntelliWander BrandMark preserving the exact rounded-square pine-teal container
 * and Lucide Compass vector geometry used across header, footer, auth modal, and favicons.
 */
export function BrandMark({ size = 36, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect x="2" y="2" width="60" height="60" rx="14" className="fill-theme-accent" fill="#0f766e" />
      <g
        transform="translate(12, 12) scale(1.6667)"
        stroke="#ffffff"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="12" cy="12" r="10" />
        <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
      </g>
    </svg>
  );
}
