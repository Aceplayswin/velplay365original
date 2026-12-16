'use client';

// The top bar's bell: unread count, the recent list, sound and desktop-alert
// settings, and the popups for new items. The polling and cross-tab work is in
// services/adminNotifications.js; this file only shows its state.

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Bell,
  BellRing,
  CheckCheck,
  Clock,
  FileUser,
  Layers,
  Monitor,
  MonitorOff,
  Trash2,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  NOTIFICATION_KINDS,
  clearNotifications,
  describe,
  disableDesktop,
  dismissPopup,
  enableDesktop,
  markAllRead,
  markRead,
  registerNavigator,
  setMuted,
  startAdminNotifications,
  syncPrefs,
  useAdminNotifications,
} from '@/services/adminNotifications';

const KIND_STYLE = {
  deposit: { icon: ArrowDownToLine, tone: 'bg-emerald-500/15 text-emerald-400' },
  withdrawal: { icon: ArrowUpFromLine, tone: 'bg-amber-500/15 text-amber-400' },
  agent_application: { icon: FileUser, tone: 'bg-indigo-500/15 text-indigo-300' },
  affiliate_application: { icon: UserPlus, tone: 'bg-sky-500/15 text-sky-400' },
  summary: { icon: Clock, tone: 'bg-slate-700/60 text-slate-300' },
  many: { icon: Layers, tone: 'bg-indigo-500/15 text-indigo-300' },
};

const styleFor = (kind) => KIND_STYLE[kind] ?? KIND_STYLE.many;

function ago(iso, now) {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 45) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

