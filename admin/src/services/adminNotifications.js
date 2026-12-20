/**
 * Console notifications: new deposit and withdrawal requests, and new agent and
 * affiliate applications. Also the sidebar's pending counters for those four
 * pages, which come back with every poll.
 *
 * They exist only while the console is open in a browser. Nothing is pushed
 * (no FCM, no service worker): the open console asks the API what is new every
 * POLL_MS (GET /api/v1/admin/notifications/feed, api/core/admin_notifications.py).
 * Close every console tab and nothing is delivered. Open it again and one
 * summary says what came in meanwhile.
 *
 * Several console tabs share one poller. The tab holding a Web Lock polls and
 * writes the bell list to localStorage, which every tab reads. It tells the
 * others about new items over a BroadcastChannel, so the popup shows in the
 * tab on screen and the chime plays once. A desktop notification is shown only
 * when no console tab has focus.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ADMIN_WRITE_EVENT, adminApi, getAdminToken, isDemoMode } from './adminApi';

const FEED_PATH = '/api/v1/admin/notifications/feed';
const POLL_MS = 10_000;
// A saved cursor older than this means no console tab was polling, so the
// console was closed: the first poll asks for a summary instead of a list.
const AWAY_AFTER_MS = 30_000;
const LIST_MAX = 50;
// Keys already announced. The API re-sends the last 30 s on every poll, so
// this only has to outlast that window.
const SEEN_MAX = 500;
const POPUP_MS = 8_000;
const POPUP_MAX = 3;
// How long the polling tab waits to hear that another tab has focus before it
// plays the chime and shows a desktop notification itself.
const ACK_WAIT_MS = 400;
// Saved sidebar counts older than this are not shown (see syncFromStore).
const PENDING_FRESH_MS = 60_000;
const LOCK_NAME = 'admin-notifications-poller';
const CHANNEL_NAME = 'admin-notifications';
const PREFS_KEY = 'adminNotifPrefs';

export const NOTIFICATION_KINDS = {
  login_alert: {
    title: '30-minute login cooldown',
    singular: 'login alert',
    plural: 'login alerts',
    href: '/players/blocked-ip',
    module: 'blocked_ip',
  },
  deposit: {
    title: 'New deposit request',
    singular: 'deposit',
    plural: 'deposits',
    href: '/deposits',
    api: '/api/v1/admin/deposits/',
    module: 'deposits',
  },
  withdrawal: {
    title: 'New withdrawal request',
    singular: 'withdrawal',
    plural: 'withdrawals',
    href: '/withdrawals',
    api: '/api/v1/admin/withdrawals/',
    module: 'withdrawals',
  },
  agent_application: {
    title: 'New agent application',
    singular: 'agent application',
    plural: 'agent applications',
    href: '/agents/applications',
    api: '/api/v1/admin/agents/applications/',
    module: 'agent_applications',
  },
  affiliate_application: {
    title: 'New affiliate application',
    singular: 'affiliate application',
    plural: 'affiliate applications',
    href: '/affiliates/applications',
    api: '/api/v1/admin/affiliates/applications/',
    module: 'affiliate_applications',
  },
};

/** The console modules whose view grant brings notifications. */
export const NOTIFICATION_MODULES = Object.values(NOTIFICATION_KINDS).map((k) => k.module);

/* ------------------------------- Wording ---------------------------------- */

const METHOD_LABELS = {
  upi: 'UPI',
  imps: 'IMPS',
  neft: 'NEFT',
  rtgs: 'RTGS',
  usdt: 'USDT',
  bank: 'Bank transfer',
  bank_transfer: 'Bank transfer',
  crypto: 'Crypto',
};

