'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronsUpDown, Handshake, LayoutDashboard, LogOut, UserRound, X } from 'lucide-react';
import { useManager } from '../../../context/ManagerContext';
import { useBranding } from '../../../hooks/useBranding';
import { confirmDialog } from '../../../lib/toast';

const NAV = [
  { label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' },
  { label: 'My affiliates', icon: Handshake, href: '/affiliates' },
];

const menuItem =
  'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900';

/** The signed-in person, with Profile and Sign out in a menu that opens above. */
function AccountMenu() {
  const pathname = usePathname();
  const { me, logout } = useManager();
  const [open, setOpen] = useState(false);
  const root = useRef(null);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (!root.current?.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const signOut = async () => {
    setOpen(false);
    const ok = await confirmDialog({
      title: 'Sign out?',
      text: 'You will need your login ID and password to get back in.',
      confirmText: 'Sign out',
    });
    if (ok) logout();
  };

  return (
    <div ref={root} className="relative shrink-0 border-t border-slate-200 p-2">
      {open && (
        <div
          role="menu"
          className="absolute inset-x-2 bottom-full z-10 mb-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg"
        >
          <Link href="/profile" role="menuitem" onClick={() => setOpen(false)} className={menuItem}>
            <UserRound className="h-4 w-4 shrink-0" />
            Profile
          </Link>
          <div className="my-1 border-t border-slate-100" />
          <button type="button" role="menuitem" onClick={signOut} className={menuItem}>
            <LogOut className="h-4 w-4 shrink-0" />
            Sign out
          </button>
        </div>
      )}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-slate-100 ${
          open ? 'bg-slate-100' : ''
        }`}
      >
        <span
          aria-hidden="true"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-500 font-semibold text-slate-900"
        >
          {me?.name?.charAt(0).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-slate-900">{me?.name ?? '\u00a0'}</span>
          <span className="block truncate text-xs text-slate-500">{me?.login_id ?? '\u00a0'}</span>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>
    </div>
  );
}

export default function Sidebar({ open, onClose }) {
  const pathname = usePathname();
  const { product_name: productName, logo_url: logoUrl } = useBranding();

  return (
    <aside
      className={`fixed inset-y-0 left-0 z-50 flex w-64 max-w-[85vw] shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-200 md:static md:translate-x-0 ${
        open ? 'translate-x-0' : '-translate-x-full'
      }`}
    >
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 px-5">
        <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- white-label logo from any host
            <img src={logoUrl} alt="" className="h-7 max-w-12 object-contain" />
          )}
          <span className="min-w-0">
            {productName && (
              <span className="block truncate font-display font-bold text-slate-900">{productName}</span>
            )}
            <span className="block truncate text-[10px] font-bold uppercase tracking-[0.14em] text-brand-800">
              Affiliate Manager
            </span>
          </span>
        </Link>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close menu"
          className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 md:hidden"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {NAV.map(({ label, icon: Icon, href }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 font-medium transition-colors ${
                active ? 'bg-brand-100 text-slate-900' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {label}
            </Link>
          );
        })}
      </nav>

      <AccountMenu />
    </aside>
  );
}
