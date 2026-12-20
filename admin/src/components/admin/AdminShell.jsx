'use client';

import Link from 'next/link';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  Receipt,
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowRightLeft,
  Gamepad2,
  Building2,
  Shapes,
  Gift,
  Settings,
  Settings2,
  ShieldCheck,
  ShieldAlert,
  Ban,
  Radio,
  Megaphone,
  GalleryHorizontal,
  UserPlus,
  UserCog,
  UserCheck,
  FileUser,
  Handshake,
  HandCoins,
  BadgeCheck,
  Scale,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Search,
  Sparkles,
  Inbox,
  ChevronUp,
  ChevronDown,
  ChevronsUpDown,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Check,
  Loader2,
  AlertTriangle,
  RefreshCw,
  Image as ImageIcon,
  UploadCloud,
  History,
  FileSpreadsheet,
  DatabaseBackup,
  HelpCircle,
  CreditCard,
  Network,
  Wallet,
  ScrollText,
  Share2,
  Circle,
  Hash,
  Info,
  Calendar,
  List,
  CircleDollarSign,
  FileText,
  Trophy,
  TrendingUp,
  TrendingDown,
  FlaskConical,
  Database,
} from 'lucide-react';
import Swal from 'sweetalert2';
import {
  DEMO_BASE,
  adminApi,
  adminUploadImage,
  clearAdminToken,
  getAdminRole,
  getAdminToken,
  isDemoPath,
} from '@/services/adminApi';
import { useBranding } from '@/hooks/useBranding';
import { canView } from '@/components/admin/access';
import NotificationBell from '@/components/admin/NotificationBell';
import {
  NOTIFICATION_MODULES,
  stopAdminNotifications,
  useAdminNotifications,
} from '@/services/adminNotifications';


const NAV_GROUPS = [
  {
    label: 'Overview',
    items: [{ href: '/', label: 'Dashboard', icon: LayoutDashboard, exact: true, module: 'dashboard' }],
  },
  {
    label: 'Players',
    items: [
      { href: '/users', label: 'Users', icon: Users, module: 'users' },
      { href: '/players/online', label: 'Players Online', icon: Radio, module: 'players_online' },
      { href: '/bet-history', label: 'Bet History', icon: History, module: 'bet_history' },
      { href: '/players/blocked-ip', label: 'Blocked IP', icon: Ban, module: 'blocked_ip' },

    ],
  },
  {
    label: 'Finance',
    items: [
      { href: '/transactions', label: 'Transactions', icon: ArrowRightLeft, module: 'transactions' },
      { href: '/deposits', label: 'Deposits', icon: ArrowDownToLine, module: 'deposits', counter: 'deposit' },
      { href: '/withdrawals', label: 'Withdrawals', icon: ArrowUpFromLine, module: 'withdrawals', counter: 'withdrawal' },
      { href: '/bonuses', label: 'Bonuses', icon: Gift, module: 'bonuses' },
    ],
  },
  {
    label: 'Affiliates',
    items: [
      { href: '/affiliates/applications', label: 'Applications', icon: UserPlus, module: 'affiliate_applications', counter: 'affiliate_application' },
      { href: '/affiliates', label: 'Affiliate List', icon: Handshake, exact: true, module: 'affiliates' },
      { href: '/affiliates/managers', label: 'Affiliate Managers', icon: UserCog, module: 'affiliate_managers' },
      { href: '/affiliates/player-assignment', label: 'Player Assignment', icon: UserCheck, module: 'affiliate_player_assignment' },
      { href: '/affiliates/payouts', label: 'Payout Approvals', icon: HandCoins, module: 'affiliate_payouts' },
      { href: '/affiliates/commissions', label: 'Commission Approvals', icon: BadgeCheck, module: 'affiliate_commissions' },
      { href: '/affiliates/verification', label: 'Commission Verification', icon: Scale, module: 'affiliate_commission_verification' },
      { href: '/affiliates/settings', label: 'Global Settings', icon: SlidersHorizontal, module: 'affiliate_settings' },
      { href: '/affiliates/audit', label: 'Fraud/Audit', icon: ShieldAlert, module: 'affiliate_audit' },
    ],
  },
  {
    label: 'Agents',
    items: [
      { href: '/agents/applications', label: 'Applications', icon: FileUser, module: 'agent_applications', counter: 'agent_application' },
      { href: '/agents', label: 'Agent List', icon: Network, exact: true, module: 'agents' },
      { href: '/agents/credit', label: 'Credit & Settlement', icon: Wallet, module: 'agent_credit' },
      { href: '/agents/settings', label: 'Global Settings', icon: Settings2, module: 'agent_settings' },
      { href: '/agents/audit', label: 'Audit Log', icon: ScrollText, module: 'agent_audit' },
    ],
  },
  {
    label: 'Catalog',
    items: [
      { href: '/providers', label: 'Providers', icon: Building2, module: 'providers' },
      { href: '/categories', label: 'Category', icon: Shapes, module: 'categories' },
      { href: '/games', label: 'Games', icon: Gamepad2, module: ['games', 'game_sort'] },
    ],
  },
  {
    label: 'Cashier',
    items: [
      { href: '/cashier/methods', label: 'Payment Methods', icon: CreditCard, module: 'cashier' },
    ],
  },
  {
    label: 'Content',
    items: [
      { href: '/banners', label: 'Banners', icon: GalleryHorizontal, module: 'banners' },
      { href: '/promotions', label: 'Promotions', icon: Megaphone, module: 'promotions' },
      { href: '/faqs', label: 'FAQs', icon: HelpCircle, module: 'faqs' },
      { href: '/social-links', label: 'Social Links', icon: Share2, module: 'social_links' },
    ],
  },


  {
    label: 'System',
    items: [
      { href: '/reports', label: 'Reports', icon: FileSpreadsheet, module: 'reports' },
      { href: '/database', label: 'Database', icon: Database, module: 'database' },
      { href: '/backups', label: 'Backups', icon: DatabaseBackup, module: 'backups' },
    ],
  },
];

// Pages under /demo answer from the demo database (adminApi sends
// X-Data-Env: demo there). Only what concerns demo players is offered: their
// accounts, money and play. Catalog, content and settings are copied from live
// and edited in the live console.
const DEMO_NAV_GROUPS = [
  {
    label: 'Demo',
    items: [
      { href: `${DEMO_BASE}/dashboard`, label: 'Dashboard', icon: LayoutDashboard, module: 'demo' },
    ],
  },
  {
    label: 'Demo Players',
    items: [
      { href: `${DEMO_BASE}/users`, label: 'Users', icon: Users, module: 'demo' },
      { href: `${DEMO_BASE}/players/online`, label: 'Players Online', icon: Radio, module: 'demo' },
      { href: `${DEMO_BASE}/bet-history`, label: 'Bet History', icon: History, module: 'demo' },
    ],
  },
  {
    label: 'Demo Finance',
    items: [
      { href: `${DEMO_BASE}/transactions`, label: 'Transactions', icon: ArrowRightLeft, module: 'demo' },
      { href: `${DEMO_BASE}/deposits`, label: 'Deposits', icon: ArrowDownToLine, module: 'demo' },
      { href: `${DEMO_BASE}/withdrawals`, label: 'Withdrawals', icon: ArrowUpFromLine, module: 'demo' },
      { href: `${DEMO_BASE}/bonuses`, label: 'Bonuses', icon: Gift, module: 'demo' },
    ],
  },
  {
    label: 'Demo Data',
    items: [
      { href: `${DEMO_BASE}/reports`, label: 'Reports', icon: FileSpreadsheet, module: 'demo' },
      { href: `${DEMO_BASE}/database`, label: 'Database', icon: Database, module: 'demo' },
    ],
  },
];

function navGroupsFor(pathname) {
  return isDemoPath(pathname) ? DEMO_NAV_GROUPS : NAV_GROUPS;
}