function methodLabel(method) {
  if (!method) return null;
  const key = String(method).toLowerCase();
  if (METHOD_LABELS[key]) return METHOD_LABELS[key];
  const words = key.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function money(amount, currency) {
  const n = Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return !currency || currency === 'INR' ? `₹${n}` : `${currency} ${n}`;
}

function playerText(player) {
  if (!player) return null;
  if (player.fullName && player.username) return `${player.fullName} (${player.username})`;
  return player.fullName || player.username || null;
}

function countBy(items) {
  const counts = {};
  items.forEach((item) => {
    counts[item.kind] = (counts[item.kind] || 0) + 1;
  });
  return counts;
}

/** "3 deposits, 1 agent application" */
export function countsText(counts) {
  return Object.keys(NOTIFICATION_KINDS)
    .filter((kind) => counts?.[kind] > 0)
    .map((kind) => {
      const meta = NOTIFICATION_KINDS[kind];
      return `${counts[kind]} ${counts[kind] === 1 ? meta.singular : meta.plural}`;
    })
    .join(', ');
}

/** Title, one-line body and page link for a bell entry or a popup. */
export function describe(entry) {
  if (entry.kind === 'summary') {
    return { title: 'While you were away', body: countsText(entry.counts), href: null };
  }
  const meta = NOTIFICATION_KINDS[entry.kind];
  if (!meta) return { title: 'Notification', body: '', href: null };
  if (entry.kind === 'login_alert') {
    const account = entry.accountId ? `account #${entry.accountId}` : 'unrecognized account';
    return { title: meta.title, body: `20 failed ${entry.realm} logins for ${account}. Last IP: ${entry.ip || 'unknown'}.`, href: meta.href };
  }
  if (entry.kind === 'deposit' || entry.kind === 'withdrawal') {
    const parts = [money(entry.amount, entry.currency), methodLabel(entry.method), playerText(entry.player)];
    return { title: meta.title, body: parts.filter(Boolean).join(' · '), href: meta.href };
  }
  const who =
    entry.kind === 'agent_application' && entry.username
      ? `${entry.name} (@${entry.username})`
      : entry.name;
  return {
    title: meta.title,
    body: [who, entry.company, entry.email].filter(Boolean).join(' · '),
    href: meta.href,
  };
}

/* -------------------------------- Store ----------------------------------- */

const EMPTY = Object.freeze({
  running: false,
  list: [],
  unread: 0,
  popups: [],
  muted: false,
  // on | off | denied (blocked in the browser) | unsupported (or not HTTPS)
  desktop: 'off',
  // Sidebar counters, { deposit: 3, … } for the kinds this role may view, or
  // null until a poll has answered.
  pending: null,
});

let state = EMPTY;
const listeners = new Set();
const refreshListeners = new Set();

function emit(patch) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The bell list, unread count, popups and preferences, for this tab. */
export function useAdminNotifications() {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY);
}

/**
 * Run `onNew` when a notification of one of `kinds` arrives, in every console
 * tab, so a page can refresh its list. Not on Demo pages: notifications are
 * about live data.
 */
export function useNotificationRefresh(kinds, onNew) {
  const callback = useRef(onNew);
  useEffect(() => {
    callback.current = onNew;
  });
  const wanted = [].concat(kinds).join(',');
  useEffect(() => {
    if (isDemoMode()) return undefined;
    const set = wanted.split(',');
    const listener = (items) => {
      if (items.some((item) => set.includes(item.kind))) callback.current?.();
    };
    refreshListeners.add(listener);
    return () => refreshListeners.delete(listener);
  }, [wanted]);
}

/* ------------------------------ Persistence -------------------------------- */

let adminId = null;
const storeKey = () => `adminNotif:${adminId}`;

function readJSON(key) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key));
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function writeJSON(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: this tab still works until it reloads.
  }
}

// Per account, so whoever signs in next on this browser starts from their own.
function readStore() {
  const saved = readJSON(storeKey());
  return {
    cursor: typeof saved.cursor === 'number' ? saved.cursor : null,
    polledAt: Number(saved.polledAt) || 0,
    kinds: Array.isArray(saved.kinds) ? saved.kinds : null,
    seen: Array.isArray(saved.seen) ? saved.seen : [],
    list: Array.isArray(saved.list) ? saved.list : [],
    pending: saved.pending && typeof saved.pending === 'object' ? saved.pending : null,
  };
}

function writeStore(store) {
  writeJSON(storeKey(), store);
  syncFromStore(store);
}

let lastSynced = '';

function syncFromStore(store = readStore()) {
  // A role can lose a page after its entries were saved; hide those.
  const list = store.kinds
    ? store.list.filter((e) => e.kind === 'summary' || store.kinds.includes(e.kind))
    : store.list;
  // Counts saved by a console that has since closed are out of date: show
  // none until this one's first poll answers.
  const pending = Date.now() - store.polledAt < PENDING_FRESH_MS ? store.pending : null;
  // Every poll rewrites the store; only re-render when something shown changed.
  const signature = JSON.stringify([list, pending]);
  if (signature === lastSynced) return;
  lastSynced = signature;
  emit({ list, unread: list.filter((e) => !e.read).length, pending });
}

