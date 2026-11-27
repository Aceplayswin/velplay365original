import { API_URL } from './tenant';

// ---------------------------------------------------------------------------
// Demo environment
//
// Every page under /demo is the console's Demo section. It talks to the same
// admin endpoints as the live console, but each request carries
// `X-Data-Env: demo`, which the API answers from the separate demo database
// (api/core/demo_middleware.py). Live pages never send it, so they can only
// ever see live data, and demo pages only demo data.
// ---------------------------------------------------------------------------

export const DEMO_BASE = '/demo';

export function isDemoPath(pathname) {
  return pathname === DEMO_BASE || (pathname ?? '').startsWith(`${DEMO_BASE}/`);
}

/** Whether the page currently open is in the Demo section. */
export function isDemoMode() {
  if (typeof window === 'undefined') return false;
  return isDemoPath(window.location.pathname);
}

/** Headers that select the database for the page currently open. */
export function dataEnvHeaders() {
  return isDemoMode() ? { 'X-Data-Env': 'demo' } : {};
}

export function getAdminToken() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('admin_token');
}

export function setAdminToken(token) {
  localStorage.setItem('admin_token', token);
}

export function getAdminRole() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem('admin_role');
}

export function setAdminRole(role) {
  if (role) localStorage.setItem('admin_role', role);
}

export function clearAdminToken() {
  localStorage.removeItem('admin_token');
  localStorage.removeItem('admin_role');
}

export async function adminApi(path, options = {}) {
  const token = getAdminToken();

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...dataEnvHeaders(),
      ...options.headers,
    },
  });

  if (res.status === 401) {
    clearAdminToken();
    if (typeof window !== 'undefined') {
      window.location.href = '/login';
    }
    throw new Error('Session expired');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? 'Request failed');
  }
  return res.json();
}

/**
 * Download an authenticated file (CSV exports). A plain <a download> cannot
 * carry the Authorization header, so fetch it as a blob instead.
 */
export async function adminDownload(path, filename) {
  const token = getAdminToken();
  const res = await fetch(`${API_URL}${path}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...dataEnvHeaders() },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? 'Download failed');
  }
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function adminUploadImage(file) {
  const token = getAdminToken();
  const body = new FormData();
  body.append('file', file);

  const res = await fetch(`${API_URL}/api/v1/admin/upload`, {
    method: 'POST',
    headers: {      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body,
  });

  if (res.status === 401) {
    clearAdminToken();
    if (typeof window !== 'undefined') {
      window.location.href = '/login';
    }
    throw new Error('Session expired');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error ?? 'Upload failed');
  }
  return res.json();
}

export async function adminLogin(username, password) {
  const res = await fetch(`${API_URL}/api/v1/admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Login failed' }));
    throw new Error(err.error ?? 'Login failed');
  }
  const data = await res.json();
  setAdminToken(data.token);
  setAdminRole(data.role);
  return data;
}