function navItemMatches(item, pathname) {
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

/** The nav entry for this path, longest href first so /games/sort-order wins over /games. */
function navItemForPath(pathname) {
  const items = navGroupsFor(pathname).flatMap((group) => group.items);
  return [...items]
    .sort((a, b) => b.href.length - a.href.length)
    .find((item) => navItemMatches(item, pathname));
}

/* ----------------------------- Feedback helpers ---------------------------- */

const SWAL_THEME = {
  confirmButtonColor: '#6366F1',
  cancelButtonColor: '#1e293b',
};

const toastMixin = () =>
  Swal.mixin({
    toast: true,
    position: 'top-end',
    showConfirmButton: false,
    timer: 2600,
    timerProgressBar: true,
    ...SWAL_THEME,
  });

export const toast = {
  success: (title) => toastMixin().fire({ icon: 'success', title }),
  error: (title) => toastMixin().fire({ icon: 'error', title }),
  info: (title) => toastMixin().fire({ icon: 'info', title }),
};

export async function confirmDialog({
  title = 'Are you sure?',
  text = '',
  confirmText = 'Confirm',
  icon = 'warning',
  danger = false,
} = {}) {
  const res = await Swal.fire({
    title,
    text,
    icon,
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: 'Cancel',
    ...SWAL_THEME,
    confirmButtonColor: danger ? '#e11d48' : '#6366F1',
  });
  return res.isConfirmed;
}

/* --------------------------------- Shell ---------------------------------- */

// Is the element wholly inside its scroll container? A link that is merely
// clipped at the edge still counts as off-screen for the operator.
function isFullyVisible(el, container) {
  const item = el.getBoundingClientRect();
  const box = container.getBoundingClientRect();
  return item.top >= box.top && item.bottom <= box.bottom;
}

// How many items a page still has to act on, shown as a pill on its link.
function NavCount({ count, collapsed }) {
  if (!(count > 0)) return null;
  // Expanded: at the end of the row. Collapsed: on the icon's top-right corner.
  const place = collapsed
    ? 'absolute left-1/2 top-0.5 ml-1 h-4 min-w-[1rem] px-1 text-[9px] ring-2 ring-slate-900'
    : 'ml-auto h-5 min-w-[1.25rem] px-1.5 text-[11px]';
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full bg-rose-500 font-bold leading-none text-white ${place}`}
    >
      {count > 99 ? '99+' : count}
      <span className="sr-only"> pending</span>
    </span>
  );
}

function NavLink({ href, label, icon: Icon, exact, onNavigate, collapsed = false, demo = false, count = 0 }) {
  const pathname = usePathname();
  const active = exact ? pathname === href : pathname.startsWith(href);
  // Amber instead of indigo in the Demo section, so the two consoles never
  // look alike.
  const activeLink = demo ? 'bg-amber-500/10 text-white' : 'bg-indigo-500/10 text-white';
  const activeBar = demo ? 'bg-amber-400' : 'bg-indigo-400';
  const activeIcon = demo ? 'text-amber-400' : 'text-indigo-400';
  // With the rail collapsed the label lives in a hover tooltip. The nav scrolls,
  // which clips anything poking out sideways, so the tooltip is portalled to
  // <body> and pinned beside the icon instead.
  const [tip, setTip] = useState(null);
  const showTip = (e) => {
    if (!collapsed) return;
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ top: r.top + r.height / 2, left: r.right + 10 });
  };
  const hideTip = () => setTip(null);
  return (
    <>
      <Link
        href={href}
        onClick={onNavigate}
        onMouseEnter={showTip}
        onMouseLeave={hideTip}
        onFocus={showTip}
        onBlur={hideTip}
        data-active={active ? 'true' : undefined}
        className={`group relative flex items-center rounded-lg py-2 text-sm font-medium transition ${collapsed ? 'justify-center px-0' : 'gap-3 px-3'
          } ${active
            ? activeLink
            : 'text-slate-400 hover:bg-slate-800/70 hover:text-white'
          }`}
      >
        {active && (
          <span className={`absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full ${activeBar}`} />
        )}
        <Icon
          className={`h-[18px] w-[18px] shrink-0 transition ${active ? activeIcon : 'text-slate-500 group-hover:text-slate-300'
            }`}
        />
        <span className={collapsed ? 'sr-only' : 'truncate'}>{label}</span>
        <NavCount count={count} collapsed={collapsed} />
      </Link>
      {collapsed && tip &&
        createPortal(
          <span
            role="tooltip"
            style={{ top: tip.top, left: tip.left }}
            className="pointer-events-none fixed z-[80] -translate-y-1/2 whitespace-nowrap rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-white shadow-lg shadow-black/40"
          >
            {label}
            {count > 0 && <span className="font-medium text-rose-300"> · {count} pending</span>}
          </span>,
          document.body,
        )}
    </>
  );
}

// Each admin page renders its own <AdminShell>, so every navigation unmounts and
// remounts the sidebar — which would otherwise drop its scroll position and jump
// back to the top, hiding the item the operator just clicked. Remembering the
// offset at module scope (not state) survives those remounts within the session;
// sessionStorage carries it across a full page refresh.
const NAV_SCROLL_KEY = 'adminNavScroll';

function readNavScroll() {
  if (typeof window === 'undefined') return 0;
  try {
    return Number(window.sessionStorage.getItem(NAV_SCROLL_KEY)) || 0;
  } catch {
    return 0;
  }
}

// Collapsed (icon-only) rail on desktop. A preference rather than session state,
// so it lives in localStorage and survives restarts as well as the remount every
// navigation causes. The rail starts collapsed; it only opens for an operator
// who has expanded it ('0' stored) and stays that way until they collapse it.
const NAV_COLLAPSED_KEY = 'adminNavCollapsed';

function readNavCollapsed() {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(NAV_COLLAPSED_KEY) !== '0';
  } catch {
    return true;
  }
}

function SidebarContent({ onNavigate, access, collapsed = false }) {
  const branding = useBranding();
  const brandName = branding.product_name;
  const navRef = useRef(null);
  const pathname = usePathname();

  // Restore before paint so the sidebar never flashes at the top, then make sure
  // the active link is actually on screen — on a deep link or a hard refresh
  // there is no saved offset yet, and the current page may sit far down the list.
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    nav.scrollTop = readNavScroll();
    const active = nav.querySelector('[data-active="true"]');
    if (active && !isFullyVisible(active, nav)) {
      active.scrollIntoView({ block: 'center' });
    }
  }, [pathname]);

  // Persist as the operator scrolls, so the position is already saved by the time
  // a click tears this component down.
  const rememberScroll = useCallback((e) => {
    try {
      window.sessionStorage.setItem(NAV_SCROLL_KEY, String(e.currentTarget.scrollTop));
    } catch {
      // Private mode / storage disabled — the in-session position still works.
    }
  }, []);

  const demo = isDemoPath(pathname);
  // Pending counts are live data, so the Demo section's links carry none.
  const { pending } = useAdminNotifications();
  const countFor = (item) => (!demo && item.counter ? pending?.[item.counter] ?? 0 : 0);
  const groups = navGroupsFor(pathname).map((group) => ({
    ...group,
    items: group.items.filter((item) => canView(access, item.module)),
  })).filter((group) => group.items.length);

  return (
    <>
      <Link
        href={demo ? `${DEMO_BASE}/dashboard` : '/'}
        onClick={onNavigate}
        title={collapsed ? brandName : undefined}
        className={`flex h-16 shrink-0 items-center border-b border-slate-800 ${collapsed ? 'justify-center px-0' : 'gap-2.5 px-4'
          }`}
      >
        {branding.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={branding.logo_url} alt={brandName} className="h-7 w-7 shrink-0 rounded-md object-contain" />
        ) : (
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-indigo-600">
            <Sparkles className="h-4 w-4 text-white" strokeWidth={2.5} />
          </span>
        )}
        {!collapsed && (
          <span className="min-w-0">
            <span className="block truncate font-display text-sm font-bold leading-none text-white">
              {branding.product_name}
            </span>
            <span
              className={`whitespace-nowrap text-[0.55rem] font-semibold uppercase tracking-[0.16em] ${demo ? 'text-amber-400' : 'text-slate-500'
                }`}
            >
              {demo ? 'Demo Console' : 'Admin Console'}
            </span>
          </span>
        )}
      </Link>

      <nav
        ref={navRef}
        onScroll={rememberScroll}
        className={`flex-1 overflow-y-auto py-5 scrollbar-hide ${collapsed ? 'space-y-3 px-2' : 'space-y-6 px-3'}`}
      >
        {groups.map((group, i) => (
          <div key={group.label}>
            {/* Icon-only rail: a short rule stands in for the group heading. */}
            {collapsed ? (
              i > 0 && <div className="mx-auto mb-3 h-px w-8 bg-slate-800" />
            ) : (
              <p className="whitespace-nowrap px-3 pb-2 text-[0.6rem] font-semibold uppercase tracking-[0.18em] text-slate-600">
                {group.label}
              </p>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink
                  key={item.href}
                  {...item}
                  count={countFor(item)}
                  collapsed={collapsed}
                  demo={demo}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          </div>
        ))}
      </nav>

      {demo && (
        <div className={`shrink-0 border-t border-slate-800 ${collapsed ? 'p-2' : 'p-3'}`}>
          <Link
            href="/"
            onClick={onNavigate}
            title="Back to the live console"
            className={`flex items-center rounded-lg border border-slate-700 py-2 text-xs font-semibold text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white ${collapsed ? 'justify-center px-0' : 'gap-2 px-3'
              }`}
          >
            <ChevronLeft className="h-4 w-4 shrink-0" />
            <span className={collapsed ? 'sr-only' : ''}>Back to live console</span>
          </Link>
        </div>
      )}
    </>
  );
}

/** Live | Demo switch in the top bar. Each side opens that console's home. */
function EnvironmentSwitch({ demo }) {
  const base = 'flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition';
  return (
    <div
      role="group"
      aria-label="Data environment"
      className="hidden items-center rounded-lg border border-slate-700 bg-slate-900 p-0.5 md:flex"
    >
      <Link
        href="/"
        aria-current={!demo ? 'page' : undefined}
        className={`${base} ${!demo ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'}`}
      >
        <Database className="h-3.5 w-3.5" /> Live
      </Link>
      <Link
        href={`${DEMO_BASE}/dashboard`}
        aria-current={demo ? 'page' : undefined}
        className={`${base} ${demo ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'}`}
      >
        <FlaskConical className="h-3.5 w-3.5" /> Demo
      </Link>
    </div>
  );
}

/** Pinned under the top bar on every Demo page. */
function DemoBanner() {
  return (
    <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <FlaskConical className="h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span className="font-bold uppercase tracking-wider text-amber-300">Demo environment</span>
        <span className="text-amber-200/80">
          Separate database: only demo players and their play, money and bonuses. Nothing here
          touches real players, balances or reports.
        </span>
      </div>
    </div>
  );
}

// Account chip in the top bar: opens a menu with Settings and Sign out.
function AccountMenu({ roleLabel, showSettings, onLogout }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item =
    'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition';

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 py-1 pl-1 pr-1.5 transition sm:gap-2 sm:py-1.5 sm:pl-1.5 sm:pr-2.5 hover:border-slate-600 hover:bg-slate-800"
      >
        <span className="grid h-7 w-7 place-items-center rounded-md bg-indigo-600 text-xs font-bold text-white">
          {roleLabel.slice(0, 1).toUpperCase()}
        </span>
        <span className="hidden text-xs font-semibold capitalize text-slate-300 sm:block">
          {roleLabel}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-48 rounded-lg border border-slate-700 bg-slate-900 p-1 shadow-xl"
        >
          {showSettings && (
            <Link
              href="/settings"
              role="menuitem"
              onClick={() => setOpen(false)}
              className={`${item} text-slate-300 hover:bg-slate-800 hover:text-white`}
            >
              <Settings className="h-4 w-4" /> Settings
            </Link>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            className={`${item} text-rose-400 hover:bg-rose-500/10`}
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

// The signed-in account's access profile, kept across the remount every
// navigation causes. Without it each page change re-requested
// /access/me and, until the answer came back, showed a restricted operator
// every sidebar item. Keyed by token, so another sign-in never sees it. It
// only shapes the sidebar: the API enforces every permission on its own.
const ACCESS_FRESH_MS = 30_000;
let accessCache = null; // { token, value, at }

function cachedAccess(token) {
  return token && accessCache?.token === token ? accessCache : null;
}

export function AdminShell({ children, title, subtitle, actions }) {
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  const [role, setRole] = useState('');
  const [access, setAccess] = useState(() =>
    typeof window === 'undefined' ? null : cachedAccess(getAdminToken())?.value ?? null,
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readNavCollapsed);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(NAV_COLLAPSED_KEY, next ? '1' : '0');
    } catch {
      // Storage disabled — the toggle still works until the next page load.
    }
  };

  useEffect(() => {
    const token = getAdminToken();
    if (!token) {
      router.replace('/login');
      return undefined;
    }
    setRole(getAdminRole() || 'admin');
    setReady(true);
    const cached = cachedAccess(token);
    if (cached) {
      setAccess(cached.value);
      if (Date.now() - cached.at < ACCESS_FRESH_MS) return undefined;
    }
    let cancelled = false;
    adminApi('/api/v1/admin/access/me')
      .then((res) => {
        accessCache = { token, value: res, at: Date.now() };
        if (!cancelled) setAccess(res);
      })
      .catch(() => {
        // A missing profile must not hide the console. Full access until it
        // loads, unless an earlier answer is already on screen.
        if (!cancelled && !cached) setAccess({ unrestricted: true, permissions: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [router, pathname]);

  const logout = async () => {
    const ok = await confirmDialog({
      title: 'Sign out?',
      text: 'You will need to log in again to access the console.',
      confirmText: 'Sign out',
    });
    if (!ok) return;
    stopAdminNotifications();
    clearAdminToken();
    router.push('/login');
  };

  // Notifications are for roles that can open at least one of their pages.
  // Until the role loads (access is null) that is everyone.
  const notify = canView(access, NOTIFICATION_MODULES);
  useEffect(() => {
    if (!notify) stopAdminNotifications();
  }, [notify]);

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950">
        <Loader2 className="h-7 w-7 animate-spin text-indigo-400" />
      </div>
    );
  }

  const roleLabel = (access?.role || role || 'admin').replace(/_/g, ' ');
  const pageItem = navItemForPath(pathname);
  const pageBlocked = pageItem ? !canView(access, pageItem.module) : false;
  const demo = isDemoPath(pathname);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200">
      {/* Desktop sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 hidden flex-col overflow-hidden border-r border-slate-800 bg-slate-900 transition-[width] duration-200 lg:flex ${collapsed ? 'w-16' : 'w-60'
          }`}
      >
        <SidebarContent access={access} collapsed={collapsed} />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/70"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-slate-800 bg-slate-900 shadow-2xl shadow-black/60">
            <button
              onClick={() => setMobileOpen(false)}
              aria-label="Close menu"
              className="absolute right-3 top-4 z-10 grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
            <SidebarContent access={access} onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className={`transition-[padding] duration-200 ${collapsed ? 'lg:pl-16' : 'lg:pl-60'}`}>
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex min-h-[3.5rem] flex-wrap items-center gap-x-2 gap-y-2 border-b border-slate-800 bg-slate-950/95 px-3 py-2 backdrop-blur sm:min-h-[4rem] sm:gap-x-3 sm:px-6">
          <button
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
          <button
            onClick={toggleCollapsed}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!collapsed}
            className="hidden h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-700 text-slate-300 transition hover:bg-slate-800 hover:text-white lg:grid"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>
          <div className="min-w-[4.5rem] flex-1">
            <h1 className="truncate font-display text-base font-bold text-white sm:text-xl">
              {title}
            </h1>
            {subtitle && <p className="hidden truncate text-xs text-slate-500 sm:block">{subtitle}</p>}
          </div>
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2.5">
            {/* Page actions sit beside the bell on every screen size. Buttons are
                tighter on phones; if a page has more than fit, they scroll in
                place instead of pushing the bell and account menu off screen. */}
            {actions && (
              <div className="scrollbar-hide flex min-w-0 items-center gap-1.5 empty:hidden max-sm:overflow-x-auto sm:gap-2 max-sm:[&_button]:shrink-0 max-sm:[&_button]:whitespace-nowrap max-sm:[&_button]:px-2.5 max-sm:[&_button]:py-1.5 max-sm:[&_button]:text-xs">
                {actions}
              </div>
            )}
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
              {canView(access, 'demo') && <EnvironmentSwitch demo={demo} />}
              {notify && <NotificationBell />}
              <AccountMenu
                roleLabel={roleLabel}
                showSettings={!demo && canView(access, ['access', 'demo'])}
                onLogout={logout}
              />
            </div>
          </div>
        </header>
        {demo && <DemoBanner />}

        {/* Collapsing the rail is a request for room, so the content cap lifts too. */}
        <main
          className="w-full min-w-0 max-w-none animate-fade-up p-3 sm:p-5 lg:p-6"
        >
          {pageBlocked ? (
            <EmptyState
              icon={ShieldCheck}
              title="This page isn't in your role"
              hint="Ask someone with Users & Roles to add it, or switch to a role that includes it."
            />
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}

/* ------------------------------- Primitives -------------------------------- */

export function Card({ children, className = '' }) {
  return (
    <div className={`rounded-xl border border-slate-800 bg-slate-900 ${className}`}>
      {children}
    </div>
  );
}

const ACCENTS = {
  brand: 'bg-indigo-500/10 text-indigo-400 ring-indigo-500/20',
  indigo: 'bg-indigo-500/10 text-indigo-400 ring-indigo-500/20',
  emerald: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/20',
  rose: 'bg-rose-500/10 text-rose-400 ring-rose-500/20',
  sky: 'bg-sky-500/10 text-sky-400 ring-sky-500/20',
  amber: 'bg-amber-500/10 text-amber-400 ring-amber-500/20',
};

export function StatCard({ label, value, icon: Icon, accent = 'brand', hint, trend, className = '' }) {
  const a = ACCENTS[accent] ?? ACCENTS.brand;
  return (
    <div className={`group min-w-0 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2.5 transition hover:border-slate-700 sm:px-3.5 sm:py-3 ${className}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            {label}
          </p>
          <p className="mt-1 font-display text-lg font-bold leading-tight tracking-tight text-white">
            {value}
          </p>
          {hint && <p className="mt-0.5 text-[11px] text-slate-500">{hint}</p>}
        </div>
        {Icon && (
          <span
            className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ring-1 ring-inset ${a}`}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
        )}
      </div>
      {trend != null && (
        <p
          className={`mt-2 inline-flex items-center gap-1 text-xs font-semibold ${trend >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
        >
          {trend >= 0 ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          {Math.abs(trend)}% vs prev.
        </p>
      )}
    </div>
  );
}

const BTN_VARIANTS = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-500',
  secondary:
    'border border-slate-700 text-slate-200 hover:border-slate-600 hover:bg-slate-800',
  success: 'bg-emerald-600 text-white hover:bg-emerald-500',
  danger: 'bg-rose-600 text-white hover:bg-rose-500',
  ghost: 'text-indigo-400 hover:bg-indigo-500/10',
};

export function Button({
  variant = 'primary',
  icon: Icon,
  children,
  className = '',
  size = 'md',
  // `busy` swaps the icon for a spinner and disables the button, so a slow
  // mutation cannot be double-submitted. Several pages already passed this
  // prop; without it declared here it was spread onto the DOM node as an
  // unknown attribute and did nothing.
  busy = false,
  disabled,
  ...props
}) {
  const sizes = { sm: 'px-3 py-1.5 text-xs', md: 'px-4 py-2 text-sm', lg: 'px-5 py-2.5 text-sm' };
  return (
    <button
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${BTN_VARIANTS[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : (
        Icon && <Icon className="h-4 w-4" />
      )}
      {children}
    </button>
  );
}

/**
 * Inline failure state with a retry.
 *
 * `useAdminData` has returned an `error` since it was written and no page ever
 * rendered it — a failed list request just showed an empty table, which reads
 * as "no data" rather than "this did not load".
 */
export function ErrorState({ message, onRetry, className = '' }) {
  return (
    <div
      className={`flex flex-col items-center justify-center gap-3 rounded-xl border border-rose-500/30 bg-rose-500/5 px-6 py-10 text-center ${className}`}
    >
      <AlertTriangle className="h-7 w-7 text-rose-400" />
      <div>
        <p className="font-semibold text-slate-200">Could not load this</p>
        <p className="mt-1 text-sm text-slate-400">{message}</p>
      </div>
      {onRetry && (
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

export function Field({ label, children, hint, className = '', required = false }) {
  return (
    <label className={`block ${className}`}>
      {label && (
        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500">
          {label}
          {required && <span className="text-rose-400"> *</span>}
        </span>
      )}
      {children}
      {hint && <span className="mt-1.5 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

const INPUT_CLS =
  'w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-base text-white sm:px-3.5 sm:text-sm placeholder-slate-500 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20';

export function Input({ className = '', ...props }) {
  return <input className={`${INPUT_CLS} ${className}`} {...props} />;
}

export function Textarea({ className = '', ...props }) {
  return <textarea className={`${INPUT_CLS} ${className}`} {...props} />;
}

export function Select({ children, className = '', ...props }) {
  return (
    <select className={`${INPUT_CLS} ${className}`} {...props}>
      {children}
    </select>
  );
}

/**
 * One bordered control holding a From → To date pair, sized to match Input and
 * Select so it lines up in filter bars. Grows to full width on phones.
 */
export function DateRangeInput({
  label,
  from,
  to,
  onFromChange,
  onToChange,
  min,
  max,
  // Optional per-end limits (e.g. From may not pass To).
  fromMax,
  toMin,
  className = '',
}) {
  // Clicking anywhere on a date opens the browser's calendar, not only its
  // small icon. showPicker is missing in older browsers and throws when the
  // page is not focused, so it is optional.
  const openPicker = (e) => {
    try {
      e.currentTarget.showPicker?.();
    } catch {
      /* fall back to the native icon */
    }
  };
  const dateCls =
    'min-w-0 flex-1 cursor-pointer bg-transparent p-0 text-base font-medium leading-5 text-white outline-none [color-scheme:dark] sm:text-sm';
  const half =
    'flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-2.5 transition hover:bg-slate-900/60 sm:min-w-[10.5rem]';
  const tag = 'shrink-0 text-[10px] font-semibold uppercase tracking-wider text-slate-500';
  return (
    <div
      role="group"
      aria-label={label || 'Date range'}
      className={`flex min-w-0 items-stretch overflow-hidden rounded-lg border border-slate-700 bg-slate-950 transition focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 ${className}`}
    >
      {label && (
        <span className="hidden shrink-0 items-center gap-1.5 border-r border-slate-800 bg-slate-900/60 px-3 text-xs font-semibold text-slate-400 sm:flex">
          <Calendar className="h-3.5 w-3.5 text-slate-500" />
          {label}
        </span>
      )}
      <label className={half}>
        <span className={tag}>From</span>
        <input
          type="date"
          aria-label={label ? `${label} from` : 'From date'}
          value={from ?? ''}
          min={min}
          max={fromMax ?? max}
          onChange={onFromChange}
          onClick={openPicker}
          className={dateCls}
        />
      </label>
      <span aria-hidden className="w-px shrink-0 bg-slate-800" />
      <label className={half}>
        <span className={tag}>To</span>
        <input
          type="date"
          aria-label={label ? `${label} to` : 'To date'}
          value={to ?? ''}
          min={toMin ?? min}
          max={max}
          onChange={onToChange}
          onClick={openPicker}
          className={dateCls}
        />
      </label>
    </div>
  );
}

export function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex items-center gap-2.5 text-sm text-slate-300"
    >
      <span
        className={`relative h-6 w-10 rounded-full transition ${checked ? 'bg-indigo-500' : 'bg-slate-700'
          }`}
      >
        <span
          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${checked ? 'left-[1.125rem]' : 'left-0.5'
            }`}
        />
      </span>
      {label}
    </button>
  );
}

const UPLOAD_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.svg';
const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

export function ImageUploadField({ id, label, value, onChange, placeholder = 'https://…' }) {
  const [mode, setMode] = useState('url');
  const [uploading, setUploading] = useState(false);
  const inputId = id || `image-upload-${label?.replace(/\s+/g, '-').toLowerCase() || 'field'}`;

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > UPLOAD_MAX_BYTES) {
      toast.error('File too large (max 5MB)');
      return;
    }
    setUploading(true);
    try {
      const { url } = await adminUploadImage(file);
      onChange(url);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Field label={label}>
      <div className="flex items-center gap-3">
        <span className="grid h-14 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
          {value ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={value} alt="" className="h-full w-full object-cover" />
          ) : (
            <ImageIcon className="h-5 w-5 text-slate-600" />
          )}
        </span>
        <div className="flex-1">
          <div className="mb-1.5 flex gap-1 text-xs">
            <button
              type="button"
              onClick={() => setMode('url')}
              className={`rounded px-2 py-0.5 font-semibold transition ${mode === 'url' ? 'bg-indigo-500/15 text-indigo-300' : 'text-slate-500 hover:text-slate-300'}`}
            >
              Image URL
            </button>
            <button
              type="button"
              onClick={() => setMode('upload')}
              className={`rounded px-2 py-0.5 font-semibold transition ${mode === 'upload' ? 'bg-indigo-500/15 text-indigo-300' : 'text-slate-500 hover:text-slate-300'}`}
            >
              Upload
            </button>
          </div>
          {mode === 'url' ? (
            <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
          ) : (
            <div>
              <label
                htmlFor={inputId}
                className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-400 transition hover:border-indigo-500 hover:text-indigo-300"
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
                {uploading ? 'Uploading…' : 'Choose image…'}
              </label>
              <input
                id={inputId}
                type="file"
                accept={UPLOAD_ACCEPT}
                className="hidden"
                disabled={uploading}
                onChange={handleFile}
              />
            </div>
          )}
        </div>
      </div>
    </Field>
  );
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  size = 'lg',
  leading,
  kicker,
  titleClassName,
  panelClassName,
  headerClassName,
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !mounted) return null;
  const widths = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-6xl', '2xl': 'max-w-[96vw]' };
  const surface = panelClassName || 'border-slate-800 bg-slate-900 shadow-black/60';
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/75 backdrop-blur-sm" onClick={onClose} />
      <div
        className={`relative flex max-h-[92dvh] w-full flex-col sm:max-h-[90vh] ${widths[size]} animate-fade-up rounded-t-2xl border border-b-0 shadow-2xl sm:rounded-xl sm:border-b ${surface}`}
      >
        <div
          className={`relative flex shrink-0 items-center gap-3 border-b px-4 py-3.5 sm:px-5 sm:py-4 ${headerClassName || 'border-slate-800'
            }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            {leading}
            <div className="min-w-0">
              <h3 className={titleClassName || 'font-display text-base font-bold text-white'}>
                {title}
              </h3>
              {subtitle && !kicker && (
                <p className="mt-0.5 truncate text-xs font-normal text-slate-400">{subtitle}</p>
              )}
            </div>
          </div>
          {kicker && (
            <p className="pointer-events-none absolute left-1/2 hidden -translate-x-1/2 text-[10px] font-semibold uppercase tracking-[0.22em] text-slate-500 md:block">
              {kicker}
            </p>
          )}
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white sm:h-8 sm:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">{children}</div>
        {footer && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-slate-800 px-4 py-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-4">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// Right-hand slide-in drawer that houses a table's filters. Opens from the
// Filters button in DataTable's toolbar; "Done" applies (when an onApply is
// wired for server-side pages) and closes, "Clear all" resets.
export function FilterDrawer({ open, onClose, title = 'Filters', subtitle, onClear, onApply, children }) {
  const [mounted, setMounted] = useState(false);
  const [render, setRender] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (open) {
      setRender(true);
      const id = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(id);
    }
    setVisible(false);
    const t = setTimeout(() => setRender(false), 300);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!render || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[70]">
      <div
        className={`absolute inset-0 bg-black/70 transition-opacity duration-200 ${visible ? 'opacity-100' : 'opacity-0'
          }`}
        onClick={onClose}
      />
      <aside
        className={`absolute inset-y-0 right-0 flex w-full max-w-sm flex-col border-l border-slate-800 bg-slate-900 shadow-2xl shadow-black/60 transition-transform duration-300 ease-out ${visible ? 'translate-x-0' : 'translate-x-full'
          }`}
      >
        <div className="flex shrink-0 items-start gap-3 border-b border-slate-800 px-4 py-4 sm:px-5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
            <SlidersHorizontal className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-base font-bold text-white">{title}</h3>
            {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-5">{children}</div>
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-800 px-4 py-4 [padding-bottom:max(1rem,env(safe-area-inset-bottom))] sm:px-5">
          <Button variant="secondary" onClick={onClear} disabled={!onClear}>
            Clear all
          </Button>
          <Button
            onClick={() => {
              onApply?.();
              onClose?.();
            }}
          >
            Done
          </Button>
        </div>
      </aside>
    </div>,
    document.body,
  );
}

export function EmptyState({ icon: Icon = Inbox, title = 'Nothing here yet', hint, plain = false }) {
  return (
    <div
      className={`flex flex-col items-center justify-center px-4 py-10 text-center sm:py-14 ${plain ? '' : 'rounded-xl border border-dashed border-slate-800 bg-slate-900/50'
        }`}
    >
      <span className="grid h-14 w-14 place-items-center rounded-xl bg-slate-800 text-slate-500">
        <Icon className="h-7 w-7" />
      </span>
      <p className="mt-4 font-display text-base font-bold text-slate-300">{title}</p>
      {hint && <p className="mt-1 max-w-xs text-sm text-slate-500">{hint}</p>}
    </div>
  );
}

export function StatusBadge({ status }) {
  const map = {
    active: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
    completed: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
    verified: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
    won: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
    pending: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
    processing: 'bg-sky-500/15 text-sky-400 ring-sky-500/30',
    open: 'bg-sky-500/15 text-sky-400 ring-sky-500/30',
    draft: 'bg-slate-500/15 text-slate-400 ring-slate-500/30',
    paused: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
    rejected: 'bg-red-500/15 text-red-400 ring-red-500/30',
    failed: 'bg-red-500/15 text-red-400 ring-red-500/30',
    suspended: 'bg-red-500/15 text-red-400 ring-red-500/30',
    locked: 'bg-orange-500/15 text-orange-400 ring-orange-500/30',
    blocked: 'bg-red-500/15 text-red-400 ring-red-500/30',
    lost: 'bg-red-500/15 text-red-400 ring-red-500/30',
    cancelled: 'bg-slate-500/15 text-slate-400 ring-slate-500/30',
    inactive: 'bg-slate-500/15 text-slate-400 ring-slate-500/30',
    none: 'bg-slate-500/15 text-slate-400 ring-slate-500/30',
    // Affiliate programme statuses. Without these they all fell through to the
    // neutral slate default, which made "paid" and "rejected" look identical.
    approved: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
    paid: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
    resolved: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
    requested: 'bg-sky-500/15 text-sky-400 ring-sky-500/30',
    in_progress: 'bg-sky-500/15 text-sky-400 ring-sky-500/30',
    rotating: 'bg-sky-500/15 text-sky-400 ring-sky-500/30',
    info_requested: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
    pending_affiliate: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
    dormant: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
    clawed_back: 'bg-red-500/15 text-red-400 ring-red-500/30',
    revoked: 'bg-red-500/15 text-red-400 ring-red-500/30',
    actioned: 'bg-red-500/15 text-red-400 ring-red-500/30',
    dismissed: 'bg-slate-500/15 text-slate-400 ring-slate-500/30',
    closed: 'bg-slate-500/15 text-slate-400 ring-slate-500/30',
    // How a player account came to exist, shown on the users listing.
    self_registered: 'bg-sky-500/15 text-sky-400 ring-sky-500/30',
    admin_registered: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
    // Fraud risk levels, shown through the same badge.
    low: 'bg-slate-500/15 text-slate-400 ring-slate-500/30',
    medium: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
    high: 'bg-orange-500/15 text-orange-400 ring-orange-500/30',
    critical: 'bg-red-500/15 text-red-400 ring-red-500/30',
  };
  const cls = map[status] ?? 'bg-slate-500/15 text-slate-400 ring-slate-500/30';
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ring-1 ${cls}`}
    >
      {String(status ?? '—').replace(/_/g, ' ')}
    </span>
  );
}

/* ------------------------- Manual adjustment wallet ------------------------ */

// The two wallets a manual add/deduct can move. Nothing is preselected: the
// admin picks one every time (see api/core/wallet_adjustments.py).
export const ADJUSTMENT_WALLETS = [
  {
    value: 'real_money',
    label: 'Real Money',
    balanceKey: 'main_balance',
    hint: 'Main balance · withdrawable',
  },
  {
    value: 'bonus_money',
    label: 'Bonus Money',
    balanceKey: 'bonus_balance',
    hint: 'Bonus balance · not withdrawable',
  },
];

const ADJUSTMENT_WALLET_TONES = {
  real_money: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
  bonus_money: 'bg-violet-500/10 text-violet-300 ring-violet-500/30',
};

/** "Manual · Real Money" or "Manual · Bonus Money" for a manual adjustment row. */
export function AdjustmentWalletBadge({ row }) {
  const category = row?.adjustment_category;
  if (!category) return null;
  const label =
    row.adjustment_category_label ??
    ADJUSTMENT_WALLETS.find((w) => w.value === category)?.label ??
    category;
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
        ADJUSTMENT_WALLET_TONES[category] ?? 'bg-slate-500/15 text-slate-300 ring-slate-500/30'
      }`}
    >
      Manual · {label}
    </span>
  );
}

/** A ledger Type cell: a manual adjustment shows which wallet it moved, and who. */
export function LedgerTypeCell({ row }) {
  if (row?.adjustment_category) {
    return (
      <div className="flex flex-col items-start gap-1">
        <span className="whitespace-nowrap text-slate-300">Manual adjustment</span>
        <AdjustmentWalletBadge row={row} />
        {row.adjusted_by && (
          <span className="whitespace-nowrap text-[11px] text-slate-500">
            by {row.adjusted_by}
          </span>
        )}
      </div>
    );
  }
  return (
    <span className="capitalize text-slate-300">
      {String(row?.type || '—').replace(/_/g, ' ')}
    </span>
  );
}

// The Deposits page and report tell these five kinds of row apart (see
// api/core/wallet_adjustments.py KIND_LABELS). Only a regular deposit came in
// through a payment method; the manual kinds are never counted as deposits.
export const MANUAL_ADJUSTMENT_KINDS = [
  { value: 'real_money_addition', label: 'Manual Real Money addition', short: 'Real Money added' },
  { value: 'real_money_deduction', label: 'Manual Real Money deduction', short: 'Real Money deducted' },
  { value: 'bonus_money_addition', label: 'Manual Bonus addition', short: 'Bonus added' },
  { value: 'bonus_money_deduction', label: 'Manual Bonus deduction', short: 'Bonus deducted' },
];

// The Deposits page's Category filter ('' is every row).
export const CASHIER_CATEGORY_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'deposit', label: 'Regular deposits' },
  { value: 'manual', label: 'All manual adjustments' },
  ...MANUAL_ADJUSTMENT_KINDS.map(({ value, label }) => ({ value, label: `${label}s` })),
];

const CASHIER_CATEGORY_TONES = {
  deposit: 'bg-sky-500/10 text-sky-300 ring-sky-500/30',
  real_money_addition: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
  real_money_deduction: 'bg-rose-500/10 text-rose-300 ring-rose-500/30',
  bonus_money_addition: 'bg-violet-500/10 text-violet-300 ring-violet-500/30',
  bonus_money_deduction: 'bg-amber-500/10 text-amber-300 ring-amber-500/30',
};

/** Regular deposit, or which manual adjustment a cashier row is. */
export function CashierCategoryBadge({ row }) {
  const kind = row?.cashier_category;
  if (!kind) return <span className="text-slate-600">—</span>;
  return (
    <span
      className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
        CASHIER_CATEGORY_TONES[kind] ?? 'bg-slate-500/15 text-slate-300 ring-slate-500/30'
      }`}
    >
      {row.cashier_category_label ?? kind}
    </span>
  );
}

