import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { useToast } from '../components/ui/ToastProvider';
import { ErrorState, Spinner } from '../components/primitives';

export default function AuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const status = searchParams.get('status');
  const code = searchParams.get('code');
  const nextPath = searchParams.get('next') || '/explore';

  const { checkSession, setPendingAiPlan } = useAuthStore();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [failedMsg, setFailedMsg] = useState('');

  useEffect(() => {
    let active = true;
    async function finalize() {
      if (status !== 'success') {
        setFailedMsg(`Google sign-in could not complete (${code || 'oauth_failed'}).`);
        return;
      }
      await checkSession();
      if (!active) return;
      const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/explore';
      try {
        const parsed = new URL(safeNext, window.location.origin);
        const pendingQ = parsed.searchParams.get('pendingPlan');
        if (pendingQ) {
          setPendingAiPlan({
            queryText: pendingQ,
            sourcePath: parsed.pathname || '/',
            createdAt: Date.now(),
          });
          parsed.searchParams.delete('pendingPlan');
          showToast('success', 'Signed in with Google', 'Your saved travel request is ready to continue.');
          navigate(`${parsed.pathname}${parsed.search}`, { replace: true });
          return;
        }
      } catch {
        // Ignore URL parsing issues cleanly
      }
      showToast('success', 'Signed in with Google', 'Your session has been established.');
      navigate(safeNext, { replace: true });
    }
    finalize();
    return () => {
      active = false;
    };
  }, [status, code, nextPath, checkSession, setPendingAiPlan, navigate, showToast]);

  if (failedMsg) {
    return (
      <div className="page-container py-20 max-w-lg">
        <ErrorState
          title="Google Authentication Failed"
          message={failedMsg}
          recoveryHint="Return to IntelliWander and sign in with Google or email/password."
          onRetry={() => navigate('/', { replace: true })}
        />
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col items-center justify-center min-h-[55vh] gap-4">
      <Spinner size="lg" />
      <p className="text-xs font-mono text-theme-subtle">Verifying secure Google OAuth session...</p>
    </div>
  );
}
