import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { localizePlaceLabel } from '../i18n/placeNames';
import { en } from '../i18n/translations/en';
import { hi } from '../i18n/translations/hi';
import { normalizeApiError } from '../utils/errorMessages';
import { useAiOperation } from '../utils/useAiOperation';
import { ToastProvider, useToast } from '../components/ui/ToastProvider';
import { EmptyState } from '../components/primitives/EmptyState';
import {
  DoughnutChart,
  HorizontalBarChart,
  TimeSeriesAreaChart,
  VerticalBarChart,
} from '../components/admin/AdminCharts';
import { AdminLayout } from '../components/layout/AdminLayout';
import { useAuthStore } from '../store/authStore';
import { RoleGate } from '../router/RouteGuards';
import { THEMES } from '../utils/themes';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useAuthStore.setState({
    user: null,
    isAuthenticated: false,
    isCheckingSession: false,
    authModalOpen: false,
    pendingAiPlan: null,
  });
});

function lookupNested(dict, dottedKey) {
  return dottedKey.split('.').reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), dict);
}

describe('i18n translation completeness & Stop Generation labels', () => {
  it('provides English and Hindi translations for stopGeneration and all aiGuard keys without leaking key names', () => {
    expect(en.aiGuard.stopGeneration).toBe('Stop generation');
    expect(hi.aiGuard.stopGeneration).toBe('जेनरेशन रोकें');

    for (const key of Object.keys(en.aiGuard)) {
      expect(hi.aiGuard[key]).toBeTruthy();
      expect(String(hi.aiGuard[key])).not.toContain('aiGuard');
    }
  });

  it('keeps static t() keys used across src resolved in both EN and HI dictionaries', () => {
    const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('__tests__')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(js|jsx)$/.test(entry.name)) files.push(full);
      }
    };
    walk(srcRoot);

    const staticKeyRe = /\bt\(\s*['"]([a-zA-Z0-9_.]+)['"]/g;
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      let match;
      while ((match = staticKeyRe.exec(content)) !== null) {
        const key = match[1];
        expect(lookupNested(en, key), `Missing EN key: ${key} in ${file}`).toBeTruthy();
        expect(lookupNested(hi, key), `Missing HI key: ${key} in ${file}`).toBeTruthy();
      }
    }
  });
});