function readPrefs() {
  const saved = readJSON(PREFS_KEY);
  return { muted: !!saved.muted, desktop: !!saved.desktop };
}

function desktopSupported() {
  return typeof window !== 'undefined' && 'Notification' in window && window.isSecureContext;
}

/** Re-read the preferences and the browser's notification permission. */
export function syncPrefs() {
  const prefs = readPrefs();
  let desktop = 'off';
  if (!desktopSupported()) desktop = 'unsupported';
  else if (Notification.permission === 'denied') desktop = 'denied';
  else if (prefs.desktop && Notification.permission === 'granted') desktop = 'on';
  emit({ muted: prefs.muted, desktop });
}

/* -------------------------------- Actions ---------------------------------- */

export function markRead(key) {
  const store = readStore();
  writeStore({ ...store, list: store.list.map((e) => (e.key === key ? { ...e, read: true } : e)) });
}

export function markAllRead() {
  const store = readStore();
  writeStore({ ...store, list: store.list.map((e) => ({ ...e, read: true })) });
}

export function clearNotifications() {
  writeStore({ ...readStore(), list: [] });
}

export function setMuted(muted) {
  writeJSON(PREFS_KEY, { ...readPrefs(), muted });
  syncPrefs();
  // Unmuting is a click: let the operator hear what they turned on.
  if (!muted) chime();
}

/** Ask the browser for permission. Must be called from a click. */
export async function enableDesktop() {
  if (!desktopSupported()) return;
  let permission = Notification.permission;
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = 'denied';
    }
  }
  writeJSON(PREFS_KEY, { ...readPrefs(), desktop: permission === 'granted' });
  syncPrefs();
}

export function disableDesktop() {
  writeJSON(PREFS_KEY, { ...readPrefs(), desktop: false });
  syncPrefs();
}

const defaultNavigate = (href) => window.location.assign(href);
let navigate = defaultNavigate;

/** Let desktop notifications open pages through the app router. */
export function registerNavigator(fn) {
  navigate = fn;
  return () => {
    if (navigate === fn) navigate = defaultNavigate;
  };
}

/* -------------------------------- Popups ----------------------------------- */

let popupSeq = 0;

function pushPopup(popup) {
  popupSeq += 1;
  const id = popupSeq;
  emit({ popups: [{ id, ...popup }, ...state.popups].slice(0, POPUP_MAX) });
  setTimeout(() => dismissPopup(id), POPUP_MS);
}

export function dismissPopup(id) {
  if (state.popups.some((p) => p.id === id)) {
    emit({ popups: state.popups.filter((p) => p.id !== id) });
  }
}

function commonHref(items) {
  const kinds = new Set(items.map((item) => item.kind));
  return kinds.size === 1 ? NOTIFICATION_KINDS[items[0].kind]?.href ?? null : null;
}

function showPopups({ items, summary }) {
  if (summary) pushPopup({ kind: 'summary', key: summary.key, counts: summary.counts, ...describe(summary) });
  if (items.length > POPUP_MAX) {
    pushPopup({
      kind: 'many',
      title: `${items.length} new notifications`,
      body: countsText(countBy(items)),
      href: commonHref(items),
    });
    return;
  }
  // Oldest first, so the newest ends up on top.
  [...items].reverse().forEach((item) => pushPopup({ kind: item.kind, key: item.key, ...describe(item) }));
}

/* ------------------------- Sound and desktop alerts ------------------------ */

let audioCtx = null;

function audioContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  return audioCtx;
}

// Browsers keep audio suspended until the page has been clicked or typed in.
function unlockAudio() {
  try {
    const ctx = audioContext();
    if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
  } catch {
    // No audio on this device.
  }
}

/** Two short rising tones, generated, so there is no sound file to ship. */
function chime() {
  if (readPrefs().muted) return;
  try {
    const ctx = audioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const start = ctx.currentTime;
    [
      [880, 0],
      [1318.5, 0.13],
    ].forEach(([frequency, offset]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.22, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start + offset);
      osc.stop(start + offset + 0.5);
    });
  } catch {
    // Audio blocked or unavailable: the popup and the bell still show it.
  }
}

