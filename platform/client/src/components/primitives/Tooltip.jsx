import React, { useId, useState } from 'react';

export function Tooltip({ content, children }) {
  const [visible, setVisible] = useState(false);
  const tipId = useId();

  if (!content) return children;

  return (
    <span
      className="relative inline-flex items-center"
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      <span aria-describedby={visible ? tipId : undefined} className="inline-flex items-center">
        {children}
      </span>
      {visible && (
        <span
          id={tipId}
          role="tooltip"
          className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-1.5 rounded-lg bg-theme-text text-theme-bg text-[11px] font-medium whitespace-nowrap shadow-lg z-50 pointer-events-none animate-fade-in"
        >
          {content}
        </span>
      )}
    </span>
  );
}
