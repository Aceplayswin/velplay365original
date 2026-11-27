// Session storage and API calls for the panel. The keys are namespaced so this
// session can sit beside an admin or affiliate session in the same browser.

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:5000';

const TOKEN_KEY = 'affiliate_manager_token';
const NOTICE_KEY = 'affiliate_manager_notice';

export function getToken() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

/** Why the session ended, for the login form. Reads once. */
export function takeNotice() {
  if (typeof window === 'undefined') return '';
  const notice = sessionStorage.getItem(NOTICE_KEY) || '';
  sessionStorage.removeItem(NOTICE_KEY);
  return notice;
}

async function errorFrom(res, fallback) {
  const body = await res.json().catch(() => null);
  const error = new Error(body?.error || fallback);
  error.status = res.status;
  return error;
}

/**
 * Call the API with the session attached. A 401 means the session is over
 * (suspended, password reset, or signed in elsewhere), so it goes to the login
 * form and shows the reason there.
 */
export async function api(path, options = {}) {
  const token = getToken();
  const res = await fetch(`${API_URL}/api/v1/affiliate-manager${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (res.status === 401) {
    const error = await errorFrom(res, 'Your session has ended. Please sign in again.');
    clearToken();
    sessionStorage.setItem(NOTICE_KEY, error.message);
    window.location.href = '/login';
    throw error;
  }
  if (!res.ok) throw await errorFrom(res, 'Request failed');
  return res.json();
}

export async function login(loginId, password) {
  const res = await fetch(`${API_URL}/api/v1/affiliate-manager/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginId, password }),
  });
  if (!res.ok) throw await errorFrom(res, 'Could not sign you in. Please try again.');
  const data = await res.json();
  setToken(data.token);
  return data;
}