function showDesktop(items) {
  if (state.desktop !== 'on' || !desktopSupported() || Notification.permission !== 'granted') return;
  const single = items.length === 1;
  const text = single
    ? describe(items[0])
    : { title: `${items.length} new notifications`, body: countsText(countBy(items)), href: commonHref(items) };
  try {
    const note = new Notification(text.title, {
      body: text.body,
      tag: single ? items[0].key : 'admin-notifications',
    });
    note.onclick = () => {
      window.focus();
      if (single) markRead(items[0].key);
      if (text.href) navigate(text.href);
      note.close();
    };
  } catch {
    // Some mobile browsers only allow notifications from a service worker.
  }
}

/* ------------------------------ Coordination ------------------------------- */

let channel = null;
const pendingAcks = new Map();

const isVisible = () => document.visibilityState === 'visible';
const hasAttention = () => isVisible() && document.hasFocus();

/**
 * Every tab runs this for each batch of new items: the poller with
 * `fromPoller`, the rest when the BroadcastChannel message arrives.
 */
function receive(message, fromPoller) {
  syncFromStore();
  if (message.items.length) {
    refreshListeners.forEach((listener) => {
      try {
        listener(message.items);
      } catch {
        // A page's refresh failing must not stop the others.
      }
    });
  }
  if (isVisible()) showPopups(message);
  // A summary of what came in while the console was closed stays quiet.
  if (!message.items.length) return;

  if (hasAttention()) {
    chime();
    if (!fromPoller) channel?.postMessage({ type: 'ack', id: message.id });
    return;
  }
  if (!fromPoller) return;
  // Nobody may be looking. Wait briefly for a tab with focus to say it has
  // this; if none does, chime and show a desktop notification from here.
  const timer = setTimeout(
    () => {
      pendingAcks.delete(message.id);
      chime();
      showDesktop(message.items);
    },
    channel ? ACK_WAIT_MS : 0,
  );
  pendingAcks.set(message.id, timer);
}

function onChannelMessage(event) {
  const message = event.data;
  if (message?.type === 'new') {
    receive(message, false);
  } else if (message?.type === 'ack') {
    const timer = pendingAcks.get(message.id);
    if (timer) {
      clearTimeout(timer);
      pendingAcks.delete(message.id);
    }
  } else if (message?.type === 'poll') {
    if (isPoller) pollNow();
  }
}

/**
 * A deposit approved, an application rejected: adminApi reports every write
 * that succeeds, and one under a notification page's API refreshes the
 * sidebar counters now rather than at the next tick.
 */
function onAdminWrite(event) {
  const path = event.detail?.path || '';
  if (!Object.values(NOTIFICATION_KINDS).some((kind) => kind.api && path.startsWith(kind.api))) return;
  if (isPoller) pollNow();
  else channel?.postMessage({ type: 'poll' });
}

function onStorage(event) {
  if (event.key === null || event.key === storeKey()) syncFromStore();
  if (event.key === null || event.key === PREFS_KEY) syncPrefs();
}

/* --------------------------------- Polling --------------------------------- */

let started = false;
let isPoller = false;
let polling = false;
// Set when a refresh is asked for mid-poll: that poll may have read the
// database before the change, so one more runs when it ends.
let pollAgain = false;
let lockAbort = null;
let releaseLock = null;
let stopTicker = null;

function adminIdFromToken(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const sub = JSON.parse(window.atob(payload)).sub;
    return sub == null ? null : String(sub);
  } catch {
    return null;
  }
}

/**
 * Tick from a worker. Browsers slow a background tab's own timers to about
 * once a minute, but not a worker's, and the poller is often the tab behind.
 */
function startTicker(onTick) {
  try {
    const source = 'let t;onmessage=e=>{clearInterval(t);t=setInterval(()=>postMessage(0),e.data)}';
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(url);
    worker.onmessage = onTick;
    worker.postMessage(POLL_MS);
    return () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
  } catch {
    const id = setInterval(onTick, POLL_MS);
    return () => clearInterval(id);
  }
}

// What the next poll asks for. Set when this tab becomes the poller, and kept
// until a poll succeeds, so an API outage does not lose the summary.
let nextMode = {};