/** A cashier amount: a manual deduction reads as one (−₹500, in red). */
export function CashierAmount({ row, className = '' }) {
  const signed = Number(row?.signed_amount ?? row?.amount ?? 0);
  const deduction = !!row?.adjustment_category && signed < 0;
  return (
    <span
      className={`font-semibold tabular-nums ${
        deduction ? 'text-rose-400' : 'text-emerald-400'
      } ${className}`}
    >
      {deduction ? '−' : ''}
      {inr(Math.abs(signed))}
    </span>
  );
}

/* ----------------------------- Transaction ref ----------------------------- */

// Same row rhythm as the round settlement report: icon, small uppercase
// label, value pinned to the right.
function TxReportRow({ icon: Icon, label, children, iconClass = 'text-slate-500', valueClass = 'text-slate-200' }) {
  return (
    <div className="flex items-start gap-2.5 py-[7px]">
      <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${iconClass}`} />
      <span className="shrink-0 pt-px text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </span>
      <span className={`ml-auto min-w-0 max-w-[62%] text-right text-xs font-medium leading-snug ${valueClass}`}>
        {children ?? '—'}
      </span>
    </div>
  );
}

function TxReportSection({ title, icon: Icon, boxed, children, footer }) {
  return (
    <section
      className={`flex h-full flex-col ${boxed ? 'rounded-xl border border-slate-800 bg-slate-950/60 p-4' : 'px-1 py-4 lg:px-2'
        }`}
    >
      <h4 className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-slate-100">
        <span className="grid h-5 w-5 place-items-center rounded-full bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
          <Icon className="h-3 w-3" />
        </span>
        {title}
      </h4>
      <div className="divide-y divide-slate-800">{children}</div>
      {footer && <div className="mt-auto pt-5">{footer}</div>}
    </section>
  );
}

function TxResultPill({ tone, children }) {
  const tones = {
    loss: 'bg-rose-500/15 text-rose-400 ring-rose-500/30',
    profit: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
    pending: 'bg-amber-500/15 text-amber-400 ring-amber-500/30',
    flat: 'bg-slate-800 text-slate-300 ring-slate-700',
  };
  return (
    <div className={`rounded-lg px-4 py-3 text-center text-sm font-bold tracking-wide ring-1 ${tones[tone] || tones.flat}`}>
      {children}
    </div>
  );
}

const txDash = (v) => (v === null || v === undefined || v === '' ? '—' : v);

const txLabel = (v) =>
  String(v || '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

function txStatusClass(status) {
  const s = String(status || '').toLowerCase();
  if (['completed', 'won', 'paid', 'approved'].includes(s)) {
    return 'font-bold tracking-wide text-emerald-400';
  }
  if (['pending', 'processing', 'requested'].includes(s)) {
    return 'font-bold tracking-wide text-amber-400';
  }
  if (['rejected', 'failed', 'lost', 'cancelled'].includes(s)) {
    return 'font-bold tracking-wide text-rose-500';
  }
  return 'font-bold tracking-wide text-slate-300';
}

// Withdrawal payout details are stored as "Network: TRC20 | Wallet: T...".
// Split that back into rows when every segment is "Label: value".
function parseDestination(ref) {
  if (!ref || !String(ref).includes(': ')) return null;
  const parts = String(ref).split(' | ');
  const rows = [];
  for (const part of parts) {
    const idx = part.indexOf(': ');
    if (idx <= 0) return null;
    const label = part.slice(0, idx).trim();
    const value = part.slice(idx + 2).trim();
    if (!label || !value) return null;
    rows.push({ label, value });
  }
  return rows.length ? rows : null;
}

function destinationIcon(label) {
  const key = label.toLowerCase();
  if (key.includes('network')) return Network;
  if (key.includes('wallet') || key.includes('upi') || key.includes('a/c')) return Wallet;
  if (key.includes('bank')) return Building2;
  return Hash;
}

const MONO = 'break-all font-mono text-[11px] text-slate-300';

function TxSettlementReport({ tx }) {
  const isBet = tx.type === 'bet_settlement';
  const destination = isBet ? null : parseDestination(tx.reference_number);
  const status = String(tx.status || '').toLowerCase();
  const terminal = ['completed', 'rejected', 'failed', 'cancelled'].includes(status);
  const betSettled =
    tx.result === 'won' ||
    tx.result === 'lost' ||
    tx.notes === 'Win' ||
    tx.notes === 'Loss' ||
    (isBet && terminal);
  const betPending = isBet && !betSettled;
  const profit = tx.profit_loss == null ? null : Number(tx.profit_loss);
  const stake = tx.bet_amount == null ? null : Number(tx.bet_amount);
  const payout = betPending || tx.win_amount == null ? null : Number(tx.win_amount);
  const amountLost = stake == null || payout == null ? null : Math.max(0, stake - payout);
  // A manual adjustment (either wallet) is stored signed: negative is a deduction.
  const manual = !!tx.adjustment_category;
  const outgoing =
    tx.type === 'withdrawal' ||
    (manual && Number(tx.amount) < 0) ||
    (isBet && (tx.result === 'lost' || (profit != null && profit < 0) || tx.notes === 'Loss'));
  const incoming =
    (manual && Number(tx.amount) >= 0) ||
    (!manual && ['deposit', 'bonus_credit', 'refund'].includes(tx.type)) ||
    (isBet && !betPending && !outgoing);
  const note =
    tx.notes && !(isBet && (tx.notes === 'Win' || tx.notes === 'Loss')) ? tx.notes : null;
  const user = tx.full_name ? `${tx.full_name} (${tx.username})` : tx.username;

  let pillTone = 'flat';
  let pillText = txLabel(status || 'recorded');
  if (betPending || status === 'pending' || status === 'processing') {
    pillTone = 'pending';
    pillText = txLabel(betPending ? tx.result || 'pending' : status);
  } else if (isBet && profit != null) {
    if (profit < 0) {
      pillTone = 'loss';
      pillText = `Net loss: −${inr(Math.abs(profit))}`;
    } else if (profit > 0) {
      pillTone = 'profit';
      pillText = `Net profit: +${inr(profit)}`;
    } else {
      pillText = `Net: ${inr(0)}`;
    }
  } else if (status === 'rejected' || status === 'failed' || status === 'cancelled') {
    pillTone = 'loss';
    pillText = txLabel(status);
  } else if (terminal && outgoing) {
    pillTone = 'loss';
    pillText = `Net out: −${inr(Math.abs(Number(tx.amount)))}`;
  } else if (terminal && incoming) {
    pillTone = 'profit';
    pillText = `Net in: +${inr(tx.amount)}`;
  } else if (terminal) {
    pillText = `${txLabel(tx.type)}: ${inr(tx.amount)}`;
  }

  const resultLabel = isBet
    ? tx.result === 'won'
      ? 'Win'
      : tx.result === 'lost'
        ? 'Loss'
        : tx.result === 'pending'
          ? 'Pending'
          : txLabel(status)
    : txLabel(status);

  return (
    <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
      <TxReportSection title="Transaction" icon={Info} boxed>
        <TxReportRow icon={Users} label="User">
          {txDash(user)}
        </TxReportRow>
        <TxReportRow icon={List} label="Type">
          {manual ? 'Manual adjustment' : txLabel(tx.type)}
        </TxReportRow>
        {manual ? (
          <TxReportRow icon={Wallet} label="Wallet">
            <AdjustmentWalletBadge row={tx} />
          </TxReportRow>
        ) : (
          <TxReportRow icon={CreditCard} label="Method">
            {txDash(tx.payment_method ? txLabel(tx.payment_method) : null)}
          </TxReportRow>
        )}
        {isBet && (
          <TxReportRow icon={Gamepad2} label="Game" valueClass="text-indigo-300">
            {txDash(tx.game_name)}
          </TxReportRow>
        )}
        {isBet && (
          <TxReportRow icon={Building2} label="Provider">
            {txDash(tx.game_provider)}
          </TxReportRow>
        )}
        {isBet && tx.game_category && (
          <TxReportRow icon={Shapes} label="Category">
            {txLabel(tx.game_category)}
          </TxReportRow>
        )}
        <TxReportRow icon={Circle} label="Status" valueClass={txStatusClass(isBet && tx.result ? tx.result : status)}>
          {resultLabel.toUpperCase()}
        </TxReportRow>
        {isBet ? (
          <TxReportRow icon={Hash} label="Round ID" valueClass={MONO}>
            {txDash(tx.game_round || tx.reference_number)}
          </TxReportRow>
        ) : (
          !destination && (
            <TxReportRow icon={Hash} label="Reference" valueClass={MONO}>
              {txDash(tx.reference_number)}
            </TxReportRow>
          )
        )}
        <TxReportRow icon={Hash} label="Transaction ID" valueClass={MONO}>
          {txDash(tx.id)}
        </TxReportRow>
        <TxReportRow icon={Calendar} label="Created">
          {fmtDate(tx.created_at)}
        </TxReportRow>
        <TxReportRow icon={Calendar} label="Settled">
          {terminal || (isBet && !betPending) ? fmtDate(tx.settled_at) : '—'}
        </TxReportRow>
      </TxReportSection>

      <TxReportSection title={isBet ? 'Bet Details' : 'Payment'} icon={Info} boxed>
        {isBet ? (
          <>
            {tx.bet_id && (
              <TxReportRow icon={Hash} label="Bet ID" valueClass={MONO}>
                {tx.bet_id}
              </TxReportRow>
            )}
            <TxReportRow icon={CircleDollarSign} label="Stake">
              {stake == null ? '—' : inr(stake)}
            </TxReportRow>
            <TxReportRow icon={Trophy} label="Payout">
              {payout == null ? '—' : inr(payout)}
            </TxReportRow>
            <TxReportRow icon={Wallet} label="Balance Before">
              {tx.balance_before == null ? '—' : inr(tx.balance_before)}
            </TxReportRow>
            <TxReportRow icon={Wallet} label="Balance After">
              {tx.balance_after == null ? '—' : inr(tx.balance_after)}
            </TxReportRow>
          </>
        ) : (
          <>
            <TxReportRow
              icon={outgoing ? TrendingDown : incoming ? TrendingUp : CircleDollarSign}
              label="Amount"
              iconClass={outgoing ? 'text-rose-400' : incoming ? 'text-emerald-400' : 'text-slate-500'}
            >
              {inr(tx.amount)}
            </TxReportRow>
            <TxReportRow icon={CircleDollarSign} label="Currency">
              {txDash(tx.currency)}
            </TxReportRow>
            {(destination || []).map((row) => (
              <TxReportRow
                key={row.label}
                icon={destinationIcon(row.label)}
                label={row.label}
                valueClass={MONO}
              >
                {row.value}
              </TxReportRow>
            ))}
          </>
        )}
        {note && (
          <TxReportRow icon={FileText} label="Notes">
            {note}
          </TxReportRow>
        )}
        {tx.payment_proof_url && (
          <TxReportRow icon={ImageIcon} label="Proof">
            <a
              href={tx.payment_proof_url}
              target="_blank"
              rel="noreferrer"
              className="text-indigo-300 hover:text-indigo-200 hover:underline"
            >
              View
            </a>
          </TxReportRow>
        )}
      </TxReportSection>

      <TxReportSection
        title="Results"
        icon={Trophy}
        boxed
        footer={<TxResultPill tone={pillTone}>{pillText.toUpperCase()}</TxResultPill>}
      >
        <TxReportRow
          icon={Circle}
          label={isBet ? 'Result' : 'Status'}
          valueClass={txStatusClass(isBet && tx.result ? tx.result : status)}
        >
          {resultLabel.toUpperCase()}
        </TxReportRow>
        {isBet ? (
          <>
            <TxReportRow icon={Hash} label="Total Wager" iconClass="text-indigo-400">
              {stake == null ? '—' : inr(stake)}
            </TxReportRow>
            <TxReportRow icon={TrendingUp} label="Amount Received" iconClass="text-emerald-400">
              {payout == null ? '—' : inr(payout)}
            </TxReportRow>
            <TxReportRow icon={TrendingDown} label="Amount Lost" iconClass="text-rose-400">
              {amountLost == null ? '—' : inr(amountLost)}
            </TxReportRow>
          </>
        ) : (
          <>
            <TxReportRow
              icon={outgoing ? TrendingDown : incoming ? TrendingUp : CircleDollarSign}
              label="Amount"
              iconClass={outgoing ? 'text-rose-400' : incoming ? 'text-emerald-400' : 'text-slate-500'}
            >
              {inr(manual ? Math.abs(Number(tx.amount)) : tx.amount)}
            </TxReportRow>
            <TxReportRow icon={CreditCard} label={manual ? 'Wallet' : 'Method'}>
              {manual ? (
                <AdjustmentWalletBadge row={tx} />
              ) : (
                txDash(tx.payment_method ? txLabel(tx.payment_method) : null)
              )}
            </TxReportRow>
          </>
        )}
      </TxReportSection>
    </div>
  );
}

// A clickable reference id that opens the settlement transaction behind a
// bet/round. Fetches on first open and caches the result. Reads as the
// sportsbook's bet id when the bet has one; the lookup still goes by reference.
export function TxReference({ reference, transaction, betId }) {
  const ref = reference ?? transaction?.reference_number;
  const label = betId || transaction?.bet_id || ref;
  const [open, setOpen] = useState(false);
  // When the full transaction is handed in (e.g. the Transactions list already
  // has it), show it directly and skip the lookup.
  const [tx, setTx] = useState(transaction ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  if (!ref) return <span className="text-slate-600">—</span>;

  const openTx = async () => {
    setOpen(true);
    if (tx) return;
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi(
        `/api/v1/admin/transactions/by-reference/${encodeURIComponent(ref)}`,
      );
      setTx(res);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={openTx}
        title="View transaction"
        className="inline-flex max-w-[180px] items-center gap-1 truncate font-mono text-xs text-indigo-300 transition hover:text-indigo-200 hover:underline"
      >
        <Receipt className="h-3 w-3 shrink-0" />
        <span className="truncate">{label}</span>
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        size="xl"
        title={
          tx
            ? `Transaction (${tx.type === 'bet_settlement' && tx.game_name
              ? tx.game_name
              : txLabel(tx.type)
            })`
            : 'Transaction'
        }
        titleClassName="max-w-[15rem] truncate font-display text-sm font-bold uppercase tracking-wide text-white sm:max-w-xs"
        kicker="Transaction & Settlement Report"
        leading={
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
            <Wallet className="h-4 w-4" />
          </span>
        }
      >
        {loading ? (
          <p className="flex items-center gap-2 py-6 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading transaction…
          </p>
        ) : error ? (
          <p className="py-6 text-sm text-rose-400">{error}</p>
        ) : tx ? (
          <TxSettlementReport tx={tx} />
        ) : null}
      </Modal>
    </>
  );
}

/* -------------------------------- DataTable -------------------------------- */

function TableSkeleton({ cols, plain = false }) {
  return (
    <div className={`overflow-hidden bg-slate-900 ${plain ? '' : 'rounded-xl border border-slate-800'}`}>
      <div className="divide-y divide-slate-800">
        {Array.from({ length: 6 }).map((_, r) => (
          <div key={r} className="flex gap-4 px-4 py-3.5">
            {Array.from({ length: cols }).map((_, c) => (
              <div
                key={c}
                className="h-4 flex-1 animate-pulse rounded bg-slate-800"
                style={{ animationDelay: `${(r + c) * 60}ms` }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

const PER_PAGE_OPTIONS = [10, 20, 50, 100];

const plural = (noun, n) => {
  if (n === 1) return noun;
  if (/(?:s|x|z|ch|sh)$/i.test(noun)) return `${noun}es`;
  if (/[^aeiou]y$/i.test(noun)) return `${noun.slice(0, -1)}ies`;
  return `${noun}s`;
};

// Turn a raw cell value ("bonus_credit") into a human option label ("Bonus credit").
const prettifyValue = (v) => {
  const s = String(v).replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

// Windowed list of page indices for the pager: always the first & last page,
// the current one and its neighbours — `null` marks an elided gap (…).
function pageWindow(page, totalPages) {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i);
  const wanted = [0, totalPages - 1, page, page - 1, page + 1].filter(
    (p) => p >= 0 && p < totalPages,
  );
  const sorted = [...new Set(wanted)].sort((a, b) => a - b);
  const out = [];
  let prev = -1;
  for (const p of sorted) {
    if (prev !== -1 && p - prev > 1) out.push(null);
    out.push(p);
    prev = p;
  }
  return out;
}

// Footer pager: "Showing …" on the left, numbered page buttons flanked by
// prev/next arrows on the right, and an optional "N / page" size selector.
// Reused by DataTable (client-side) and by pages that page server-side.
export function Pagination({
  page,
  totalPages,
  onPage,
  total,
  perPage,
  perPageOptions = PER_PAGE_OPTIONS,
  onPerPage,
  noun = 'record',
}) {
  const single = totalPages <= 1;
  const start = total === 0 ? 0 : page * perPage + 1;
  const end = Math.min((page + 1) * perPage, total);
  const fmt = (n) => n.toLocaleString('en-IN');
  const label = single
    ? `Showing all ${fmt(total)} ${plural(noun, total)}`
    : `Showing ${fmt(start)}–${fmt(end)} of ${fmt(total)} ${plural(noun, total)}`;

  const arrowCls =
    'grid h-8 w-8 place-items-center rounded-lg border border-slate-700 text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-700 disabled:hover:bg-transparent';

  return (
    <div className="flex flex-col gap-2 px-1 pt-1 text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:text-sm">
      <span>{label}</span>
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <button
          type="button"
          className={arrowCls}
          disabled={page === 0}
          onClick={() => onPage(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        {pageWindow(page, totalPages).map((p, i) =>
          p === null ? (
            <span key={`gap-${i}`} className="px-1 text-slate-600">
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPage(p)}
              className={`grid h-8 min-w-[2rem] place-items-center rounded-lg border px-2 text-sm font-semibold transition ${p === page
                ? 'border-indigo-500 bg-indigo-600 text-white'
                : 'border-slate-700 text-slate-300 hover:border-slate-600 hover:bg-slate-800'
                }`}
            >
              {p + 1}
            </button>
          ),
        )}
        <button
          type="button"
          className={arrowCls}
          disabled={page >= totalPages - 1}
          onClick={() => onPage(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        {onPerPage && (
          <select
            value={perPage}
            onChange={(e) => onPerPage(Number(e.target.value))}
            className="ml-auto rounded-lg border border-slate-700 bg-slate-900 py-1.5 pl-3 pr-7 text-sm font-medium sm:ml-1 text-slate-200 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            {[...new Set([perPage, ...perPageOptions])]
              .sort((a, b) => a - b)
              .map((n) => (
                <option key={n} value={n}>
                  {n} / page
                </option>
              ))}
          </select>
        )}
      </div>
    </div>
  );
}

/* ---- Phone list-card pieces, shared so every list's cards look the same ---- */

/** Label-left / value-right rows in a bordered box. `items`: [label, value][];
 *  rows whose value is null/undefined are skipped. */
export function CardDetails({ items }) {
  const rows = items.filter(([, v]) => v !== null && v !== undefined);
  if (!rows.length) return null;
  return (
    <dl className="mt-2.5 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/50 px-3 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-3 py-2">
          <dt className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
          <dd className="min-w-0 truncate text-right text-slate-200 [&>div]:justify-end">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const CARD_ACTION_TONES = {
  neutral: 'border-slate-700 text-slate-200 hover:border-slate-600 hover:bg-slate-800',
  danger: 'border-rose-500/40 text-rose-300 hover:bg-rose-500/10',
  success: 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10',
};

/** Bordered action button used along the bottom of a phone list card. */
export function CardAction({ tone = 'neutral', icon: Icon, onClick, children, className = '' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex min-w-0 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${CARD_ACTION_TONES[tone]} ${className}`}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
      <span className="truncate">{children}</span>
    </button>
  );
}

