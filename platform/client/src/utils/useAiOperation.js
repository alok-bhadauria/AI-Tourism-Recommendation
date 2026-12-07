import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../components/ui/ToastProvider';
import { useTranslation } from '../i18n';

/**
 * Reusable AI request safeguard hook enforcing:
 * 1. Single in-flight request lock (prevents rapid double-clicks / duplicate calls).
 * 2. Configurable post-completion cooldown (default 1500ms).
 * 3. AbortController cancellation propagation (`signal`) with stale-result suppression.
 */
export function useAiOperation({ cooldownMs = 1500 } = {}) {
  const { showToast } = useToast();
  const { t } = useTranslation();

  const [isRunning, setIsRunning] = useState(false);
  const [activeLabel, setActiveLabel] = useState('');
  const [cooldownRemainingMs, setCooldownRemainingMs] = useState(0);

  const controllerRef = useRef(null);
  const inFlightRef = useRef(false);
  const cooldownUntilRef = useRef(0);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  const startCooldown = useCallback(() => {
    if (cooldownMs <= 0) return;
    cooldownUntilRef.current = Date.now() + cooldownMs;
    setCooldownRemainingMs(cooldownMs);
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      const rem = cooldownUntilRef.current - Date.now();
      if (rem <= 0) {
        setCooldownRemainingMs(0);
        clearInterval(timerRef.current);
        timerRef.current = null;
      } else {
        setCooldownRemainingMs(rem);
      }
    }, 250);
  }, [cooldownMs]);

  const stop = useCallback(() => {
    if (!inFlightRef.current || !controllerRef.current) return;
    controllerRef.current.abort();
    inFlightRef.current = false;
    setIsRunning(false);
    setActiveLabel('');
    startCooldown();
    showToast('info', t('aiGuard.cancelledTitle'), t('aiGuard.cancelledBody'));
  }, [showToast, startCooldown, t]);

  const run = useCallback(
    async (executor, { label = '', onSuccess, onError } = {}) => {
      if (inFlightRef.current) {
        return { status: 'ignored_in_flight' };
      }
      const now = Date.now();
      if (now < cooldownUntilRef.current) {
        const waitSec = Math.ceil((cooldownUntilRef.current - now) / 1000);
        showToast(
          'warning',
          t('aiGuard.cooldownTitle'),
          t('aiGuard.cooldownBody', { seconds: waitSec })
        );
        return { status: 'ignored_cooldown' };
      }

      const controller = new AbortController();
      controllerRef.current = controller;
      inFlightRef.current = true;
      setIsRunning(true);
      setActiveLabel(label);

      try {
        const result = await executor(controller.signal);
        if (controller.signal.aborted) {
          return { status: 'cancelled' };
        }
        onSuccess?.(result);
        return { status: 'success', data: result };
      } catch (err) {
        if (controller.signal.aborted || err?.isCancelled || err?.code === 'AI_REQUEST_CANCELLED') {
          return { status: 'cancelled' };
        }
        onError?.(err);
        return { status: 'error', error: err };
      } finally {
        if (controllerRef.current === controller) {
          inFlightRef.current = false;
          setIsRunning(false);
          setActiveLabel('');
          startCooldown();
        }
      }
    },
    [showToast, startCooldown, t]
  );

  return {
    isRunning,
    activeLabel,
    isCoolingDown: cooldownRemainingMs > 0,
    run,
    stop,
  };
}
