import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, KeyRound, Palette, Save, ShieldCheck, User } from 'lucide-react';
import api from '../../utils/api';
import { SUPPORTED_CURRENCIES } from '../../utils/formatters';
import { validatePassword } from '../../utils/validation';
import { THEMES } from '../../utils/themes';
import { useAuthStore } from '../../store/authStore';
import { useUiStore } from '../../store/uiStore';
import { useToast } from '../../components/ui/ToastProvider';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ErrorState,
  Input,
  Select,
  Skeleton,
} from '../../components/primitives';
import { SUPPORTED_LANGUAGES } from '../../store/uiStore';

export default function ProfilePage() {
  const { setAuthenticatedUser } = useAuthStore();
  const { activeTheme, setTheme, displayCurrency, setDisplayCurrency, setLanguage } = useUiStore();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [homeOrigin, setHomeOrigin] = useState('');
  const [preferredCurrency, setPreferredCurrency] = useState(displayCurrency || 'USD');
  const [preferredLang, setPreferredLang] = useState('en');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['user-me'],
    queryFn: async () => (await api.get('/users/me')).data,
  });

  const me = data?.user;

  useEffect(() => {
    if (!me) return;
    // Sync server profile snapshot into controlled form inputs.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFirstName(me.firstName || '');
    setLastName(me.lastName || '');
    setHomeOrigin(me.homeOrigin || '');
    setPreferredCurrency(me.preferredCurrency || displayCurrency || 'USD');
    setPreferredLang(me.preferredLang || 'en');
  }, [me, displayCurrency]);

  const updateProfileMutation = useMutation({
    mutationFn: async () =>
      (
        await api.patch('/users/me', {
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          homeOrigin: homeOrigin.trim() || null,
          preferredCurrency,
          preferredLang,
        })
      ).data,
    onSuccess: (res) => {
      if (res?.user) {
        setAuthenticatedUser(res.user);
        setDisplayCurrency(res.user.preferredCurrency || preferredCurrency);
        setLanguage(res.user.preferredLang || preferredLang);
      }
      queryClient.invalidateQueries({ queryKey: ['user-me'] });
      showToast('success', 'Profile Saved', 'Account settings updated.');
    },
    onError: (err) => {
      showToast('error', 'Profile Update Failed', err.message);
    },
  });

  const passwordMutation = useMutation({
    mutationFn: async () => {
      const payload = { newPassword };
      if (me?.hasPassword) payload.currentPassword = currentPassword;
      return (await api.post('/users/me/password', payload)).data;
    },
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      queryClient.invalidateQueries({ queryKey: ['user-me'] });
      showToast('success', 'Password Updated', 'Your Argon2id credentials are now updated.');
    },
    onError: (err) => {
      showToast('error', 'Password Update Failed', err.message);
    },
  });

  if (isLoading) {
    return (
      <div className="space-y-6 max-w-3xl">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (isError) {
    return <ErrorState title="Could Not Load Profile" message={error?.message} onRetry={refetch} />;
  }

  const handlePasswordSubmit = (e) => {
    e.preventDefault();
    const check = validatePassword(newPassword);
    if (!check.isValid) {
      showToast('warning', 'Weak Password', check.error);
      return;
    }
    passwordMutation.mutate();
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <span className="text-[11px] font-bold uppercase tracking-widest text-theme-accent">
          Account & Security
        </span>
        <h1 className="text-3xl font-display font-extrabold text-theme-text mt-1">
          Account Settings & Appearance
        </h1>
        <p className="text-sm text-theme-subtle mt-1">
          Manage traveler profile defaults, Google OAuth status, password credentials, and color theme.
        </p>
      </div>

      {/* Profile Identity Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <User size={16} className="text-theme-accent" />
              Traveler Profile
            </CardTitle>
            <div className="flex items-center gap-2">
              <Badge variant={me?.role === 'admin' ? 'warning' : 'accent'} className="uppercase">
                {me?.role}
              </Badge>
              {me?.oauthProviders?.includes('google') && (
                <Badge variant="success">Google OAuth Linked</Badge>
              )}
            </div>
          </div>
          <CardDescription>{me?.email}</CardDescription>
        </CardHeader>

        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateProfileMutation.mutate();
            }}
            className="space-y-4"
          >
            <div className="grid sm:grid-cols-2 gap-4">
              <Input
                label="First Name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                required
              />
              <Input
                label="Last Name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                required
              />
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <Input
                label="Default Departure Hub"
                placeholder="e.g., Delhi, London"
                value={homeOrigin}
                onChange={(e) => setHomeOrigin(e.target.value)}
              />
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-theme-text block">Display Currency</span>
                <Select
                  ariaLabel="Display Currency"
                  value={preferredCurrency}
                  options={SUPPORTED_CURRENCIES.map((code) => ({ value: code, label: code }))}
                  onChange={setPreferredCurrency}
                />
              </div>
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-theme-text block">Language</span>
                <Select
                  ariaLabel="Language"
                  value={preferredLang}
                  options={SUPPORTED_LANGUAGES.map((l) => ({ value: l.code, label: l.label }))}
                  onChange={setPreferredLang}
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button type="submit" icon={Save} loading={updateProfileMutation.isPending}>
                Save Profile
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Password & Authentication Security */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <KeyRound size={16} className="text-theme-accent" />
              {me?.hasPassword ? 'Change Local Password' : 'Set Local Password'}
            </CardTitle>
            <Badge variant="neutral" className="gap-1">
              <ShieldCheck size={11} /> Argon2id Protected
            </Badge>
          </div>
          <CardDescription>
            {me?.hasPassword
              ? 'Enter your current password to set a new strong password.'
              : 'Your account uses Google Sign-In. You can optionally set a local password below.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            {me?.hasPassword && (
              <Input
                label="Current Password"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            )}
            <Input
              label="New Password (8+ chars)"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
            />
            <div className="flex justify-end">
              <Button type="submit" variant="secondary" loading={passwordMutation.isPending}>
                {me?.hasPassword ? 'Update Password' : 'Enable Password Login'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Theme Appearance Selector */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Palette size={16} className="text-theme-accent" />
            Interface Theme
          </CardTitle>
          <CardDescription>
            Switch between daylight topographic palettes and night-expedition themes.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid sm:grid-cols-5 gap-3">
            {THEMES.map((theme) => {
              const selected = activeTheme === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => setTheme(theme.id)}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    selected
                      ? 'border-theme-accent ring-2 ring-theme-accent/30 bg-theme-bg'
                      : 'border-theme-border bg-theme-bg/50 hover:border-theme-accent/50'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-2">
                    <span
                      className="w-4 h-4 rounded-full border border-black/15"
                      style={{ backgroundColor: theme.preview.bg }}
                    />
                    <span
                      className="w-4 h-4 rounded-full border border-black/15"
                      style={{ backgroundColor: theme.preview.accent }}
                    />
                    {selected && <Check size={13} className="ml-auto text-theme-accent" />}
                  </div>
                  <p className="text-xs font-bold text-theme-text">{theme.name}</p>
                  <p className="text-[10px] uppercase tracking-wider text-theme-subtle">
                    {theme.mode}
                  </p>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
