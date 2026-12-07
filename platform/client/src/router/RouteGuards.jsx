import React, { useEffect } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { Spinner } from '../components/primitives/Spinner';

export function ProtectedRoute() {
  const { isAuthenticated, isCheckingSession, openAuthModal } = useAuthStore();
  const location = useLocation();

  useEffect(() => {
    if (!isCheckingSession && !isAuthenticated) {
      openAuthModal({
        mode: 'login',
        reason: 'Sign in to manage preferences, saved trips, and personalized trip plans.',
        redirectTo: location.pathname + location.search,
      });
    }
  }, [isCheckingSession, isAuthenticated, openAuthModal, location.pathname, location.search]);

  if (isCheckingSession) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-[50vh]">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/explore" replace state={{ from: location }} />;
  }

  return <Outlet />;
}

export function RoleGate({ requiredRole }) {
  const { user, isAuthenticated, isCheckingSession, openAuthModal } = useAuthStore();
  const location = useLocation();

  useEffect(() => {
    if (!isCheckingSession && !isAuthenticated) {
      openAuthModal({
        mode: 'login',
        reason: 'Administrator credentials are required to access Operations Admin.',
        redirectTo: location.pathname + location.search,
      });
    }
  }, [isCheckingSession, isAuthenticated, openAuthModal, location.pathname, location.search]);

  if (isCheckingSession) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-[50vh]">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#080d17] text-slate-100 px-4">
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-[#0d1424] p-7 space-y-4 text-center shadow-xl">
          <p className="text-[11px] font-mono uppercase tracking-widest text-sky-400">
            OPS // RESTRICTED ACCESS
          </p>
          <h1 className="font-display font-bold text-xl text-slate-100">
            Administrator Sign-In Required
          </h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            Sign in with a provisioned administrator account to access operations telemetry, service health probes, user governance, and destination catalog controls.
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2 justify-center">
            <button
              type="button"
              onClick={() =>
                openAuthModal({
                  mode: 'login',
                  reason: 'Administrator credentials are required to access Operations Admin.',
                  redirectTo: location.pathname + location.search,
                })
              }
              className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
            >
              Sign In as Administrator
            </button>
            <a
              href="/explore"
              className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-semibold"
            >
              Return to Explore
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (user?.role !== requiredRole) {
    return <Navigate to="/forbidden" replace />;
  }

  return <Outlet />;
}