describe('RoleGate admin route protection', () => {
  it('does not redirect guest away from /admin to /explore; shows admin sign-in prompt and opens login modal', () => {
    useAuthStore.setState({ user: null, isAuthenticated: false, isCheckingSession: false });
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/explore" element={<div>EXPLORE_PAGE</div>} />
          <Route path="/forbidden" element={<div>FORBIDDEN_PAGE</div>} />
          <Route element={<RoleGate requiredRole="admin" />}>
            <Route path="/admin" element={<div>ADMIN_CONSOLE</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('Administrator Sign-In Required')).toBeTruthy();
    expect(screen.queryByText('EXPLORE_PAGE')).toBeNull();
    expect(useAuthStore.getState().authModalOpen).toBe(true);
    expect(useAuthStore.getState().postAuthRedirect).toBe('/admin');
  });

  it('denies non-admin authenticated traveler to /forbidden and admits authenticated admin to /admin', () => {
    useAuthStore.setState({
      user: { id: 'u1', email: 'trav@example.com', role: 'traveler' },
      isAuthenticated: true,
      isCheckingSession: false,
    });
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/forbidden" element={<div>FORBIDDEN_PAGE</div>} />
          <Route element={<RoleGate requiredRole="admin" />}>
            <Route path="/admin" element={<div>ADMIN_CONSOLE</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('FORBIDDEN_PAGE')).toBeTruthy();

    cleanup();
    useAuthStore.setState({
      user: { id: 'a1', email: 'admin@intelliwander.app', role: 'admin' },
      isAuthenticated: true,
      isCheckingSession: false,
    });
    render(
      <MemoryRouter initialEntries={['/admin']}>
        <Routes>
          <Route path="/forbidden" element={<div>FORBIDDEN_PAGE</div>} />
          <Route element={<RoleGate requiredRole="admin" />}>
            <Route path="/admin" element={<div>ADMIN_CONSOLE</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('ADMIN_CONSOLE')).toBeTruthy();
  });
});

describe('Theme & localization utilities', () => {
  it('preserves all 5 visual themes', () => {
    expect(THEMES.length).toBe(5);
  });

  it('normalizes leaked Devanagari place labels into English when UI language is en', () => {
    expect(localizePlaceLabel('नेपाल', 'en')).toBe('Nepal');
    expect(localizePlaceLabel('Kathmandu, नेपाल', 'en')).toBe('Kathmandu, Nepal');
    expect(localizePlaceLabel('Global', 'en')).toBe('Global');
  });

  it('localizes country labels into Hindi cleanly when UI language is hi', () => {
    expect(localizePlaceLabel('Nepal', 'hi')).toBe('नेपाल');
    expect(localizePlaceLabel('India — Nepal', 'hi')).toBe('भारत — नेपाल');
  });
});

describe('normalizeApiError', () => {
  it('detects cancelled AbortController / Axios CanceledError and HTTP 499 before offline fallback', () => {
    const axiosCancel = normalizeApiError({ code: 'ERR_CANCELED', name: 'CanceledError', message: 'canceled' });
    expect(axiosCancel.isCancelled).toBe(true);
    expect(axiosCancel.code).toBe('AI_REQUEST_CANCELLED');
    expect(axiosCancel.isNetworkError).toBe(false);

    const server499 = normalizeApiError({
      response: { status: 499, data: { error: { code: 'AI_REQUEST_CANCELLED', message: 'Cancelled' } } },
    });
    expect(server499.isCancelled).toBe(true);
    expect(server499.status).toBe(499);
  });
});

describe('authStore pendingAiPlan preservation', () => {
  it('preserves pendingAiPlan across set/clear and clears on logout', async () => {
    useAuthStore.getState().setPendingAiPlan({ queryText: '10 day Nepal trek', sourcePath: '/' });
    expect(useAuthStore.getState().pendingAiPlan?.queryText).toBe('10 day Nepal trek');

    await useAuthStore.getState().logout();
    expect(useAuthStore.getState().pendingAiPlan).toBeNull();
  });
});

describe('EmptyState CTA props', () => {
  it('renders CTA when actionLabel or actionText is supplied', () => {
    const onAction = vi.fn();
    render(
      <EmptyState
        title="No trips yet"
        description="Start by exploring destinations."
        actionLabel="Explore Destinations"
        onAction={onAction}
      />
    );
    const btn = screen.getByRole('button', { name: 'Explore Destinations' });
    fireEvent.click(btn);
    expect(onAction).toHaveBeenCalledTimes(1);
  });
});

describe('useAiOperation safeguard hook', () => {
  it('blocks concurrent duplicate execution, supports abort stop(), and suppresses cooldown clicks', async () => {
    let hookApi;
    function Harness() {
      hookApi = useAiOperation({ cooldownMs: 1500 });
      return <div>{hookApi.isRunning ? 'running' : 'idle'}</div>;
    }

    render(
      <ToastProvider>
        <Harness />
      </ToastProvider>
    );

    let resolveFirst;
    let firstSignal;
    const onSuccess = vi.fn();
    const executor = vi.fn(
      (signal) =>
        new Promise((resolve) => {
          firstSignal = signal;
          resolveFirst = resolve;
        })
    );

    let firstPromise;
    await act(async () => {
      firstPromise = hookApi.run(executor, { label: 'First run', onSuccess });
    });
    expect(screen.getByText('running')).toBeTruthy();

    const dupResult = await act(async () => hookApi.run(executor, { label: 'Dup run' }));
    expect(dupResult.status).toBe('ignored_in_flight');
    expect(executor).toHaveBeenCalledTimes(1);

    await act(async () => {
      hookApi.stop();
    });
    expect(firstSignal.aborted).toBe(true);
    expect(screen.getByText('idle')).toBeTruthy();

    await act(async () => {
      resolveFirst({ ok: true });
      await firstPromise;
    });
    expect(onSuccess).not.toHaveBeenCalled();

    const coolResult = await act(async () => hookApi.run(executor, { label: 'Cooldown run' }));
    expect(coolResult.status).toBe('ignored_cooldown');
  });
});

describe('ToastProvider animation, stack limit, and dedup', () => {
  it('enforces max 4 visible toasts, deduplicates within 2s, and handles animated dismissal', async () => {
    vi.useFakeTimers();
    let toastFn;
    function Trigger() {
      const { showToast } = useToast();
      toastFn = showToast;
      return null;
    }

    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>
    );

    act(() => {
      toastFn('info', 'Saved', 'Same toast', 0);
      toastFn('info', 'Saved', 'Same toast', 0);
      toastFn('success', 'T2', 'Message 2', 0);
      toastFn('warning', 'T3', 'Message 3', 0);
      toastFn('error', 'T4', 'Message 4', 0);
      toastFn('info', 'T5', 'Message 5', 0);
    });

    const dismissButtons = screen.getAllByRole('button', { name: 'Dismiss notification' });
    expect(dismissButtons.length).toBe(4);
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.getByText('Message 5')).toBeTruthy();

    act(() => {
      fireEvent.click(dismissButtons[0]);
    });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getAllByRole('button', { name: 'Dismiss notification' }).length).toBe(3);
  });
});

