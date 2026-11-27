'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, CheckCheck, ChevronDown, Loader2, LogOut, Settings } from 'lucide-react';
import { useAffiliate } from '../../context/AffiliateContext';
import { affiliateApi } from '../../services/affiliateApi';
import { confirmDialog } from '../../lib/toast';
import { relativeTime } from '../../lib/format';

function useOutsideClose(open, setOpen) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);
  return ref;
}

/** Bell with a dropdown of the latest notifications. The full page stays at /notifications. */
export function NotificationBell() {
  const { unread, refreshUnread, refreshSeconds } = useAffiliate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const ref = useOutsideClose(open, setOpen);

  const load = async () => {
    try {
      const res = await affiliateApi('/api/v1/affiliate/notifications?limit=6');
      setItems(res.records ?? []);
    } catch {
      setItems([]);
    }
  };

  useEffect(() => {
    if (open) load();
  }, [open]);

  const markAll = async () => {
    await affiliateApi('/api/v1/affiliate/notifications/read-all', { method: 'POST' }).catch(() => {});
    refreshUnread();
    load();
  };

  const openItem = async (item) => {
    if (!item.is_read) {
      await affiliateApi(`/api/v1/affiliate/notifications/${item.id}/read`, {
        method: 'POST', body: JSON.stringify({ isRead: true }),
      }).catch(() => {});
      refreshUnread();
      setItems((prev) => prev?.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)));
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={unread ? `${unread} unread notification${unread === 1 ? '' : 's'}` : 'Notifications'}
        className="relative w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full border border-white bg-brand-500 px-1 text-[9px] font-bold text-slate-900 dark:border-slate-900">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3 dark:border-slate-800">
            <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
              Notifications {unread > 0 && <span className="ml-1 rounded-full bg-brand-500/15 px-1.5 text-[10px] text-brand-700 dark:text-brand-400">{unread} new</span>}
            </span>
            <button type="button" onClick={markAll} className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-600 hover:underline">
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </button>
          </div>
          <div className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
            {items === null && (
              <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-brand-500" /></div>
            )}
            {items?.length === 0 && (
              <p className="px-4 py-8 text-center text-xs text-slate-400">No notifications yet.</p>
            )}
            {items?.map((n) => (
              <button
                type="button"
                key={n.id}
                onClick={() => openItem(n)}
                className={`block w-full px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 ${n.is_read ? '' : 'bg-brand-500/5'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">{n.title}</span>
                  <span className="shrink-0 text-[10px] text-slate-400">{relativeTime(n.created_at)}</span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">{n.message}</p>
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between border-t border-slate-100 px-4 py-2.5 text-[10px] text-slate-400 dark:border-slate-800">
            <span>Live alerts · auto-sync {refreshSeconds}s</span>
            <Link href="/notifications" onClick={() => setOpen(false)} className="font-semibold text-brand-600 hover:underline">
              View all →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

/** Avatar with account shortcuts. */
export function UserMenu() {
  const { me, overview, logout } = useAffiliate();
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, setOpen);
  const initial = (me?.name || '?').trim().charAt(0).toUpperCase();
  const tier = overview?.tier?.label || me?.tier_label;

  const signOut = async () => {
    setOpen(false);
    const ok = await confirmDialog({
      title: 'Sign out?',
      text: 'You will need to sign in again to reach your partner console.',
      confirmText: 'Sign out',
    });
    if (ok) logout();
  };

  const items = [
    { href: '/settings/profile', label: 'Profile & settings', icon: Settings },
  ];

  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center space-x-2 rounded-lg px-1 py-1 hover:bg-slate-100 dark:hover:bg-slate-800">
        <div className="w-8 h-8 rounded-full bg-gradient-to-br from-brand-400 to-brand-600 flex items-center justify-center text-black font-bold text-xs shrink-0 shadow-sm">
          {initial}
        </div>
        <div className="hidden sm:block text-left">
          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{me?.name ?? 'Loading…'}</p>
          <p className="text-[10px] text-slate-400 dark:text-slate-500">{tier ? `${tier} Partner` : 'Partner Account'}</p>
        </div>
        <ChevronDown className="hidden h-3.5 w-3.5 text-slate-400 sm:block" />
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-56 overflow-hidden rounded-2xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-800 dark:bg-slate-900">
          <div className="border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Signed in as</p>
            <p className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">{me?.email || me?.name}</p>
            <p className="font-mono text-[10px] text-slate-400">{me?.code}</p>
          </div>
          {items.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Icon className="h-3.5 w-3.5 text-slate-400" /> {label}
            </Link>
          ))}
          <button
            type="button"
            onClick={signOut}
            className="flex w-full items-center gap-2.5 border-t border-slate-100 px-4 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-slate-800 dark:hover:bg-rose-950/20"
          >
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}
