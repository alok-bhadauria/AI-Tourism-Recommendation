import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Search, Shield, Users } from 'lucide-react';
import api from '../../utils/api';
import { useAuthStore } from '../../store/authStore';
import { useToast } from '../../components/ui/ToastProvider';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  Skeleton,
  Switch,
} from '../../components/primitives';
import { AdminPageHeader, AdminPanel } from '../../components/admin/AdminPrimitives';

function UserAvatar({ firstName, lastName, email }) {
  const letters = `${(firstName || email || '?').charAt(0)}${(lastName || '').charAt(0)}`.toUpperCase();
  return (
    <span className="h-8 w-8 rounded-full bg-theme-accent/15 border border-theme-accent/30 text-theme-accent font-display font-bold text-xs flex items-center justify-center shrink-0">
      {letters}
    </span>
  );
}

export default function AdminUsersPage() {
  const { user: currentUser } = useAuthStore();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const limit = 25;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['admin-users', page, debouncedQuery, roleFilter, statusFilter],
    queryFn: async () => {
      const params = { page, limit };
      if (debouncedQuery) params.q = debouncedQuery;
      if (roleFilter !== 'all') params.role = roleFilter;
      if (statusFilter === 'active') params.is_active = true;
      if (statusFilter === 'inactive') params.is_active = false;
      return (await api.get('/admin/users', { params })).data;
    },
  });

  const patchUserMutation = useMutation({
    mutationFn: async ({ userId, payload }) => (await api.patch(`/admin/users/${userId}`, payload)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] });
      queryClient.invalidateQueries({ queryKey: ['admin-overview'] });
      showToast('success', 'User Updated', 'Account role or status saved.');
    },
    onError: (err) => {
      showToast('error', 'Update Denied', err.message);
    },
  });

  const clearFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setRoleFilter('all');
    setStatusFilter('all');
    setPage(1);
  };

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-14 w-72" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (isError) {
    return <ErrorState title="Could Not Load Users" message={error?.message} onRetry={refetch} />;
  }

  const users = data?.items || [];
  const total = Number(data?.total ?? users.length);
  const hasFilters = Boolean(debouncedQuery || roleFilter !== 'all' || statusFilter !== 'all');

  return (
    <div className="space-y-7">
      <AdminPageHeader
        eyebrow="Governance // Access Control"
        title={`User Account Governance (${total.toLocaleString()})`}
        description="Search registered travelers and administrators, manage RBAC privileges, and enforce account activation state."
        actions={
          <Button type="button" variant="secondary" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw size={14} className={`mr-2 ${isFetching ? 'animate-spin text-theme-accent' : ''}`} aria-hidden="true" />
            <span>Refresh List</span>
          </Button>
        }
      />

      <AdminPanel className="space-y-4">
        {/* Search & Filter Controls */}
        <div className="grid sm:grid-cols-12 gap-3 items-end">
          <div className="sm:col-span-6 relative">
            <label htmlFor="admin-user-search" className="text-xs font-semibold text-theme-subtle block mb-1.5">
              Search Accounts
            </label>
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-theme-subtle pointer-events-none"
                aria-hidden="true"
              />
              <Input
                id="admin-user-search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Filter by email or traveler name..."
                className="pl-10 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="sm:col-span-3 space-y-1.5">
            <span className="text-xs font-semibold text-theme-subtle block">Role</span>
            <Select
              ariaLabel="Filter users by role"
              value={roleFilter}
              onChange={(val) => {
                setRoleFilter(val);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'All Roles' },
                { value: 'traveler', label: 'Traveler' },
                { value: 'admin', label: 'Administrator' },
              ]}
            />
          </div>

          <div className="sm:col-span-3 space-y-1.5">
            <span className="text-xs font-semibold text-theme-subtle block">Account Status</span>
            <Select
              ariaLabel="Filter users by status"
              value={statusFilter}
              onChange={(val) => {
                setStatusFilter(val);
                setPage(1);
              }}
              options={[
                { value: 'all', label: 'All Statuses' },
                { value: 'active', label: 'Active Only' },
                { value: 'inactive', label: 'Inactive Only' },
              ]}
            />
          </div>
        </div>

        {hasFilters && (
          <div className="flex items-center justify-between text-xs text-theme-subtle pt-1">
            <span>
              Showing <strong className="text-theme-text">{users.length}</strong> of{' '}
              <strong className="text-theme-text">{total}</strong> matching accounts
            </span>
            <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          </div>
        )}

        {users.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No matching accounts"
            description="No user accounts match the active search or role filters."
            actionLabel={hasFilters ? 'Reset Filters' : undefined}
            onAction={hasFilters ? clearFilters : undefined}
          />
        ) : (
          <div className="border border-theme-border rounded-xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-theme-border bg-theme-surface/80 text-theme-subtle font-mono uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4">Account</th>
                  <th className="py-3 px-4">Auth Method</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Activation</th>
                  <th className="py-3 px-4">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-theme-border/70 text-theme-text">
                {users.map((acct) => {
                  const isSelf = acct.id === currentUser?.id;
                  const fullName = `${acct.firstName || ''} ${acct.lastName || ''}`.trim() || 'Traveler Account';
                  return (
                    <tr key={acct.id} className="hover:bg-theme-surface/55 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3 min-w-[200px]">
                          <UserAvatar
                            firstName={acct.firstName}
                            lastName={acct.lastName}
                            email={acct.email}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-sm text-theme-text truncate">{fullName}</span>
                              {isSelf && (
                                <Badge variant="accent" className="text-[10px] py-0 px-1.5">
                                  You
                                </Badge>
                              )}
                            </div>
                            <span className="text-xs font-mono text-theme-subtle truncate block">
                              {acct.email}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex flex-wrap gap-1">
                          {acct.oauthProviders?.length ? (
                            acct.oauthProviders.map((prov) => (
                              <Badge key={prov} variant="primary" className="capitalize">
                                {prov}
                              </Badge>
                            ))
                          ) : (
                            <Badge variant="secondary">Password</Badge>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 min-w-[148px]">
                        <Select
                          size="sm"
                          ariaLabel={`Role for ${acct.email}`}
                          disabled={isSelf || patchUserMutation.isPending}
                          value={acct.role}
                          options={[
                            { value: 'traveler', label: 'Traveler' },
                            { value: 'admin', label: 'Admin' },
                          ]}
                          onChange={(val) =>
                            patchUserMutation.mutate({ userId: acct.id, payload: { role: val } })
                          }
                        />
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <Switch
                            checked={Boolean(acct.isActive)}
                            disabled={isSelf || patchUserMutation.isPending}
                            onChange={(nextVal) =>
                              patchUserMutation.mutate({ userId: acct.id, payload: { isActive: nextVal } })
                            }
                          />
                          <Badge variant={acct.isActive ? 'verified' : 'danger'}>
                            {acct.isActive ? 'Active' : 'Suspended'}
                          </Badge>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono text-theme-subtle whitespace-nowrap">
                        {acct.createdAt ? new Date(acct.createdAt).toLocaleDateString() : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > limit && (
          <div className="flex items-center justify-between pt-2 text-xs font-mono text-theme-subtle">
            <span>
              Page {page} of {Math.ceil(total / limit)}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={page * limit >= total}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </AdminPanel>

      <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl bg-theme-surface/65 border border-theme-border text-xs text-theme-subtle">
        <Shield size={15} className="text-theme-accent shrink-0" aria-hidden="true" />
        <span>
          Self-role demotion and self-deactivation are enforced and blocked at the API authorization boundary.
        </span>
      </div>
    </div>
  );
}
