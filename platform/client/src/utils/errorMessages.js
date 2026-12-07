import axios from 'axios';

/**
 * Human-readable API error normalization & recovery guidance helpers.
 */

export class ApiClientError extends Error {
  constructor({ code, message, recoveryHint, details, status, requestId, isNetworkError = false, isCancelled = false }) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code || 'UNKNOWN_ERROR';
    this.recoveryHint = recoveryHint || '';
    this.details = details || {};
    this.status = status || 0;
    this.requestId = requestId || '';
    this.isNetworkError = isNetworkError;
    this.isCancelled = isCancelled;
  }
}

const CODE_FALLBACK_HINTS = {
  AUTH_INVALID_CREDENTIALS: 'Check your email and password, or continue with Google sign-in.',
  AUTH_SESSION_EXPIRED: 'Please sign in or create a free traveller account to use personalised AI planning.',
  AUTH_CSRF_INVALID: 'Security verification expired. Refresh the page and retry your action.',
  AUTH_FORBIDDEN: 'Your account does not have permission to access this resource.',
  QUOTA_GUEST_EXCEEDED: 'Guest limit reached. Create a free traveller account or sign in to continue.',
  RATE_LIMIT_EXCEEDED: 'Too many rapid requests. Wait a few seconds before trying again.',
  AI_REQUEST_CANCELLED: 'Stopped waiting for AI results. Already-sent upstream provider requests may still finish remotely, and no partial trip was saved.',
  EXT_WEATHER_UNAVAILABLE: 'Live weather telemetry is unavailable; showing curated climate baselines instead.',
  EXT_OSM_RATE_LIMITED: 'OpenStreetMap query busy; showing cached/stored points of interest.',
  EXT_DB_UNAVAILABLE: 'Database connection temporarily unavailable. Please retry in a moment.',
};

export function normalizeApiError(error) {
  if (error instanceof ApiClientError) {
    return error;
  }

  if (
    axios.isCancel?.(error) ||
    error?.code === 'ERR_CANCELED' ||
    error?.name === 'CanceledError' ||
    error?.name === 'AbortError' ||
    error?.response?.status === 499
  ) {
    return new ApiClientError({
      code: 'AI_REQUEST_CANCELLED',
      message: 'AI request was stopped.',
      recoveryHint: CODE_FALLBACK_HINTS.AI_REQUEST_CANCELLED,
      status: 499,
      isCancelled: true,
    });
  }

  if (!error?.response) {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    return new ApiClientError({
      code: offline ? 'CLIENT_OFFLINE' : 'NETWORK_UNREACHABLE',
      message: offline
        ? 'You appear to be offline. Reconnect to reach IntelliWander services.'
        : 'Unable to reach the IntelliWander API server.',
      recoveryHint: offline
        ? 'Verify your internet connection and click Retry.'
        : 'Confirm the backend server is running and try again.',
      status: 0,
      isNetworkError: true,
    });
  }

  const { status, data } = error.response;
  const errObj = data?.error;
  if (errObj && typeof errObj === 'object') {
    const code = errObj.code || `HTTP_${status}`;
    return new ApiClientError({
      code,
      message: errObj.message || 'Request could not be completed.',
      recoveryHint: errObj.recoveryHint || CODE_FALLBACK_HINTS[code] || '',
      details: errObj.details || {},
      status,
      requestId: errObj.requestId || '',
    });
  }

  return new ApiClientError({
    code: `HTTP_${status}`,
    message: data?.detail || error.message || 'An unexpected response error occurred.',
    recoveryHint: CODE_FALLBACK_HINTS[`HTTP_${status}`] || '',
    status,
  });
}
