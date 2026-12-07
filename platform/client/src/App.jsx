import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter as Router, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthModal } from './components/auth/AuthModal';
import { AdminLayout } from './components/layout/AdminLayout';
import { PublicLayout } from './components/layout/PublicLayout';
import { TravelerLayout } from './components/layout/TravelerLayout';
import { Spinner } from './components/primitives';
import { CommandPalette } from './components/ui/CommandPalette';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { NotificationDrawer } from './components/ui/NotificationDrawer';
import { OfflineBanner } from './components/ui/OfflineBanner';
import { ToastProvider } from './components/ui/ToastProvider';
import { ProtectedRoute, RoleGate } from './router/RouteGuards';
import { useAuthStore } from './store/authStore';
import { useUiStore } from './store/uiStore';

// Public & Guest Pages
const LandingPage = lazy(() => import('./pages/public/LandingPage'));
const ExplorePage = lazy(() => import('./pages/public/ExplorePage'));
const DestinationDetailPage = lazy(() => import('./pages/public/DestinationDetailPage'));
const SharedTripPage = lazy(() => import('./pages/public/SharedTripPage'));

// Traveler Workspace Pages
const TripsDashboardPage = lazy(() => import('./pages/traveler/TripsDashboardPage'));
const TripWorkspacePage = lazy(() => import('./pages/traveler/TripWorkspacePage'));
const PreferencesPage = lazy(() => import('./pages/traveler/PreferencesPage'));
const ProfilePage = lazy(() => import('./pages/traveler/ProfilePage'));

// Admin Operations Pages
const AdminOverviewPage = lazy(() => import('./pages/admin/AdminOverviewPage'));
const AdminServicesPage = lazy(() => import('./pages/admin/AdminServicesPage'));
const AdminTelemetryPage = lazy(() => import('./pages/admin/AdminTelemetryPage'));
const AdminUsersPage = lazy(() => import('./pages/admin/AdminUsersPage'));
const AdminCatalogPage = lazy(() => import('./pages/admin/AdminCatalogPage'));

// Utility & System Pages
const AuthCallbackPage = lazy(() => import('./pages/AuthCallbackPage'));
const ForbiddenPage = lazy(() => import('./pages/ForbiddenPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function LoadingFallback() {
  return (
    <div className="flex-1 flex items-center justify-center min-h-[50vh]">
      <Spinner size="lg" />
    </div>
  );
}

export default function App() {
  const checkSession = useAuthStore((s) => s.checkSession);
  const fetchFxRates = useUiStore((s) => s.fetchFxRates);

  useEffect(() => {
    checkSession();
    fetchFxRates();
  }, [checkSession, fetchFxRates]);

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Router>
          <OfflineBanner />
          <AuthModal />
          <NotificationDrawer />
          <CommandPalette />

          <ErrorBoundary>
            <Suspense fallback={<LoadingFallback />}>
              <Routes>
                {/* Public & Progressive Guest Experience */}
                <Route element={<PublicLayout />}>
                  <Route path="/" element={<LandingPage />} />
                  <Route path="/explore" element={<ExplorePage />} />
                  <Route path="/destinations/:slugOrId" element={<DestinationDetailPage />} />
                  <Route path="/trips/shared/:shareToken" element={<SharedTripPage />} />
                  <Route path="/auth/callback" element={<AuthCallbackPage />} />
                  <Route path="/forbidden" element={<ForbiddenPage />} />
                </Route>

                {/* Authenticated Traveler Workspace */}
                <Route element={<ProtectedRoute />}>
                  <Route element={<TravelerLayout />}>
                    <Route path="/trips" element={<TripsDashboardPage />} />
                    <Route path="/trips/:tripId" element={<TripWorkspacePage />} />
                    <Route path="/preferences" element={<PreferencesPage />} />
                    <Route path="/profile" element={<ProfilePage />} />
                  </Route>
                </Route>

                {/* Role-Protected Operations Admin Console */}
                <Route element={<RoleGate requiredRole="admin" />}>
                  <Route element={<AdminLayout />}>
                    <Route path="/admin" element={<AdminOverviewPage />} />
                    <Route path="/admin/services" element={<AdminServicesPage />} />
                    <Route path="/admin/telemetry" element={<AdminTelemetryPage />} />
                    <Route path="/admin/users" element={<AdminUsersPage />} />
                    <Route path="/admin/catalog" element={<AdminCatalogPage />} />
                  </Route>
                </Route>

                <Route element={<PublicLayout />}>
                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </Router>
      </ToastProvider>
    </QueryClientProvider>
  );
}
