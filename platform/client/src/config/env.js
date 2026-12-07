/**
 * IntelliWander public client environment configuration.
 * Only non-secret VITE_* variables belong here; backend credentials never enter client bundles.
 */

export const APP_NAME = import.meta.env.VITE_APP_NAME || 'IntelliWander';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api/v1'
).replace(/\/+$/, '');

export const GOOGLE_OAUTH_LOGIN_URL = `${API_BASE_URL}/auth/google/login`;
