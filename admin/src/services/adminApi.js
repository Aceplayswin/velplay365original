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

// Why the console last signed this browser out, shown once on the login page.
const SIGNOUT_REASON_KEY = 'admin_signout_reason';

/** Read and forget the reason for the last forced sign-out, if any. */
export function takeSignoutReason() {
  try {
    const reason = sessionStorage.getItem(SIGNOUT_REASON_KEY);
    sessionStorage.removeItem(SIGNOUT_REASON_KEY);
    return reason;
  } catch {
    return null;
  }
}

/**
 * Sign this browser out after a 401 and go to the login page. An account holds
 * one console session at a time, so a 401 with SESSION_REVOKED means it signed
 * in elsewhere or its password changed. Keep the API's message to show there.
 */
async function signOutAfter401(res) {
  const body = await res.json().catch(() => ({}));
  clearAdminToken();
  if (typeof window === 'undefined') return;
  if (body.code === 'SESSION_REVOKED' && body.error) {
    try {
      sessionStorage.setItem(SIGNOUT_REASON_KEY, body.error);
    } catch {
      // Storage blocked: the login page just won't say why.
    }
  }
  window.location.href = '/login';
}

/**
 * Fired on window after every request other than GET succeeds, with
 * `detail.path`. Lets parts of the console that show the same data elsewhere
 * (the sidebar's pending counters) update without each page telling them.
 */
export const ADMIN_WRITE_EVENT = 'admin:write';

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
    // The token changed while this request was in flight: this browser just
    // changed its own password and was given a new one. The API refused the
    // request before acting on it, so it is safe to send again.
    const current = getAdminToken();
    if (token && current && current !== token) return adminApi(path, options);
    await signOutAfter401(res);
    throw new Error('Session expired');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    // The parsed body and status ride along for callers that show more than
    // the message (the Database editor marks the cells the API refused).
    const failure = new Error(err.error ?? 'Request failed');
    failure.status = res.status;
    failure.data = err;
    throw failure;
  }
  const body = await res.json();
  if ((options.method ?? 'GET').toUpperCase() !== 'GET' && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ADMIN_WRITE_EVENT, { detail: { path } }));
  }
  return body;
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
  if (res.status === 401) {
    await signOutAfter401(res);
    throw new Error('Session expired');
  }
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

/**
 * Upload a file as multipart field `file`, reporting progress (0 to 1) to
 * `onProgress`. fetch cannot report upload progress, so this uses XHR.
 */
export function adminUploadFile(path, file, { onProgress } = {}) {
  const token = getAdminToken();
  const body = new FormData();
  body.append('file', file);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}${path}`);
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    Object.entries(dataEnvHeaders()).forEach(([name, value]) => xhr.setRequestHeader(name, value));
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded / e.total);
      };
    }
    xhr.onerror = () => reject(new Error('Upload failed: the server could not be reached'));
    xhr.onload = async () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        // Not JSON (a proxy error page): use the status below.
      }
      if (xhr.status === 401) {
        await signOutAfter401({ json: async () => data });
        reject(new Error('Session expired'));
        return;
      }
      if (xhr.status === 413) {
        reject(new Error(data.error ?? 'The file is larger than the server accepts'));
        return;
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(data.error ?? (xhr.statusText || 'Upload failed')));
        return;
      }
      window.dispatchEvent(new CustomEvent(ADMIN_WRITE_EVENT, { detail: { path } }));
      resolve(data);
    };
    xhr.send(body);
  });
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
    await signOutAfter401(res);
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
