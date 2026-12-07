import React, { createContext, useContext } from 'react';

const TabsContext = createContext(null);

export function Tabs({ value, onValueChange, children, className = '', ...props }) {
  return (
    <TabsContext.Provider value={{ value, onValueChange }}>
      <div className={`w-full ${className}`} {...props}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

export function TabsList({ children, className = '', ariaLabel = 'Options', ...props }) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap items-center gap-1 bg-theme-surface border border-theme-border p-1.5 rounded-lg ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function TabsTrigger({ value, children, className = '', disabled = false, ...props }) {
  const context = useContext(TabsContext);
  if (!context) throw new Error('TabsTrigger must be used inside Tabs');
  const isActive = context.value === value;

  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive}
      disabled={disabled}
      onClick={() => !disabled && context.onValueChange(value)}
      className={`px-4 py-2 text-[13px] font-display font-semibold rounded-md transition-all duration-200 select-none cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
        isActive
          ? 'bg-theme-bg text-theme-text shadow-xs border-b-2 border-theme-accent'
          : 'text-theme-subtle hover:text-theme-text hover:bg-theme-bg/40'
      } ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function TabsContent({ value, children, className = '', ...props }) {
  const context = useContext(TabsContext);
  if (!context) throw new Error('TabsContent must be used inside Tabs');
  if (context.value !== value) return null;

  return (
    <div role="tabpanel" tabIndex={0} className={`mt-4 outline-none rounded-xl ${className}`} {...props}>
      {children}
    </div>
  );
}
