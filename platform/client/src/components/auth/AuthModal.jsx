import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Compass, Eye, EyeOff, Loader2, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../../utils/api';
import { GOOGLE_OAUTH_LOGIN_URL } from '../../config/env';
import { useAuthStore } from '../../store/authStore';
import { useToast } from '../ui/ToastProvider';
import { validateEmail, validatePassword } from '../../utils/validation';
import './AuthModal.css';

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.28v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.18 7.18 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.62H1.28a12 12 0 0 0 0 10.76l4-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.09C6.23 6.86 8.88 4.75 12 4.75Z"
      />
    </svg>
  );
}

function AuthModalDialog() {
  const {
    authModalMode,
    authPromptReason,
    postAuthRedirect,
    pendingAiPlan,
    closeAuthModal,
    setAuthModalMode,
    setAuthenticatedUser,
  } = useAuthStore();

  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [loginData, setLoginData] = useState({ email: '', password: '' });
  const [registerData, setRegisterData] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    confirmPassword: '',
  });

  const previousFocusRef = useRef(null);
  const loginEmailRef = useRef(null);
  const registerFirstRef = useRef(null);

  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    const raf = requestAnimationFrame(() => setVisible(true));
    const onKeyDown = (e) => {
      if (e.key === 'Escape') closeAuthModal();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus?.();
    };
  }, [closeAuthModal]);

  useEffect(() => {
    if (!visible) return;
    if (authModalMode === 'login') loginEmailRef.current?.focus();
    else registerFirstRef.current?.focus();
  }, [visible, authModalMode]);

  const handleGoogleLogin = () => {
    let target = postAuthRedirect || (location.pathname !== '/' ? location.pathname : '/');
    if (pendingAiPlan?.queryText) {
      const targetUrl = new URL(target, window.location.origin);
      targetUrl.searchParams.set('pendingPlan', pendingAiPlan.queryText.slice(0, 220));
      target = `${targetUrl.pathname}${targetUrl.search}`;
    }
    window.location.href = `${GOOGLE_OAUTH_LOGIN_URL}?next=${encodeURIComponent(target)}`;
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    if (!validateEmail(loginData.email)) {
      setError('Enter a valid email address.');
      return;
    }
    if (!loginData.password) {
      setError('Enter your password.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.post('/auth/login', loginData);
      const user = res.data.user;
      setAuthenticatedUser(user);
      showToast('success', 'Welcome back', `Signed in as ${user.firstName || user.email}.`);
      closeAuthModal();
      if (pendingAiPlan?.sourcePath) navigate(pendingAiPlan.sourcePath);
      else if (postAuthRedirect) navigate(postAuthRedirect);
      else if (user.role === 'admin') navigate('/admin');
    } catch (err) {
      setError(err.message || 'Sign-in failed.');
      showToast('error', 'Sign-in Failed', err.recoveryHint || err.message);
    } finally {
      setLoading(false);
    }
  };

  const { password, confirmPassword } = registerData;
  const pwMatch = password.length > 0 && password === confirmPassword;

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    if (!registerData.firstName.trim() || !validateEmail(registerData.email)) {
      setError('Please enter your first name and a valid email address.');
      return;
    }
    const pwCheck = validatePassword(password);
    if (!pwCheck.isValid) {
      setError(pwCheck.error);
      return;
    }
    if (!pwMatch) {
      setError('Confirmation password does not match.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.post('/auth/register', {
        firstName: registerData.firstName.trim(),
        lastName: registerData.lastName.trim(),
        email: registerData.email.trim(),
        password,
      });
      const user = res.data.user;
      setAuthenticatedUser(user);
      showToast('success', 'Traveller Account Ready', 'Welcome to IntelliWander. You can now plan with AI and save complete trips.');
      closeAuthModal();
      if (pendingAiPlan?.sourcePath) {
        navigate(pendingAiPlan.sourcePath);
      } else {
        navigate(postAuthRedirect || '/preferences');
      }
    } catch (err) {
      setError(err.message || 'Registration failed.');
      showToast('error', 'Registration Failed', err.recoveryHint || err.message);
    } finally {
      setLoading(false);
    }
  };

  const inputCls =
    'bg-theme-bg border border-theme-border rounded-xl px-3 py-2 text-sm w-full focus:border-theme-accent outline-none text-theme-text placeholder:text-theme-subtle/70';

  return createPortal(
    <div
      className={`auth-modal-overlay ${visible ? 'auth-visible' : ''}`}
      onClick={closeAuthModal}
      role="dialog"
      aria-modal="true"
      aria-label="IntelliWander Authentication"
    >
      <div className="auth-card bg-theme-surface border border-theme-border" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="auth-close-btn text-theme-subtle hover:text-theme-accent"
          onClick={closeAuthModal}
          aria-label="Close authentication modal"
        >
          <X size={18} />
        </button>

        <div className={`card-bg ${authModalMode === 'login' ? 'login' : ''}`} />

        <div className={`hero register ${authModalMode === 'register' ? 'active' : ''}`}>
          <div className="hero-logo">
            <Compass size={26} />
          </div>
          <h2 className="font-display font-bold text-2xl">Already exploring?</h2>
          <p className="text-xs opacity-90 leading-relaxed">
            Sign in to access saved itineraries, personalized recommendations, and trip packages.
          </p>
          <button
            type="button"
            onClick={() => {
              setError('');
              setAuthModalMode('login');
            }}
            className="hero-toggle-btn flex items-center gap-1"
          >
            <ChevronLeft size={16} />
            <span>Sign In</span>
          </button>
        </div>

        <div className={`form register text-theme-text ${authModalMode === 'register' ? 'active' : ''}`}>
          <h2 className="font-display font-bold text-xl text-theme-accent">Create Your Traveller Account</h2>
          <p className="text-xs text-theme-subtle mb-3">
            {authPromptReason || 'Unlock personalised AI trip planning, custom itineraries, and saved packing lists.'}
          </p>
          {pendingAiPlan?.queryText && (
            <div className="mb-2.5 px-3 py-2 rounded-lg bg-theme-bg border border-theme-accent/35 text-[11px] text-theme-text">
              <span className="font-semibold text-theme-accent">Saved request:</span>{' '}
              &ldquo;{pendingAiPlan.queryText}&rdquo;
            </div>
          )}

          <button type="button" className="google-btn mb-2.5" onClick={handleGoogleLogin}>
            <GoogleMark />
            <span>Continue with Google</span>
          </button>

          <div className="flex items-center gap-2 w-full mb-2.5 opacity-60">
            <div className="h-[1px] bg-theme-border flex-1" />
            <span className="text-[10px] font-bold uppercase tracking-wider">or register with email</span>
            <div className="h-[1px] bg-theme-border flex-1" />
          </div>

          {error && authModalMode === 'register' && (
            <p role="alert" className="text-xs text-rose-500 bg-rose-500/10 border border-rose-500/25 px-3 py-1.5 rounded-lg mb-2">
              {error}
            </p>
          )}

          <form onSubmit={handleRegisterSubmit} className="flex flex-col gap-2">
            <div className="flex gap-2">
              <input
                ref={registerFirstRef}
                className={inputCls}
                type="text"
                placeholder="First name"
                required
                value={registerData.firstName}
                onChange={(e) => setRegisterData({ ...registerData, firstName: e.target.value })}
              />
              <input
                className={inputCls}
                type="text"
                placeholder="Last name"
                value={registerData.lastName}
                onChange={(e) => setRegisterData({ ...registerData, lastName: e.target.value })}
              />
            </div>
            <input
              className={inputCls}
              type="email"
              placeholder="Email address"
              required
              value={registerData.email}
              onChange={(e) => setRegisterData({ ...registerData, email: e.target.value })}
            />
            <div className="relative">
              <input
                className={inputCls}
                type={showPassword ? 'text' : 'password'}
                placeholder="Password (8+ chars, Aa1!)"
                required
                value={registerData.password}
                onChange={(e) => setRegisterData({ ...registerData, password: e.target.value })}
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-subtle hover:text-theme-accent"
                onClick={() => setShowPassword((v) => !v)}
                aria-label="Toggle password visibility"
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <div className="relative">
              <input
                className={inputCls}
                type={showConfirm ? 'text' : 'password'}
                placeholder="Confirm password"
                required
                value={registerData.confirmPassword}
                onChange={(e) => setRegisterData({ ...registerData, confirmPassword: e.target.value })}
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-subtle hover:text-theme-accent"
                onClick={() => setShowConfirm((v) => !v)}
                aria-label="Toggle confirmation password visibility"
              >
                {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-theme-accent hover:opacity-90 text-white font-bold py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer mt-1 disabled:opacity-60"
            >
              {loading && <Loader2 className="animate-spin" size={14} />}
              CREATE ACCOUNT
            </button>
          </form>
        </div>

        <div className={`hero login ${authModalMode === 'login' ? 'active' : ''}`}>
          <div className="hero-logo">
            <Compass size={26} />
          </div>
          <h2 className="font-display font-bold text-2xl">Plan Smarter with IntelliWander</h2>
          <p className="text-xs opacity-90 leading-relaxed">
            Build validated multi-day itineraries, layered maps, gear checklists, and honest trip budgets.
          </p>
          <button
            type="button"
            onClick={() => {
              setError('');
              setAuthModalMode('register');
            }}
            className="hero-toggle-btn flex items-center gap-1"
          >
            <span>New Traveller? Create Account</span>
            <ChevronRight size={16} />
          </button>
        </div>

        <div className={`form login text-theme-text ${authModalMode === 'login' ? 'active' : ''}`}>
          <h2 className="font-display font-bold text-xl text-theme-accent">Welcome Back</h2>
          <p className="text-xs text-theme-subtle mb-3">
            {authPromptReason || 'Sign in to continue planning your journeys'}
          </p>
          {pendingAiPlan?.queryText && (
            <div className="mb-2.5 px-3 py-2 rounded-lg bg-theme-bg border border-theme-accent/35 text-[11px] text-theme-text">
              <span className="font-semibold text-theme-accent">Saved request:</span>{' '}
              &ldquo;{pendingAiPlan.queryText}&rdquo;
            </div>
          )}

          <button type="button" className="google-btn mb-3" onClick={handleGoogleLogin}>
            <GoogleMark />
            <span>Continue with Google</span>
          </button>

          <div className="flex items-center gap-2 w-full mb-3 opacity-60">
            <div className="h-[1px] bg-theme-border flex-1" />
            <span className="text-[10px] font-bold uppercase tracking-wider">or sign in with email</span>
            <div className="h-[1px] bg-theme-border flex-1" />
          </div>

          {error && authModalMode === 'login' && (
            <p role="alert" className="text-xs text-rose-500 bg-rose-500/10 border border-rose-500/25 px-3 py-1.5 rounded-lg mb-2.5">
              {error}
            </p>
          )}

          <form onSubmit={handleLoginSubmit} className="flex flex-col gap-2.5">
            <input
              ref={loginEmailRef}
              className={inputCls}
              type="email"
              placeholder="Email address"
              required
              value={loginData.email}
              onChange={(e) => setLoginData({ ...loginData, email: e.target.value })}
            />
            <div className="relative">
              <input
                className={inputCls}
                type={showPassword ? 'text' : 'password'}
                placeholder="Password"
                required
                value={loginData.password}
                onChange={(e) => setLoginData({ ...loginData, password: e.target.value })}
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-subtle hover:text-theme-accent"
                onClick={() => setShowPassword((v) => !v)}
                aria-label="Toggle password visibility"
              >
                {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
            <p className="text-[11px] text-theme-subtle">
              Sessions use secure HttpOnly cookies; email password reset will arrive in a future phase.
            </p>
            <button
              type="submit"
              disabled={loading}
              className="w-full bg-theme-accent hover:opacity-90 text-white font-bold py-2.5 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              {loading && <Loader2 className="animate-spin" size={14} />}
              SIGN IN
            </button>
          </form>
        </div>

        <div className="auth-mobile-switch">
          {authModalMode === 'login' ? (
            <button
              type="button"
              className="text-xs font-semibold text-theme-accent cursor-pointer"
              onClick={() => {
                setError('');
                setAuthModalMode('register');
              }}
            >
              New to IntelliWander? Create your traveller account
            </button>
          ) : (
            <button
              type="button"
              className="text-xs font-semibold text-theme-accent cursor-pointer"
              onClick={() => {
                setError('');
                setAuthModalMode('login');
              }}
            >
              Already have an account? Sign in
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

export function AuthModal() {
  const open = useAuthStore((s) => s.authModalOpen);
  if (!open) return null;
  return <AuthModalDialog />;
}
