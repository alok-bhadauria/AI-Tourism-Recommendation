import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

/**
 * Custom accessible Select / Listbox component that strictly follows IntelliWander's
 * CSS theme tokens across all 5 light and dark themes (avoiding native OS white select menus).
 */
export function Select({
  value,
  onChange,
  options = [],
  placeholder = 'Select…',
  disabled = false,
  className = '',
  triggerClassName = '',
  size = 'md',
  ariaLabel,
  id,
  name,
  align = 'left',
}) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef(null);
  const listRef = useRef(null);
  const generatedId = useId();
  const selectId = id || generatedId;

  const normalizedOptions = options.map((opt) =>
    typeof opt === 'string' || typeof opt === 'number'
      ? { value: String(opt), label: String(opt) }
      : { value: String(opt.value ?? ''), label: String(opt.label ?? opt.value ?? ''), hint: opt.hint, disabled: Boolean(opt.disabled) }
  );

  const selectedOption = normalizedOptions.find((o) => o.value === String(value ?? ''));

  useEffect(() => {
    const onOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const onEscape = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, []);

  const openMenu = () => {
    if (disabled) return;
    const idx = normalizedOptions.findIndex((o) => o.value === String(value ?? ''));
    setActiveIndex(idx >= 0 ? idx : 0);
    setOpen(true);
  };

  const handleSelect = (opt) => {
    if (opt.disabled || disabled) return;
    onChange?.(opt.value);
    setOpen(false);
  };

  const handleKeyDown = (e) => {
    if (disabled) return;
    if (!open && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      openMenu();
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => {
        let next = prev + 1;
        while (next < normalizedOptions.length && normalizedOptions[next].disabled) next += 1;
        return next < normalizedOptions.length ? next : prev;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => {
        let next = prev - 1;
        while (next >= 0 && normalizedOptions[next].disabled) next -= 1;
        return next >= 0 ? next : prev;
      });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const target = normalizedOptions[activeIndex];
      if (target) handleSelect(target);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  const sizeClasses =
    size === 'sm'
      ? 'px-2.5 py-1.5 text-xs rounded-lg min-h-[34px]'
      : size === 'lg'
        ? 'px-4 py-3 text-sm rounded-xl min-h-[46px]'
        : 'px-3 py-2 text-sm rounded-xl min-h-[40px]';

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {name && <input type="hidden" name={name} value={value ?? ''} />}
      <button
        id={selectId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => {
          if (disabled) return;
          if (open) setOpen(false);
          else openMenu();
        }}
        onKeyDown={handleKeyDown}
        className={`w-full flex items-center justify-between gap-2 bg-theme-surface border border-theme-border text-theme-text hover:border-theme-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-theme-accent/40 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClasses} ${triggerClassName}`}
      >
        <span className={`truncate text-left ${selectedOption ? 'text-theme-text font-medium' : 'text-theme-subtle'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          size={size === 'sm' ? 14 : 15}
          className={`shrink-0 text-theme-subtle transition-transform duration-150 ${open ? 'rotate-180 text-theme-accent' : ''}`}
        />
      </button>

      {open && (
        <ul
          ref={listRef}
          role="listbox"
          aria-labelledby={selectId}
          tabIndex={-1}
          className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} mt-1.5 w-full min-w-[180px] max-h-64 overflow-y-auto bg-theme-elevated text-theme-text border border-theme-border rounded-xl shadow-2xl p-1 z-[90] animate-fade-in`}
        >
          {normalizedOptions.length === 0 ? (
            <li className="px-3 py-2 text-xs text-theme-subtle">No options available</li>
          ) : (
            normalizedOptions.map((opt, idx) => {
              const isSelected = opt.value === String(value ?? '');
              const isActive = idx === activeIndex;
              return (
                <li
                  key={opt.value || idx}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleSelect(opt)}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm transition-colors ${
                    opt.disabled
                      ? 'opacity-40 cursor-not-allowed'
                      : 'cursor-pointer'
                  } ${
                    isSelected
                      ? 'bg-theme-accent/15 text-theme-accent font-semibold'
                      : isActive
                        ? 'bg-theme-surface text-theme-text'
                        : 'text-theme-text hover:bg-theme-surface'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate">{opt.label}</div>
                    {opt.hint && <div className="text-[11px] text-theme-subtle truncate">{opt.hint}</div>}
                  </div>
                  {isSelected && <Check size={14} className="shrink-0 text-theme-accent" />}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