async function poll() {
  if (!started || polling) return;
  const { fresh = false, summary = false } = nextMode;
  const token = getAdminToken();
  if (!token || adminIdFromToken(token) !== adminId) {
    // Signed out, or another account signed in on this browser.
    stopAdminNotifications();
    return;
  }
  polling = true;
  try {
    const params = new URLSearchParams();
    const saved = readStore();
    if (!fresh && saved.cursor) params.set('after', String(saved.cursor));
    if (summary) params.set('summary', '1');
    const query = params.toString();
    // Always live, even from a Demo page: demo players are not real money.
    const res = await adminApi(`${FEED_PATH}${query ? `?${query}` : ''}`, {
      headers: { 'X-Data-Env': 'live' },
    });
    if (!started) return;

    // Read again: another tab may have marked entries read meanwhile.
    const store = readStore();
    const seen = new Set(store.seen);
    (res.seen || []).forEach((key) => seen.add(key));
    const items = (res.items || []).filter((item) => !seen.has(item.key));
    items.forEach((item) => seen.add(item.key));

    const total = Object.values(res.summary || {}).reduce((sum, n) => sum + n, 0);
    const summaryEntry =
      total > 0
        ? {
          key: `summary:${res.now}`,
          kind: 'summary',
          at: new Date(res.now).toISOString(),
          counts: res.summary,
          read: false,
        }
        : null;
    const added = [...items.map((item) => ({ ...item, read: false })), ...(summaryEntry ? [summaryEntry] : [])];

    nextMode = {};
    writeStore({
      cursor: res.now,
      polledAt: Date.now(),
      kinds: res.kinds,
      seen: [...seen].slice(-SEEN_MAX),
      list: [...added, ...store.list].slice(0, LIST_MAX),
      pending: res.pending || null,
    });

    if (added.length) {
      const message = {
        type: 'new',
        id: `${res.now}-${Math.random().toString(36).slice(2)}`,
        items,
        summary: summaryEntry,
      };
      channel?.postMessage(message);
      receive(message, true);
    }
  } catch {
    // Offline or the API is down. The cursor stays put, so the next poll that
    // gets through returns everything since.
  } finally {
    polling = false;
    if (pollAgain && started) {
      pollAgain = false;
      poll();
    }
  }
}

function pollNow() {
  if (polling) pollAgain = true;
  else poll();
}

async function becomePoller() {
  if (!started) return;
  isPoller = true;
  const saved = readStore();
  if (!saved.cursor) nextMode = { fresh: true };
  else if (Date.now() - saved.polledAt > AWAY_AFTER_MS) nextMode = { summary: true };
  else nextMode = {}; // another tab was polling until a moment ago
  await poll();
  if (started) stopTicker = startTicker(() => poll());
}

/** Start for the signed-in account. Safe to call on every render. */
export function startAdminNotifications() {
  if (started || typeof window === 'undefined') return;
  const id = adminIdFromToken(getAdminToken() || '');
  if (!id) return;
  started = true;
  adminId = id;
  emit({ running: true });
  syncPrefs();
  syncFromStore();

  window.addEventListener('storage', onStorage);
  window.addEventListener(ADMIN_WRITE_EVENT, onAdminWrite);
  document.addEventListener('pointerdown', unlockAudio, true);
  document.addEventListener('keydown', unlockAudio, true);
  if ('BroadcastChannel' in window) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = onChannelMessage;
  }

  if (navigator.locks?.request) {
    lockAbort = new AbortController();
    navigator.locks
      .request(LOCK_NAME, { signal: lockAbort.signal }, () => new Promise((resolve) => {
        // Held until this tab stops or closes; then the next tab takes over.
        releaseLock = resolve;
        becomePoller();
      }))
      .catch(() => {});
  } else {
    // No Web Locks (an http:// page): every tab polls. The shared seen list
    // keeps them from announcing the same row twice.
    becomePoller();
  }
}

/** Stop polling in this tab and clear what it shows. Called on sign-out. */
export function stopAdminNotifications() {
  if (!started) return;
  started = false;
  isPoller = false;
  pollAgain = false;
  stopTicker?.();
  stopTicker = null;
  releaseLock?.();
  releaseLock = null;
  lockAbort?.abort();
  lockAbort = null;
  channel?.close();
  channel = null;
  pendingAcks.forEach((timer) => clearTimeout(timer));
  pendingAcks.clear();
  window.removeEventListener('storage', onStorage);
  window.removeEventListener(ADMIN_WRITE_EVENT, onAdminWrite);
  document.removeEventListener('pointerdown', unlockAudio, true);
  document.removeEventListener('keydown', unlockAudio, true);
  adminId = null;
  nextMode = {};
  lastSynced = '';
  state = EMPTY;
  listeners.forEach((listener) => listener());
}
