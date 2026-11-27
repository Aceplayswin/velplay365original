
'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { useAffiliate } from '../../../context/AffiliateContext';
import { confirmDialog } from '../../../lib/toast';
import { useBranding } from '../../../hooks/useBranding';

import {
  LayoutDashboard,
  Link2,
  Users,
  GitBranch,
  TrendingUp,
  Wallet,
  BarChart2,
  Settings,
  LogOut,
  ChevronRight,
  Gamepad2,
  X
} from 'lucide-react';

const NAV = [
  { label: 'Dashboard', icon: LayoutDashboard, href: '/dashboard' },
  { label: 'Links & Creatives', icon: Link2, href: '/links' },
  { label: 'Referrals', icon: Users, href: '/referrals' },
  {
    label: 'Player Activity',
    icon: Gamepad2,
    href: '/player-activity',
    feature: 'player_bets'
  },
  { label: 'Sub-Affiliates', icon: GitBranch, href: '/network' },
  { label: 'Earnings', icon: TrendingUp, href: '/finance/earnings' },
  { label: 'Payouts', icon: Wallet, href: '/finance/payouts' },
  { label: 'Reports', icon: BarChart2, href: '/reports' },
  { label: 'Profile & Settings', icon: Settings, href: '/settings/profile' }
];

export default function Sidebar({
  mobileMenuOpen = false,
  onClose = () => {}
}) {
  const pathname = usePathname();

  const { me, unread, logout, features } = useAffiliate();

  const {
    product_name: productName,
    logo_url: logoUrl
  } = useBranding();

  const handleLogout = async () => {
    const ok = await confirmDialog({
      title: 'Sign out?',
      text: 'You will need to sign in again to reach your partner console.',
      confirmText: 'Sign out'
    });

    if (ok) {
      onClose();
      logout();
    }
  };

  const initial = (me?.name || '?')
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <aside
      className={`
        fixed inset-y-0 left-0 z-50
        w-64 max-w-[85vw] h-dvh shrink-0
        flex flex-col
        border-r border-slate-200 dark:border-slate-800
        bg-white dark:bg-slate-900
        shadow-xl md:shadow-none
        overflow-y-auto
        transition-transform duration-300 ease-in-out
        ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'}
        md:static md:translate-x-0 md:w-64 md:max-w-none md:h-screen
      `}
    >

      {/* Logo section */}
      <div className="h-16 min-h-16 flex items-center justify-between px-5 border-b border-slate-200 dark:border-slate-800 shrink-0">

        <Link
          href="/dashboard"
          onClick={onClose}
          className="flex min-w-0 items-center space-x-2.5"
        >
          <img
            src={logoUrl || '/logo/image.png'}
            alt={productName || 'Logo'}
            className="h-7 max-w-12 w-auto object-contain"
          />

          <div className="min-w-0">
            <span className="block truncate text-base font-black font-display text-slate-900 dark:text-slate-100 tracking-tight">
              {productName}
            </span>

            <span className="text-[9px] font-bold text-brand-600 uppercase tracking-[0.15em] block -mt-0.5">
              Affiliate
            </span>
          </div>
        </Link>

        {/* Close button only on mobile */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close sidebar"
          className="md:hidden flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="h-5 w-5" />
        </button>

      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 py-4 space-y-1">

        {NAV
          .filter((item) => !item.feature || features?.[item.feature])
          .map(({ label, icon: Icon, href, badgeKey }) => {

            const badge = badgeKey === 'unread' ? unread : null;

            const active =
              pathname === href ||
              pathname?.startsWith(href + '/');

            return (
              <Link
                key={href}
                href={href}
                onClick={onClose}
                className={`
                  group flex items-center justify-between
                  min-h-11 px-3 py-2.5 rounded-xl
                  text-sm font-medium transition-all
                  ${
                    active
                      ? 'bg-brand-500/10 text-brand-700 dark:text-brand-400 border-l-2 border-brand-500 pl-[10px]'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                  }
                `}
              >

                <span className="flex min-w-0 items-center space-x-3">
                  <Icon
                    className={`
                      w-4 h-4 shrink-0
                      ${
                        active
                          ? 'text-brand-600'
                          : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-400'
                      }
                    `}
                  />

                  <span className="truncate">{label}</span>
                </span>

                {badge ? (
                  <span className="text-[10px] font-bold bg-brand-500 text-black rounded-full min-w-4 h-4 px-1 flex items-center justify-center">
                    {badge}
                  </span>
                ) : active ? (
                  <ChevronRight className="w-3.5 h-3.5 text-brand-400 shrink-0" />
                ) : null}

              </Link>
            );
          })}

      </nav>

      {/* User information and logout */}
      <div className="px-3 py-4 border-t border-slate-200 dark:border-slate-800 shrink-0">

        <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors">

          <div className="flex min-w-0 items-center space-x-2.5">

            <div className="w-8 h-8 shrink-0 rounded-full bg-gradient-to-br from-brand-400 to-brand-600 flex items-center justify-center text-black font-bold text-xs shadow-sm">
              {initial}
            </div>

            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {me?.name ?? 'Loading…'}
              </p>

              <p className="truncate text-[10px] text-slate-400 dark:text-slate-500">
                {me?.code ?? '—'}
              </p>
            </div>

          </div>

          <button
            type="button"
            onClick={handleLogout}
            title="Log out"
            aria-label="Log out"
            className="shrink-0 w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>

        </div>

      </div>

    </aside>
  );
}
