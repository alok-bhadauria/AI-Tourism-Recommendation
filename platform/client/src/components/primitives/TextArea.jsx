import React, { useId } from 'react';

export function TextArea({
  label,
  description,
  error,
  className = '',
  disabled = false,
  required = false,
  rows = 3,
  ...props
}) {
  const areaId = useId();
  const descId = useId();
  const errorId = useId();

  return (
    <div className="flex flex-col gap-1.5 w-full">
      {label && (
        <label htmlFor={areaId} className="text-[13px] font-semibold text-theme-subtle">
          {label}
          {required && (
            <span className="text-theme-accent ml-1" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}

      <textarea
        id={areaId}
        rows={rows}
        disabled={disabled}
        required={required}
        aria-invalid={!!error}
        aria-describedby={`${description ? descId : ''} ${error ? errorId : ''}`.trim() || undefined}
        className={`w-full bg-theme-bg text-theme-text border border-theme-border rounded-lg px-4 py-3 text-[15px] placeholder:text-theme-subtle/70 focus:outline-none focus:border-theme-accent transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed resize-none ${
          error ? 'border-rose-500' : ''
        } ${className}`}
        {...props}
      />

      {description && !error && (
        <p id={descId} className="text-xs text-theme-subtle/85">
          {description}
        </p>
      )}

      {error && (
        <p id={errorId} className="text-xs text-rose-500 font-medium animate-fade-in" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