/**
 * Phone card built from a table's own columns, for `mobileCard="auto"`.
 * The first column is the heading and a `status` column sits beside it; every
 * other labelled column becomes a label/value row (skipped when the row holds
 * no value for it); an `actions` column goes full width at the bottom.
 */
function autoMobileCard(columns) {
  const head = columns.find((c) => c.key !== 'actions' && c.key !== 'status' && c.label);
  const status = columns.find((c) => c.key === 'status');
  const actions = columns.find((c) => c.key === 'actions');
  const rest = columns.filter((c) => c !== head && c !== status && c !== actions && c.label);
  const show = (c, row, i) => (c.render ? c.render(row, i) : row[c.key] ?? '—');
  const hasValue = (c, row) => {
    if (c.render && !(c.key in row)) return true; // computed cell: always show
    const v = row[c.key];
    return v !== null && v !== undefined && String(v).trim() !== '';
  };
  return (row, i) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm font-semibold text-white">{head ? show(head, row, i) : null}</div>
        {status && <div className="shrink-0">{show(status, row, i)}</div>}
      </div>
      {rest.some((c) => hasValue(c, row)) && (
        <dl className="mt-2.5 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/50 px-3">
          {rest.filter((c) => hasValue(c, row)).map((c) => (
            <div key={c.key} className="flex items-start justify-between gap-3 py-2">
              <dt className="shrink-0 pt-px text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                {typeof c.label === 'string' ? c.label : c.title}
              </dt>
              <dd className="min-w-0 break-words text-right text-xs text-slate-200 [&>*]:justify-end">
                {show(c, row, i)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {actions && (
        <div className="mt-3 empty:hidden [&>div]:flex [&>div]:flex-wrap [&>div]:justify-stretch [&>div]:gap-2 [&_button]:flex-1">
          {show(actions, row, i)}
        </div>
      )}
    </>
  );
}

// How long the search box waits for the admin to finish typing before the
// query counts as committed.
const SEARCH_DEBOUNCE_MS = 400;

export function DataTable({
  columns,
  rows,
  loading = false,
  emptyMessage = 'No records found',
  emptyIcon,
  emptyHint,
  searchable = false,
  searchKeys,
  searchPlaceholder = 'Search…',
  // Server fallback. When the on-page filter finds nothing for a committed
  // query, the table asks the parent to search the whole dataset. The parent
  // echoes back the term it has already fetched (`serverQuery`) and whether
  // that request is still in flight (`searchingServer`).
  onServerSearch,
  searchingServer = false,
  serverQuery = '',
  // When set, the search box does not filter the rows already on screen. Every
  // committed term is sent to `onServerSearch` and the table shows whatever
  // the parent fetched.
  serverSearch = false,
  filters,
  filterTitle = 'Filters',
  filterSubtitle,
  onFilterClear,
  onFilterApply,
  filterActive = false,
  // Render the filters in a panel under the search bar instead of behind the
  // drawer button, so every filter is visible and combinable at a glance.
  inlineFilters = false,
  // Extra controls (e.g. a date-range bar) shown in the search row, to the
  // right of the search box.
  toolbar,
  serialNumber = true,
  noun = 'record',
  paginate = true,
  pageSize = 10,
  // Optional checkbox column. Selection is scoped to the visible page, because
  // the table pages client-side and "select all" across pages the user has not
  // seen is a bulk action nobody intends.
  selectable = false,
  selectedIds,
  onSelectionChange,
  rowId = (row) => row.id,
  // Opens the row when the click is on the row itself. Controls inside the row
  // (buttons, inputs, links) keep their own click.
  onRowClick,
  // Tighter header and cell padding. Long titles stop setting the column
  // width, so more columns fit in the viewport.
  compact = false,
  // Totals row. Rendered when any column defines `footer(pageRows, allRows)`:
  // `pageRows` are the rows on screen, `allRows` every row that survived
  // search/filters across all pages. The first cell falls back to this label.
  footerLabel = 'Total',
  // Keep the column headings in view while the rows scroll (the table body
  // gets its own scroll area, capped to the viewport).
  stickyHeader = false,
  // Height of the scroll area when stickyHeader is on. Pages with other pinned
  // content above the table (e.g. Bet History's summary) pass a shorter one.
  scrollHeight = 'max-h-[calc(100dvh-13rem)]',
  // Full-width totals bar under the table (all screen sizes):
  // `summaryBar(pageRows, allRows)`. Use it instead of a column `footer`
  // when a total needs more than one value.
  summaryBar,
  // Optional phone layout: `mobileCard(row, index)` renders each row as a card
  // below the md breakpoint; the full table is shown from md up.
  mobileCard,
  // Rendered inside a parent card (ResultTable): no second border or rounding.
  embedded = false,
}) {
  // `mobileCard="auto"` derives the phone card from the columns.
  const cardFn = useMemo(
    () => (mobileCard === 'auto' ? autoMobileCard(columns) : mobileCard),
    [mobileCard, columns],
  );
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(pageSize > 0 ? pageSize : 10);
  const [sort, setSort] = useState({ key: null, dir: 'asc' });
  const [colFilters, setColFilters] = useState({});

  // The query is only "committed" once the admin stops typing (or presses
  // Enter / leaves the field). Filtering on every keystroke makes the table
  // flicker and, with a server fallback attached, fires a request per letter.
  useEffect(() => {
    if (query === debouncedQuery) return undefined;
    const t = setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query, debouncedQuery]);

  const commitQuery = useCallback(() => setDebouncedQuery(query), [query]);

  const isSortable = (col) => col.sortable !== false && !!col.label && col.key !== 'actions';

  const toggleSort = (col) => {
    if (!isSortable(col)) return;
    setPage(0);
    setSort((s) => {
      if (s.key !== col.key) return { key: col.key, dir: 'asc' };
      if (s.dir === 'asc') return { key: col.key, dir: 'desc' };
      return { key: null, dir: 'asc' }; // third click clears the sort
    });
  };

  // Columns that opted into drawer filtering via a `filter` descriptor.
  const filterableCols = useMemo(() => columns.filter((c) => c.filter), [columns]);

  // Columns as rendered — a running "Sl. No." is prepended unless opted out.
  const baseColumns = useMemo(
    () =>
      serialNumber
        ? [
          {
            key: '__sl_no',
            label: compact ? '#' : 'Sl. No.',
            title: compact ? 'Serial number' : undefined,
            sortable: false,
            render: (_r, i) => <span className="text-slate-400">{i + 1}</span>,
          },
          ...columns,
        ]
        : columns,
    [serialNumber, compact, columns],
  );

  const setColFilter = (key, value) => {
    setPage(0);
    setColFilters((f) => ({ ...f, [key]: value }));
  };

  const filterAccessor = (col) => col.filterAccessor ?? ((r) => r[col.key]);

  // Distinct values for a select filter, unless the column supplies its own list.
  const optionsFor = (col) => {
    if (col.filterOptions) return col.filterOptions;
    const acc = filterAccessor(col);
    const set = new Set();
    (rows ?? []).forEach((r) => {
      const val = acc(r);
      if (val != null && val !== '') set.add(val);
    });
    return [...set]
      .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }))
      .map((val) => ({ value: String(val), label: prettifyValue(val) }));
  };

  const activeColFilters = useMemo(
    () =>
      filterableCols.filter((c) => {
        const v = colFilters[c.key];
        if (c.filter === 'date') return v && (v.from || v.to);
        if (c.filter === 'range') return v && (v.min !== '' && v.min != null || v.max !== '' && v.max != null);
        return v != null && v !== '';
      }),
    [filterableCols, colFilters],
  );

  const filtered = useMemo(() => {
    let out = rows ?? [];
    if (searchable && debouncedQuery.trim() && !serverSearch) {
      const q = debouncedQuery.toLowerCase();
      const keys = searchKeys ?? columns.map((c) => c.key);
      out = out.filter((row) => keys.some((k) => String(row[k] ?? '').toLowerCase().includes(q)));
    }
    for (const col of activeColFilters) {
      const acc = filterAccessor(col);
      const v = colFilters[col.key];
      if (col.filter === 'date') {
        const from = v.from ? new Date(v.from) : null;
        const to = v.to ? new Date(`${v.to}T23:59:59.999`) : null;
        out = out.filter((row) => {
          const raw = acc(row);
          if (!raw) return false;
          const d = new Date(raw);
          if (Number.isNaN(d.getTime())) return false;
          if (from && d < from) return false;
          if (to && d > to) return false;
          return true;
        });
      } else if (col.filter === 'range') {
        const min = v.min !== '' && v.min != null ? Number(v.min) : null;
        const max = v.max !== '' && v.max != null ? Number(v.max) : null;
        out = out.filter((row) => {
          const raw = acc(row);
          if (raw == null || raw === '') return false;
          const n = Number(raw);
          if (Number.isNaN(n)) return false;
          if (min != null && n < min) return false;
          if (max != null && n > max) return false;
          return true;
        });
      } else if (col.filter === 'text') {
        const needle = String(v).toLowerCase();
        out = out.filter((row) => String(acc(row) ?? '').toLowerCase().includes(needle));
      } else {
        out = out.filter((row) => String(acc(row) ?? '') === String(v));
      }
    }
    return out;
  }, [rows, searchable, serverSearch, debouncedQuery, searchKeys, columns, activeColFilters, colFilters]);

  // Server fallback: the on-page rows are searched first, and only when a
  // committed query matches nothing here do we ask the backend for the term
  // across the whole dataset. Comparing against the term the parent already
  // fetched keeps an empty server result empty instead of re-requesting it.
  const trimmedQuery = debouncedQuery.trim();
  const serverSearched = !!trimmedQuery && serverQuery === trimmedQuery;
  useEffect(() => {
    if (!searchable || !onServerSearch) return;
    if (!trimmedQuery) {
      if (serverQuery) onServerSearch('');
      return;
    }
    // `serverSearch` asks the database for every term. Otherwise the loaded
    // rows are tried first and the server is only asked when they have no hit.
    const shouldAskServer = serverSearch || filtered.length === 0;
    if (shouldAskServer && !searchingServer && !serverSearched) {
      onServerSearch(trimmedQuery);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trimmedQuery, filtered.length, searchable, serverSearch, searchingServer, serverSearched, serverQuery]);

  const sorted = useMemo(() => {
    if (!sort.key) return filtered;
    const col = columns.find((c) => c.key === sort.key);
    if (!col) return filtered;
    const value = (row) => (col.sortValue ? col.sortValue(row) : row[col.key]);
    const arr = [...filtered].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      const an = Number(av);
      const bn = Number(bv);
      const numeric =
        av !== '' && bv !== '' && !Number.isNaN(an) && !Number.isNaN(bn);
      if (numeric) return an - bn;
      return String(av).localeCompare(String(bv), undefined, { numeric: true });
    });
    return sort.dir === 'desc' ? arr.reverse() : arr;
  }, [filtered, sort, columns]);

  const total = sorted.length;
  const totalPages = paginate ? Math.max(1, Math.ceil(total / perPage)) : 1;
  const safePage = Math.min(page, totalPages - 1);
  const pageRows = paginate
    ? sorted.slice(safePage * perPage, safePage * perPage + perPage)
    : sorted;

  // --- checkbox selection (opt-in) ---
  const selection = selectedIds ?? [];
  const pageIds = useMemo(() => pageRows.map(rowId), [pageRows, rowId]);
  const allOnPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selection.includes(id));

  const toggleRow = (id) => {
    if (!onSelectionChange) return;
    onSelectionChange(
      selection.includes(id) ? selection.filter((x) => x !== id) : [...selection, id],
    );
  };

  const togglePage = () => {
    if (!onSelectionChange) return;
    onSelectionChange(
      allOnPageSelected
        ? selection.filter((id) => !pageIds.includes(id))
        : [...new Set([...selection, ...pageIds])],
    );
  };

  const displayColumns = useMemo(() => {
    if (!selectable) return baseColumns;
    return [
      {
        key: '__select',
        label: (
          <input
            type="checkbox"
            checked={allOnPageSelected}
            onChange={togglePage}
            aria-label="Select all rows on this page"
            className="h-4 w-4 cursor-pointer rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500/40"
          />
        ),
        sortable: false,
        render: (row) => (
          <input
            type="checkbox"
            checked={selection.includes(rowId(row))}
            onChange={() => toggleRow(rowId(row))}
            onClick={(e) => e.stopPropagation()}
            aria-label="Select row"
            className="h-4 w-4 cursor-pointer rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500/40"
          />
        ),
      },
      ...baseColumns,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectable, baseColumns, selection, allOnPageSelected, pageIds]);

  const hasFilterUi = !!filters || filterableCols.length > 0;
  const filterActiveResolved = filterActive || activeColFilters.length > 0;
  const clearAll =
    onFilterClear || filterableCols.length > 0
      ? () => {
        setColFilters({});
        onFilterClear?.();
      }
      : undefined;

  const filterBody = (
    <>
      {filters}
      {filterableCols.map((col) => {
        const label = col.filterLabel ?? col.label;
        if (col.filter === 'date') {
          const v = colFilters[col.key] ?? {};
          return (
            <Field key={col.key} label={label}>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="date"
                  value={v.from ?? ''}
                  onChange={(e) => setColFilter(col.key, { ...v, from: e.target.value })}
                />
                <Input
                  type="date"
                  value={v.to ?? ''}
                  onChange={(e) => setColFilter(col.key, { ...v, to: e.target.value })}
                />
              </div>
            </Field>
          );
        }
        if (col.filter === 'range') {
          const v = colFilters[col.key] ?? {};
          return (
            <Field key={col.key} label={label}>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="number"
                  placeholder="Min"
                  value={v.min ?? ''}
                  onChange={(e) => setColFilter(col.key, { ...v, min: e.target.value })}
                />
                <Input
                  type="number"
                  placeholder="Max"
                  value={v.max ?? ''}
                  onChange={(e) => setColFilter(col.key, { ...v, max: e.target.value })}
                />
              </div>
            </Field>
          );
        }
        if (col.filter === 'text') {
          return (
            <Field key={col.key} label={label}>
              <Input
                value={colFilters[col.key] ?? ''}
                onChange={(e) => setColFilter(col.key, e.target.value)}
                placeholder={col.filterPlaceholder}
              />
            </Field>
          );
        }
        return (
          <Field key={col.key} label={label}>
            <Select
              value={colFilters[col.key] ?? ''}
              onChange={(e) => setColFilter(col.key, e.target.value)}
            >
              <option value="">All</option>
              {optionsFor(col).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        );
      })}
    </>
  );

  const searchBar = (searchable || hasFilterUi) ? (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-2">
      {/* Inline filters can outgrow one row, so that row wraps and the search
          keeps a usable width instead of being squeezed to nothing. */}
      <div
        className={
          inlineFilters
            ? 'flex flex-col gap-2 xl:flex-row xl:items-center'
            : 'flex flex-wrap items-center gap-2'
        }
      >
        {searchable && (
          <div className={`relative min-w-0 flex-1 ${inlineFilters ? 'xl:min-w-[16rem]' : 'min-w-[10rem]'}`}>
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitQuery();
                } else if (e.key === 'Escape') {
                  setQuery('');
                  setDebouncedQuery('');
                }
              }}
              onBlur={commitQuery}
              placeholder={searchPlaceholder}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2.5 pl-10 pr-9 text-base text-white sm:text-sm placeholder-slate-500 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setDebouncedQuery('');
                  setPage(0);
                }}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 transition hover:text-slate-300"
              >
                {searchingServer ? (
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                ) : (
                  <X className="h-4 w-4" />
                )}
              </button>
            )}
          </div>
        )}
        {toolbar && (
          <div className="flex w-full min-w-0 flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
            {toolbar}
          </div>
        )}
        {inlineFilters && hasFilterUi && (
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center xl:flex-nowrap">
            {filterBody}
          </div>
        )}
        {/* Apply + Clear as one joined control: indigo Apply (check icon) with a
            square ✕ attached. ✕ is dimmed while no filter is applied and shows
            a dot once one is. Full width on phones (Apply grows). */}
        {inlineFilters && (onFilterApply || ((filterActiveResolved || onFilterApply) && clearAll)) && (
        <div className="flex w-full shrink-0 items-stretch overflow-hidden rounded-lg border border-indigo-500/60 sm:w-auto">
        {inlineFilters && onFilterApply && (
          <button
            type="button"
            onClick={() => {
              setPage(0);
              onFilterApply();
            }}
            className="inline-flex flex-1 items-center justify-center gap-1.5 bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 sm:flex-none"
          >
            <Check className="h-4 w-4" /> Apply
          </button>
        )}
        {inlineFilters && (filterActiveResolved || onFilterApply) && clearAll && (
          <button
            type="button"
            onClick={clearAll}
            disabled={!filterActiveResolved}
            aria-label="Clear filters"
            title="Clear filters"
            className={`relative inline-flex w-11 shrink-0 items-center justify-center bg-slate-950 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:text-slate-600 disabled:hover:bg-slate-950 ${onFilterApply ? 'border-l border-indigo-500/60' : ''}`}
          >
            <X className="h-4 w-4" />
            {filterActiveResolved && (
              <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-indigo-400" aria-hidden />
            )}
          </button>
        )}
        </div>
        )}
        {hasFilterUi && !inlineFilters && (
          <button
            type="button"
            onClick={() => setShowFilters(true)}
            className={`relative inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition ${toolbar ? 'max-sm:w-full' : ''} ${showFilters || filterActiveResolved
              ? 'border-indigo-500 bg-indigo-500/10 text-indigo-300'
              : 'border-slate-700 text-slate-200 hover:border-slate-600 hover:bg-slate-800'
              }`}
          >
            <SlidersHorizontal className="h-4 w-4" /> Filters
            {filterActiveResolved && (
              <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-indigo-400 ring-2 ring-slate-900" />
            )}
          </button>
        )}
      </div>
    </div>
  ) : null;

  // A server-search refetch keeps the real search bar mounted — swapping it for
  // a skeleton would steal focus from the box the admin is still typing in.
  if (loading) {
    return (
      <div className="space-y-3">
        {(searchable || hasFilterUi) &&
          (searchingServer || toolbar ? searchBar : (
            <div className="h-14 w-full animate-pulse rounded-xl bg-slate-800" />
          ))}
        <TableSkeleton cols={displayColumns.length} plain={embedded} />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {searchBar}

      {!pageRows.length ? (
        searchingServer ? (
          <div className="flex items-center justify-center gap-3 rounded-xl border border-slate-800 bg-slate-900 py-16 text-sm text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
            Searching all records for “{trimmedQuery}”…
          </div>
        ) : (
          <EmptyState
            plain={embedded}
            icon={emptyIcon}
            title={trimmedQuery ? `No matches for “${trimmedQuery}”` : emptyMessage}
            hint={
              trimmedQuery
                ? serverSearched
                  ? 'Searched every record — nothing matched this term.'
                  : 'Try a different search term.'
                : emptyHint
            }
          />
        )
      ) : (
        <>
          {cardFn && (
            <div className={embedded ? 'divide-y divide-slate-800 md:hidden' : 'space-y-2 md:hidden'}>
              {pageRows.map((row, i) => (
                <div
                  key={row.id ?? i}
                  onClick={
                    onRowClick
                      ? (e) => {
                        if (e.target.closest('button, a, input, select, textarea, label')) return;
                        onRowClick(row);
                      }
                      : undefined
                  }
                  className={`${embedded ? 'px-4 py-3' : 'rounded-xl border border-slate-800 bg-slate-900 p-3'} transition ${onRowClick ? 'cursor-pointer active:bg-slate-800/60' : ''}`}
                >
                  {cardFn(row, safePage * perPage + i)}
                </div>
              ))}
            </div>
          )}
          <div
            className={`overflow-x-auto overscroll-x-contain ${embedded ? '' : 'rounded-xl border border-slate-800'} bg-slate-900 ${cardFn ? 'hidden md:block' : ''} ${stickyHeader ? `${scrollHeight} overflow-y-auto` : ''}`}
          >
            <table className={`w-full border-collapse text-left ${compact ? 'text-[13px]' : 'text-[13px] sm:text-sm'}`}>
              <thead>
                <tr className={`border-b border-slate-800 ${stickyHeader ? '' : 'bg-slate-950/40'}`}>
                  {displayColumns.map((col) => {
                    const sortable = isSortable(col);
                    const active = sort.key === col.key;
                    const alignCls =
                      col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : '';
                    const headPad = compact
                      ? 'px-2 py-1.5 text-[10px] font-semibold uppercase tracking-normal leading-tight'
                      : 'whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider sm:px-4 sm:py-3 sm:text-xs';
                    const stickCls = [
                      stickyHeader ? 'sticky top-0 bg-slate-950 shadow-[inset_0_-1px_0_rgb(30_41_59)]' : '',
                      col.sticky ? 'sticky left-0 bg-slate-950 shadow-[inset_-1px_0_0_rgb(30_41_59)]' : '',
                      col.sticky && stickyHeader ? 'z-30' : stickyHeader || col.sticky ? 'z-20' : '',
                    ].join(' ');
                    return (
                      <th
                        key={col.key}
                        title={col.title}
                        onClick={sortable ? () => toggleSort(col) : undefined}
                        className={`${headPad} text-slate-500 ${alignCls} ${stickCls} ${sortable ? 'cursor-pointer select-none transition hover:text-slate-300' : ''
                          }`}
                      >
                        <span className={`inline-flex items-center ${compact ? 'gap-0.5' : 'gap-1.5'}`}>
                          {col.label}
                          {sortable &&
                            (active ? (
                              sort.dir === 'asc' ? (
                                <ChevronUp className={`${compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} text-indigo-400`} />
                              ) : (
                                <ChevronDown className={`${compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} text-indigo-400`} />
                              )
                            ) : (
                              <ChevronsUpDown className={`${compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} text-slate-600`} />
                            ))}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row, i) => (
                  <tr
                    key={row.id ?? i}
                    onClick={
                      onRowClick
                        ? (e) => {
                          if (e.target.closest('button, a, input, select, textarea, label')) return;
                          onRowClick(row);
                        }
                        : undefined
                    }
                    className={`group border-b border-slate-800/70 transition last:border-0 hover:bg-slate-800/40 ${onRowClick ? 'cursor-pointer' : ''
                      }`}
                  >
                    {displayColumns.map((col) => (
                      <td
                        key={col.key}
                        className={`${compact ? 'px-2 py-2' : 'px-3 py-2.5 sm:px-4 sm:py-3.5'} ${col.sticky ? 'sticky left-0 z-10 bg-slate-900 shadow-[inset_-1px_0_0_rgb(30_41_59)] transition group-hover:bg-[#172033]' : ''} align-middle text-slate-200 ${col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                            ? 'text-center'
                            : ''
                          }`}
                      >
                        {col.render
                          ? col.render(row, safePage * perPage + i)
                          : row[col.key] ?? '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {displayColumns.some((col) => col.footer) && (
                <tfoot>
                  <tr className="border-t border-slate-700 bg-slate-950/40">
                    {displayColumns.map((col, ci) => (
                      <td
                        key={col.key}
                        className={`whitespace-nowrap ${compact ? 'px-2 py-2' : 'px-3 py-2.5 sm:px-4 sm:py-3.5'} ${stickyHeader ? 'sticky bottom-0 bg-slate-950 shadow-[inset_0_1px_0_rgb(51_65_85)]' : ''} ${col.sticky ? `sticky left-0 ${stickyHeader ? 'z-30' : 'z-10'} bg-slate-950` : stickyHeader ? 'z-20' : ''} align-middle font-semibold text-slate-200 ${col.align === 'right'
                          ? 'text-right'
                          : col.align === 'center'
                            ? 'text-center'
                            : ''
                          }`}
                      >
                        {col.footer ? (
                          col.footer(pageRows, sorted)
                        ) : ci === 0 ? (
                          <span className={`uppercase text-slate-400 ${compact ? 'text-[10px] tracking-normal' : 'text-xs tracking-wider'}`}>{footerLabel}</span>
                        ) : null}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>

          {summaryBar ? summaryBar(pageRows, sorted) : null}

          {paginate && (
            <Pagination
              page={safePage}
              totalPages={totalPages}
              onPage={setPage}
              total={total}
              perPage={perPage}
              onPerPage={(n) => {
                setPerPage(n);
                setPage(0);
              }}
              noun={noun}
            />
          )}
        </>
      )}

      {hasFilterUi && !inlineFilters && (
        <FilterDrawer
          open={showFilters}
          onClose={() => setShowFilters(false)}
          title={filterTitle}
          subtitle={filterSubtitle}
          onClear={clearAll}
          onApply={onFilterApply}
        >
          {filterBody}
        </FilterDrawer>
      )}
    </div>
  );
}

/* ---------------------------------- Charts --------------------------------- */

export function BarChart({ data, series }) {
  const max = Math.max(
    1,
    ...data.flatMap((d) => series.map((s) => Number(d[s.key]) || 0))
  );
  return (
    <div className="flex h-52 items-end gap-2">
      {data.map((d) => (
        <div key={d.label ?? d.date} className="flex flex-1 flex-col items-center gap-2">
          <div className="flex h-full w-full items-end justify-center gap-1">
            {series.map((s) => {
              const v = Number(d[s.key]) || 0;
              const h = `${(v / max) * 100}%`;
              return (
                <div
                  key={s.key}
                  title={`${s.label}: ${v.toLocaleString('en-IN')}`}
                  className={`w-full max-w-[14px] rounded-t-md ${s.color} transition-all`}
                  style={{ height: h, minHeight: v > 0 ? '4px' : '0px' }}
                />
              );
            })}
          </div>
          <span className="text-[0.65rem] font-medium text-slate-500">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

export function ChartLegend({ series }) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      {series.map((s) => (
        <span key={s.key} className="flex items-center gap-1.5 text-xs text-slate-400">
          <span className={`h-2.5 w-2.5 rounded-sm ${s.color}`} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

/* --------------------------------- Data hook ------------------------------- */

export function useAdminData(fetcher, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Only the newest request may answer, or a slow response to an earlier filter
  // overwrites the one on screen.
  const latest = useRef(0);

  // `reload({ silent: true })` refetches behind the rows already on screen:
  // no skeleton, and a failure keeps them rather than showing an error. Used
  // when a notification says the list has changed.
  const reload = (options) => {
    if (!fetcher) return;
    const silent = options?.silent === true;
    const request = ++latest.current;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    adminApi(fetcher)
      .then((result) => {
        if (request === latest.current) setData(result);
      })
      .catch((e) => {
        if (request === latest.current && !silent) setError(e.message);
      })
      .finally(() => {
        // Also after a silent reload: it may have overtaken a loud one.
        if (request === latest.current) setLoading(false);
      });
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error, reload, setData };
}

export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
// Dates are shown in full across the console — day, month, year and a
// wall-clock time down to the second. Ops and finance reconcile against these
// strings, and a stamp rounded to the minute loses the ordering of events that
// land in the same minute. `dateStyle`/`timeStyle` cannot be combined with a
// `second` field, so the parts are spelled out explicitly.
//
// The API sends UTC instants. Without an explicit `timeZone` the browser would
// render them in whatever zone the operator's device is set to, so staff in
// different countries would read different times for the same event. Every
// stamp is pinned to IST, matching the player site.
const TIME_ZONE = 'Asia/Kolkata';
const DATE_PARTS = { day: '2-digit', month: 'short', year: 'numeric', timeZone: TIME_ZONE };
const TIME_PARTS = {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
  timeZone: TIME_ZONE,
};

/** "12 Mar 2024, 10:00:45 pm" */
export const fmtDate = (s) => {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { ...DATE_PARTS, ...TIME_PARTS });
};

/** Alias of {@link fmtDate}, for call sites that want to say so. */
export const fmtDateTime = fmtDate;

/** "12 Mar 2024" — only where there is genuinely no time of day to show. */
export const fmtDateOnly = (s) => {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', DATE_PARTS);
};

/** "10:00:45 pm" — the time half, when the date is already shown alongside. */
export const fmtTime = (s) => {
  if (!s) return '—';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', TIME_PARTS);
};
