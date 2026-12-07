import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Check, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import api from '../../utils/api';
import { useTranslation } from '../../i18n';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { Button, EmptyState, ErrorState, Skeleton } from '../primitives';

export function NotificationDrawer() {
  const { isAuthenticated } = useAuthStore();
  const { notificationsOpen, setNotificationsOpen } = useUiStore();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['notifications'],
    queryFn: async () => (await api.get('/notifications')).data,
    enabled: isAuthenticated && notificationsOpen,
  });

  const dismissMutation = useMutation({
    mutationFn: async (notificationId) => api.post(`/notifications/${encodeURIComponent(notificationId)}/dismiss`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });

  if (!notificationsOpen) return null;

  const items = data?.items || [];

  return (
    <div
      className="fixed inset-0 bg-black/40 z-50 flex justify-end animate-fade-in"
      onClick={() => setNotificationsOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Notifications and Reminders"
    >
      <div
        className="w-full max-w-md h-full bg-theme-surface border-l border-theme-border p-5 flex flex-col gap-4 overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-theme-border">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-theme-accent" />
            <h2 className="font-display font-bold text-sm text-theme-text">
              {t('nav.notifications')}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setNotificationsOpen(false)}
            className="text-theme-subtle hover:text-theme-text p-1 rounded-lg cursor-pointer"
            aria-label="Close notifications drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!isAuthenticated ? (
          <EmptyState
            icon={Bell}
            title="Sign in for trip reminders"
            description="Permit checklist reminders, weather advisories, and budget alerts appear here once you save trips."
          />
        ) : isLoading ? (
          <div className="space-y-3">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : isError ? (
          <ErrorState
            message={error?.message}
            recoveryHint={error?.recoveryHint}
            onRetry={() => refetch()}
          />
        ) : items.length === 0 ? (
          <EmptyState
            icon={Check}
            title={t('nav.noNotifications')}
            description="No pending trip reminders or permit advisories right now."
          />
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <div
                key={item.id}
                className="p-4 rounded-xl bg-theme-bg border border-theme-border space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs font-bold text-theme-text">{item.title}</h4>
                  <button
                    type="button"
                    onClick={() => dismissMutation.mutate(item.id)}
                    className="text-[11px] text-theme-subtle hover:text-theme-accent cursor-pointer shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
                <p className="text-xs text-theme-subtle leading-relaxed">{item.message}</p>
                {item.actionPath && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setNotificationsOpen(false);
                      navigate(item.actionPath);
                    }}
                  >
                    Open Trip
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
