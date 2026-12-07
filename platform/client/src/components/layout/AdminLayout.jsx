import React, { useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  ServerCog,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { NavLink, Outlet, useNavigate, Link } from 'react-router-dom';
import { APP_NAME } from '../../config/env';
import api from '../../utils/api';
import { useAuthStore } from '../../store/authStore';
import { Badge } from '../primitives/Badge';
import { Button } from '../primitives/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../primitives/Card';
import { Input } from '../primitives/Input';
import { useToast } from '../ui/ToastProvider';
import { BrandMark } from '../ui/BrandMark';
import { PersonalisationPopover } from './PersonalisationPopover';

const NAV_GROUPS = [
  {
    heading: 'Intelligence & Ops',
    items: [
      { to: '/admin', label: 'Operations Overview', icon: LayoutDashboard, end: true },
      { to: '/admin/telemetry', label: 'Telemetry & AI Cost', icon: Activity, end: false },
      { to: '/admin/services', label: 'Service Health', icon: ServerCog, end: false },
    ],
  },
  {
    heading: 'Governance & Data',
    items: [
      { to: '/admin/users', label: 'User Governance', icon: Users, end: false },
      { to: '/admin/catalog', label: 'Destination Catalog', icon: MapPin, end: false },
    ],
  },
];

export function AdminLayout() {
  const { user, logout, setAuthenticatedUser, checkSession } = useAuthStore();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPw, setUpdatingPw] = useState(false);
  const [pwError, setPwError] = useState('');

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  const handleForcedPasswordChange = async (e) => {
    e.preventDefault();
    setPwError('');

    if (newPassword.length < 10) {
      setPwError('New password must be at least 10 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.');
      return;
    }

    setUpdatingPw(true);
    try {
      const res = await api.post('/users/me/password', {
        currentPassword,
        newPassword,
      });
      if (res.data?.user) {
        setAuthenticatedUser(res.data.user);
      } else {
        await checkSession();
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showToast('success', 'Password Updated', 'Administrator credentials rotated successfully.');
    } catch (err) {
      setPwError(err?.message || 'Unable to update administrator password.');
    } finally {
      setUpdatingPw(false);
    }
  };

  if (user?.mustChangePassword) {
    return (
      <div className="min-h-screen bg-theme-bg text-theme-text bg-topo-grid flex flex-col">
        <div className="h-[70px] border-b border-theme-border bg-theme-bg/92 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <BrandMark size={34} />
            <span className="font-display font-bold text-lg text-theme-text">{APP_NAME}</span>
          </Link>
          <PersonalisationPopover />
        </div>

        <div className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-md space-y-5">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <Badge variant="warning">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    First-Login Rotation
                  </Badge>
                  <span className="text-[11px] font-mono text-theme-subtle">ADMIN SECURITY</span>
                </div>
                <CardTitle>Set New Administrator Password</CardTitle>
                <CardDescription>
                  Signed in as <strong className="text-theme-text">{user.email}</strong>. Rotate your temporary
                  bootstrap password before entering the Operations Console.
                </CardDescription>
              </CardHeader>

              <CardContent>
                <form onSubmit={handleForcedPasswordChange} className="space-y-4">
                  <Input
                    label="Current Temporary Password"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Enter temporary password"
                    autoComplete="current-password"
                  />
                  <Input
                    label="New Administrator Password"
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 10 characters with mixed types"
                    autoComplete="new-password"
                  />
                  <Input
                    label="Confirm New Password"
                    type="password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    error={pwError || undefined}
                  />

                  <div className="flex items-center gap-3 pt-2">
                    <Button type="submit" loading={updatingPw} className="flex-1">
                      Save Password &amp; Continue
                    </Button>
                    <Button type="button" variant="secondary" onClick={handleLogout}>
                      Sign Out
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-theme-bg text-theme-text">
      {/* Top Operations Header matching IntelliWander Navbar aesthetics */}
      <header className="sticky top-0 z-40 h-[70px] bg-theme-bg/92 backdrop-blur-md border-b border-theme-border w-full">
        <div className="max-w-[1680px] mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              className="lg:hidden p-2 rounded-lg border border-theme-border text-theme-text hover:bg-theme-surface cursor-pointer"
              aria-label="Toggle admin navigation"
              aria-expanded={mobileNavOpen}
            >
              {mobileNavOpen ? <X size={18} /> : <Menu size={18} />}
            </button>

            <Link to="/admin" className="flex items-center gap-3 select-none group">
              <BrandMark size={36} className="shadow-xs group-hover:scale-105 transition-transform" />
              <div className="flex flex-col">
                <div className="flex items-center gap-2">
                  <span className="font-display font-extrabold text-[18px] sm:text-[19px] leading-none tracking-tight text-theme-text">
                    {APP_NAME}
                  </span>
                  <Badge variant="accent" className="hidden sm:inline-flex py-0.5 px-2 text-[10px] font-mono uppercase">
                    Admin Console
                  </Badge>
                </div>
                <span className="hidden sm:block text-[10px] font-mono uppercase tracking-[0.15em] text-theme-subtle mt-0.5">
                  Operations &amp; Travel Intelligence
                </span>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <PersonalisationPopover />

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => navigate('/explore')}
              className="hidden sm:inline-flex gap-1.5"
            >
              <span>Traveler View</span>
              <ArrowUpRight className="h-3.5 w-3.5 text-theme-subtle" aria-hidden="true" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleLogout}
              icon={LogOut}
              aria-label="Sign out of admin console"
            >
              <span className="hidden md:inline">Sign Out</span>
            </Button>
          </div>
        </div>
      </header>

      <div className="flex-1 flex max-w-[1680px] w-full mx-auto relative">
        {/* Mobile Backdrop */}
        {mobileNavOpen && (
          <div
            className="fixed inset-0 top-[70px] bg-black/45 backdrop-blur-xs z-30 lg:hidden"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Theme-aware Operations Sidebar */}
        <aside
          aria-label="Admin console sections"
          className={`fixed lg:sticky top-[70px] left-0 h-[calc(100vh-70px)] w-[264px] shrink-0 bg-theme-surface border-r border-theme-border z-30 flex flex-col justify-between p-4 transition-transform duration-200 ${
            mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          }`}
        >
          <div className="space-y-6 overflow-y-auto pr-1">
            {NAV_GROUPS.map((group) => (
              <div key={group.heading} className="space-y-1">
                <span className="px-3 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-theme-subtle block mb-1.5">
                  {group.heading}
                </span>
                {group.items.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    onClick={() => setMobileNavOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-[13px] font-display font-semibold transition-all ${
                        isActive
                          ? 'bg-theme-elevated text-theme-text border border-theme-border shadow-xs'
                          : 'text-theme-subtle hover:text-theme-text hover:bg-theme-bg/60 border border-transparent'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <item.icon
                          size={16}
                          className={isActive ? 'text-theme-accent shrink-0' : 'text-theme-subtle shrink-0'}
                          aria-hidden="true"
                        />
                        <span>{item.label}</span>
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            ))}
          </div>

          <div className="pt-4 border-t border-theme-border space-y-3">
            <div className="p-3 rounded-xl bg-theme-elevated border border-theme-border/80 space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-theme-text">
                <Shield className="h-3.5 w-3.5 text-theme-accent shrink-0" aria-hidden="true" />
                <span className="truncate">{user?.firstName ? `${user.firstName} ${user.lastName || ''}`.trim() : 'Administrator'}</span>
              </div>
              <p className="text-[11px] font-mono text-theme-subtle truncate">{user?.email || 'admin@intelliwander.app'}</p>
            </div>

            <button
              type="button"
              onClick={() => {
                setMobileNavOpen(false);
                navigate('/explore');
              }}
              className="sm:hidden w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-semibold text-theme-accent bg-theme-bg border border-theme-border cursor-pointer"
            >
              <span>Switch to Traveler App</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </aside>

        {/* Main Content Surface */}
        <main className="flex-1 min-w-0 bg-theme-bg">
          <div className="max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
