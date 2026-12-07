import axios from 'axios';
import { API_BASE_URL } from '../config/env';
import { normalizeApiError } from './errorMessages';

function readCookie(name) {
  if (typeof document === 'undefined') return '';
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : '';
}

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 60000,
  headers: {
    'Content-Type': 'application/json',
  },
});

let refreshPromise = null;

async function refreshSessionToken() {
  if (!refreshPromise) {
    refreshPromise = axios
      .post(
        `${API_BASE_URL}/auth/refresh`,
        {},
        {
          withCredentials: true,
          headers: {
            'X-CSRF-Token': readCookie('iw_csrf_token'),
          },
        }
      )
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

api.interceptors.request.use(async (config) => {
  const method = (config.method || 'get').toUpperCase();
  const url = String(config.url || '');
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    let csrfToken = readCookie('iw_csrf_token');
    if (!csrfToken && !url.includes('/auth/csrf')) {
      try {
        await api.get('/auth/csrf');
        csrfToken = readCookie('iw_csrf_token');
      } catch {
        // Ignore; server will emit explicit error if auth/CSRF blocked
      }
    }
    if (csrfToken) {
      config.headers['X-CSRF-Token'] = csrfToken;
    }
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    if (
      response.data &&
      typeof response.data === 'object' &&
      response.data.success === true &&
      'data' in response.data
    ) {
      const payload = response.data.data;
      if (response.data.meta && payload && typeof payload === 'object') {
        Object.defineProperty(payload, '__meta', {
          value: response.data.meta,
          enumerable: false,
        });
      }
      response.data = payload;
    }
    return response;
  },
  async (error) => {
    const original = error.config;
    const status = error.response?.status;
    const errCode = error.response?.data?.error?.code;

    // Attempt one silent cookie refresh only on expired session access outside /auth/* calls
    if (
      status === 401 &&
      errCode === 'AUTH_SESSION_EXPIRED' &&
      original &&
      !original._retried &&
      !String(original.url || '').includes('/auth/')
    ) {
      original._retried = true;
      try {
        await refreshSessionToken();
        return api(original);
      } catch {
        // Fall through to normalized 401 error
      }
    }

    return Promise.reject(normalizeApiError(error));
  }
);

export async function ensureCsrfCookie() {
  if (!readCookie('iw_csrf_token')) {
    await api.get('/auth/csrf');
  }
}

export { api };
export default api;