describe('Admin Panel Visual Redesign & Analytics Primitives', () => {
  it('renders interactive charts for real analytics data and shows clean empty states when zero', () => {
    render(
      <div className="space-y-4">
        <TimeSeriesAreaChart
          data={[
            { date: '2026-12-01', trips: 3, recommendations: 5 },
            { date: '2026-12-02', trips: 4, recommendations: 7 },
          ]}
          series={[
            { key: 'trips', label: 'Trips Planned' },
            { key: 'recommendations', label: 'AI Recommendations' },
          ]}
        />
        <DoughnutChart
          segments={[
            { label: 'Email & Password', value: 8 },
            { label: 'Google OAuth', value: 2 },
          ]}
          centerLabel="Accounts"
        />
        <HorizontalBarChart
          items={[{ label: 'Ziro Valley', meta: 'India · Region', value: 6 }]}
        />
        <VerticalBarChart
          items={[
            { label: '2xx', value: 42 },
            { label: '4xx', value: 3 },
          ]}
        />
        <HorizontalBarChart items={[]} emptyMessage="No destination data recorded yet." />
      </div>
    );

    expect(screen.getByRole('img', { name: 'Time series telemetry chart' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Accounts' })).toBeTruthy();
    expect(screen.getByText('Ziro Valley')).toBeTruthy();
    expect(screen.getByText('42')).toBeTruthy();
    expect(screen.getByText('No destination data recorded yet.')).toBeTruthy();
  });

  it('uses IntelliWander semantic theme tokens without hardcoded dark shell overrides in AdminLayout & pages', () => {
    const adminDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../pages/admin');
    const layoutPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../components/layout/AdminLayout.jsx'
    );
    const filesToCheck = [
      layoutPath,
      ...fs.readdirSync(adminDir).map((name) => path.join(adminDir, name)),
    ];

    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, 'utf-8');
      expect(content).not.toContain('bg-[#080d17]');
      expect(content).not.toContain('bg-[#0d1424]');
      expect(content).not.toContain('bg-[#0b111e]');
      expect(content).not.toContain('!bg-slate-900');
    }

    useAuthStore.setState({
      user: {
        id: 'admin-1',
        email: 'admin@intelliwander.app',
        firstName: 'Ops',
        lastName: 'Lead',
        role: 'admin',
        mustChangePassword: false,
      },
      isAuthenticated: true,
      isCheckingSession: false,
    });

    render(
      <ToastProvider>
        <MemoryRouter initialEntries={['/admin']}>
          <Routes>
            <Route path="/admin/*" element={<AdminLayout />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    );

    expect(screen.getByText('Admin Console')).toBeTruthy();
    expect(screen.getByText('Operations Overview')).toBeTruthy();
    expect(screen.getByText('User Governance')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Open Settings/i })).toBeTruthy();
  });
});