// Same stamp as the rest of the console (fmtDate): full, and pinned to IST.
function stamp(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

/* --------------------------------- Bell ----------------------------------- */

export default function NotificationBell() {
  const router = useRouter();
  const { list, unread, popups, muted, desktop } = useAdminNotifications();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const ref = useRef(null);

  useEffect(() => {
    startAdminNotifications();
  }, []);

  useEffect(() => registerNavigator((href) => router.push(href)), [router]);

  useEffect(() => {
    if (!open) return undefined;
    // The browser's permission may have changed in its settings meanwhile.
    syncPrefs();
    setNow(Date.now());
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      clearInterval(tick);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const go = (key, href) => {
    if (key) markRead(key);
    setOpen(false);
    if (href) router.push(href);
  };

  const openPopup = (popup) => {
    dismissPopup(popup.id);
    // A batch or a summary has no single page: show the list instead.
    if (popup.href) go(popup.key, popup.href);
    else setOpen(true);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        title="Notifications"
        className="relative grid h-9 w-9 place-items-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
      >
        {unread ? <BellRing className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
        {unread > 0 && (
          <span className="absolute -right-1.5 -top-1.5 grid h-5 min-w-[1.25rem] place-items-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-slate-950">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          // Phones: full width under the top bar (the account chip sits to the
          // bell's right, so a panel anchored to the bell would run off-screen).
          className="fixed inset-x-4 top-[4.5rem] z-50 flex max-h-[min(34rem,calc(100vh-5rem))] flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[23rem]"
        >
          <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-3">
            <h2 className="text-sm font-semibold text-white">Notifications</h2>
            {unread > 0 && (
              <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-semibold text-indigo-300">
                {unread} new
              </span>
            )}
            <div className="ml-auto flex items-center gap-1">
              <HeaderButton label="Mark all as read" onClick={markAllRead} disabled={!unread}>
                <CheckCheck className="h-4 w-4" />
              </HeaderButton>
              <HeaderButton label="Clear all" onClick={clearNotifications} disabled={!list.length}>
                <Trash2 className="h-4 w-4" />
              </HeaderButton>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <Bell className="mx-auto h-6 w-6 text-slate-600" />
                <p className="mt-3 text-sm font-medium text-slate-300">You&apos;re all caught up</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  New deposits, withdrawals and agent and affiliate applications appear here while
                  the console is open.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-800/80">
                {list.map((entry) =>
                  entry.kind === 'summary' ? (
                    <SummaryEntry key={entry.key} entry={entry} now={now} onGo={go} />
                  ) : (
                    <Entry key={entry.key} entry={entry} now={now} onGo={go} />
                  ),
                )}
              </ul>
            )}
          </div>

          <div className="space-y-0.5 border-t border-slate-800 p-2">
            <SettingRow
              icon={muted ? VolumeX : Volume2}
              label="Sound"
              hint={muted ? 'Muted' : 'A chime for each new item'}
            >
              <Switch label="Sound" checked={!muted} onChange={(on) => setMuted(!on)} />
            </SettingRow>
            <DesktopSetting desktop={desktop} />
          </div>
        </div>
      )}

      <PopupStack popups={popups} onOpen={openPopup} />
    </div>
  );
}

/* -------------------------------- Entries --------------------------------- */

function Entry({ entry, now, onGo }) {
  const { icon: Icon, tone } = styleFor(entry.kind);
  const text = describe(entry);
  return (
    <li>
      <button
        type="button"
        onClick={() => onGo(entry.key, text.href)}
        className={`flex w-full gap-3 px-4 py-3 text-left transition hover:bg-slate-800/60 ${entry.read ? '' : 'bg-indigo-500/[0.05]'
          }`}
      >
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${tone}`}>
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span
              className={`truncate text-sm ${entry.read ? 'font-medium text-slate-300' : 'font-semibold text-white'
                }`}
            >
              {text.title}
            </span>
            {!entry.read && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400">
                <span className="sr-only">Unread</span>
              </span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-xs text-slate-400">{text.body}</span>
          <span className="mt-1 block text-[11px] text-slate-500" title={stamp(entry.at)}>
            {ago(entry.at, now)}
          </span>
        </span>
      </button>
    </li>
  );
}

// What came in while the console was closed: one count per kind, each a link.
function SummaryEntry({ entry, now, onGo }) {
  const { icon: Icon, tone } = styleFor('summary');
  const kinds = Object.keys(NOTIFICATION_KINDS).filter((kind) => entry.counts?.[kind] > 0);
  return (
    <li className={`flex gap-3 px-4 py-3 ${entry.read ? '' : 'bg-indigo-500/[0.05]'}`}>
      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${tone}`}>
        <Icon className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className={`text-sm ${entry.read ? 'font-medium text-slate-300' : 'font-semibold text-white'}`}>
          While you were away
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {kinds.map((kind) => {
            const meta = NOTIFICATION_KINDS[kind];
            const n = entry.counts[kind];
            return (
              <button
                key={kind}
                type="button"
                onClick={() => onGo(entry.key, meta.href)}
                className="rounded-md border border-slate-700 bg-slate-800/60 px-2 py-1 text-xs font-medium text-slate-200 transition hover:border-indigo-500/50 hover:text-white"
              >
                {n} {n === 1 ? meta.singular : meta.plural}
              </button>
            );
          })}
        </div>
        <span className="mt-1.5 block text-[11px] text-slate-500" title={stamp(entry.at)}>
          {ago(entry.at, now)}
        </span>
      </div>
    </li>
  );
}

/* -------------------------------- Settings -------------------------------- */

function HeaderButton({ label, onClick, disabled, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="grid h-8 w-8 place-items-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function SettingRow({ icon: Icon, label, hint, children }) {
  return (
    <div className="flex items-center gap-3 rounded-lg px-2 py-2">
      <Icon className="h-4 w-4 shrink-0 text-slate-400" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-slate-200">{label}</p>
        <p className="text-[11px] leading-snug text-slate-500">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function Switch({ label, checked, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full transition ${checked ? 'bg-indigo-600' : 'bg-slate-700'}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${checked ? 'left-[1.125rem]' : 'left-0.5'
          }`}
      />
    </button>
  );
}

function DesktopSetting({ desktop }) {
  if (desktop === 'unsupported') {
    return (
      <SettingRow
        icon={MonitorOff}
        label="Desktop alerts"
        hint="Not available here. They need a secure (https://) console and a browser that supports them."
      />
    );
  }
  if (desktop === 'denied') {
    return (
      <SettingRow
        icon={MonitorOff}
        label="Desktop alerts blocked"
        hint="Allow notifications for this site in the browser's site settings, then turn them on here."
      />
    );
  }
  return (
    <SettingRow
      icon={Monitor}
      label="Desktop alerts"
      hint={
        desktop === 'on'
          ? 'Shown when the console tab is not in front'
          : 'Get an alert from your computer while you work in another tab'
      }
    >
      <Switch
        label="Desktop alerts"
        checked={desktop === 'on'}
        onChange={(on) => (on ? enableDesktop() : disableDesktop())}
      />
    </SettingRow>
  );
}

/* --------------------------------- Popups --------------------------------- */

function PopupStack({ popups, onOpen }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  // The live region stays mounted so screen readers announce what lands in it.
  return createPortal(
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
    >
      {popups.map((popup) => {
        const { icon: Icon, tone } = styleFor(popup.kind);
        return (
          <div
            key={popup.id}
            className="pointer-events-auto flex animate-fade-up gap-3 rounded-xl border border-slate-700 bg-slate-900/95 p-3 shadow-2xl backdrop-blur"
          >
            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${tone}`}>
              <Icon className="h-4 w-4" />
            </span>
            <button type="button" onClick={() => onOpen(popup)} className="min-w-0 flex-1 text-left">
              <p className="text-sm font-semibold text-white">{popup.title}</p>
              {popup.body && <p className="mt-0.5 line-clamp-2 text-xs text-slate-400">{popup.body}</p>}
              <p className="mt-1 text-[11px] font-medium text-indigo-300">
                {popup.href ? 'Open' : 'View notifications'}
              </p>
            </button>
            <button
              type="button"
              onClick={() => dismissPopup(popup.id)}
              aria-label="Dismiss"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-slate-500 transition hover:bg-slate-800 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
