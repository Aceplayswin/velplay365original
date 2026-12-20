'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, User, FileText, DollarSign, Users, CreditCard, KeyRound, Activity,
  Loader2, SlidersHorizontal, TrendingUp, Pencil, Check, X, Minus, CheckCircle2, Clock,
  Ban, ExternalLink, Calculator, ShieldCheck, Wallet, ClipboardList, ListChecks, CalendarClock, UserCheck,
  Copy, Mail, Phone, CalendarDays, Network, Award, Building2, LogIn, Trash2, ChevronRight,
} from 'lucide-react';
import AdvancedTab from './_components/AdvancedTab';
import PerformanceTab, { DEFAULT_RANGE } from './_components/PerformanceTab';
import StatementsTab from './_components/StatementsTab';
import {
  AdminShell,
  StatusBadge,
  Button,
  Card,
  DataTable,
  Modal,
  ErrorState,
  confirmDialog,
  toast,
  fmtDate,
  fmtDateOnly,
  inr,
  Field,
  Input,
  Select,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { MiniGrid, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'performance', label: 'Performance', icon: TrendingUp },
  { id: 'kyc', label: 'KYC Docs', icon: FileText },
  { id: 'commission', label: 'Commission', icon: DollarSign },
  { id: 'statements', label: 'Statements', icon: Calculator },
  { id: 'users', label: 'Referred Users', icon: Users },
  { id: 'payouts', label: 'Payout History', icon: CreditCard },
  { id: 'activity', label: 'Activity Log', icon: Activity },
  { id: 'advanced', label: 'Portal & Advanced', icon: SlidersHorizontal },
];

const num = (n) => Number(n || 0).toLocaleString('en-IN');
// Plain YYYY-MM-DD dates from the API, anchored in IST like the rest of the console.
const day = (iso) => fmtDateOnly(`${iso}T00:00:00+05:30`);

export default function AffiliateDetailPage() {
  const params = useParams();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('profile');
  const [busy, setBusy] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [password, setPassword] = useState('');
  // Held here so the chosen dates survive a look at another tab.
  const [performanceRange, setPerformanceRange] = useState(DEFAULT_RANGE);

  // `params.id` was read and then thrown away — every id rendered the same
  // hardcoded record. It drives the request now.
  const { data, loading, error, reload } = useAdminData(
    `/api/v1/admin/affiliates/${params.id}`,
    [params.id],
  );

  const submitPassword = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliates/${params.id}/password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      toast.success('Password updated');
      setPasswordOpen(false);
      setPassword('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSuspend = async () => {
    const isSuspending = data.status === 'approved';
    const ok = await confirmDialog({
      title: `${isSuspending ? 'Suspend' : 'Reactivate'} affiliate?`,
      text: isSuspending
        ? `${data.name} loses access and their links stop attributing new signups.`
        : `${data.name} regains access.`,
      confirmText: isSuspending ? 'Suspend' : 'Reactivate',
      danger: isSuspending,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/affiliates/${params.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: isSuspending ? 'suspended' : 'approved' }),
      });
      toast.success(`Affiliate ${isSuspending ? 'suspended' : 'reactivated'}`);
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDelete = async () => {
    const ok = await confirmDialog({
      title: 'Delete affiliate?',
      text: `This permanently removes ${data.name} along with their links, referrals `
        + 'and ledger. It is refused while they are owed unpaid commission.',
      confirmText: 'Delete permanently',
      danger: true,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/affiliates/${params.id}`, { method: 'DELETE' });
      toast.success('Affiliate deleted');
      router.push('/affiliates');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const reviewDoc = async (docId, status) => {
    let reason = null;
    if (status === 'rejected') {
      reason = window.prompt('Why is this document being rejected? The affiliate sees this.');
      if (!reason) return;
    }

    try {
      await adminApi(
        `/api/v1/admin/affiliates/${params.id}/kyc/${docId}/review`,
        { method: 'POST', body: JSON.stringify({ status, reason }) },
      );
      toast.success(`Document ${status}`);
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };


  const saveCommission = async (terms) => {
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliates/${params.id}`, {
        method: 'PATCH',
        body: JSON.stringify(terms),
      });
      toast.success('Commission terms updated');
      reload();
      return true;
    } catch (err) {
      // The API refuses a parent reassignment that would loop the network.
      toast.error(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <AdminShell title="Affiliate">
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
        </div>
      </AdminShell>
    );
  }

  if (error || !data) {
    return (
      <AdminShell title="Affiliate">
        <ErrorState message={error || 'Affiliate not found'} onRetry={reload} />
      </AdminShell>
    );
  }

  // Small counts on the tabs, so the admin knows where attention is needed
  // before opening one.
  const pendingKyc = data.kyc_documents.filter((d) => d.status === 'pending').length;
  const tabBadge = {
    kyc: pendingKyc ? { text: `${pendingKyc} pending`, tone: 'amber' } : null,
    users: data.stats.signups ? { text: num(data.stats.signups) } : null,
    payouts: data.payout_history.length ? { text: num(data.payout_history.length) } : null,
    commission: data.eligibility?.verdict === 'eligible' ? { text: 'Payable', tone: 'emerald' } : null,
  };

  return (
    // AdminShell carries the console's auth guard. Without it this route was
    // reachable by anyone who knew the URL, unlike every other admin page.
    <AdminShell title={data.name} subtitle={`${data.code} · ${data.tier_label} tier`}>
      <div className="space-y-3 sm:space-y-5">
        {/* Identity and actions */}
        <IdentityHeader
          data={data}
          onPassword={() => setPasswordOpen(true)}
          onSuspend={handleSuspend}
          onDelete={handleDelete}
        />

        {/* Lifetime numbers, visible from every tab */}
        <KpiStrip stats={data.stats} />

        {/* Tabs — phones: every tab visible as a 3×3 grid, nothing hidden off-screen */}
        <div role="tablist" className="grid grid-cols-3 gap-1.5 sm:hidden">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            const badge = tabBadge[tab.id];
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex min-h-[3.75rem] flex-col items-center justify-center gap-1 rounded-lg border px-1.5 py-2 text-center text-[11px] font-medium leading-tight transition-colors ${
                  active
                    ? 'border-indigo-500 bg-indigo-500/15 text-white'
                    : 'border-slate-800 bg-slate-900 text-slate-400 active:bg-slate-800'
                }`}
              >
                <tab.icon size={16} className={active ? 'text-indigo-300' : ''} />
                <span className="line-clamp-2">{tab.label}</span>
                {badge && (
                  <span className={`absolute -right-1 -top-1.5 max-w-[calc(100%-0.5rem)] truncate rounded-full px-1.5 py-px text-[10px] font-semibold tabular-nums ring-2 ring-slate-950 ${{
                    amber: 'bg-amber-500 text-slate-950',
                    emerald: 'bg-emerald-500 text-slate-950',
                  }[badge.tone] || 'bg-slate-700 text-slate-200'}`}
                  >
                    {badge.text}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tabs — tablet and up */}
        <div role="tablist" className="scrollbar-hide hidden overflow-x-auto border-b border-slate-800 sm:flex">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            const badge = tabBadge[tab.id];
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={active}
                onClick={(e) => {
                  setActiveTab(tab.id);
                  e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
                }}
                className={`-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors sm:px-4 sm:py-3 ${
                  active
                    ? 'border-indigo-500 text-white'
                    : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <tab.icon size={16} />
                {tab.label}
                {badge && (
                  <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${{
                    amber: 'bg-amber-500/15 text-amber-300',
                    emerald: 'bg-emerald-500/15 text-emerald-300',
                  }[badge.tone] || 'bg-slate-800 text-slate-400'}`}
                  >
                    {badge.text}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        <div role="tabpanel">
          {activeTab === 'profile' && <ProfileTab data={data} />}

          {activeTab === 'performance' && (
            <PerformanceTab
              affiliateId={params.id}
              range={performanceRange}
              onRangeChange={setPerformanceRange}
            />
          )}

          {activeTab === 'kyc' && <KycTab docs={data.kyc_documents} onReview={reviewDoc} />}

          {activeTab === 'commission' && (
            <CommissionTab data={data} onSave={saveCommission} busy={busy} refreshing={loading} />
          )}

          {activeTab === 'statements' && <StatementsTab affiliateId={params.id} />}

          {activeTab === 'users' && <ReferredUsersTab data={data} />}

          {activeTab === 'payouts' && <PayoutsTab rows={data.payout_history} />}

          {activeTab === 'activity' && <ActivityTab rows={data.activity_log} />}

          {activeTab === 'advanced' && <AdvancedTab affiliateId={params.id} />}
        </div>
      </div>

      <Modal
        open={passwordOpen}
        onClose={() => { setPasswordOpen(false); setPassword(''); }}
        title="Change password"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setPasswordOpen(false); setPassword(''); }}>
              Cancel
            </Button>
            <Button form="affiliate-password-form" type="submit" busy={busy}>
              Save password
            </Button>
          </>
        }
      >
        <form id="affiliate-password-form" onSubmit={submitPassword} className="space-y-4">
          <p className="text-sm text-slate-400">
            Set a new password for{' '}
            <span className="font-semibold text-white">{data.name}</span>.
            They will use it the next time they sign in to the affiliate portal.
          </p>
          <Field label="New password">
            <Input
              type="text"
              required
              minLength={8}
              autoFocus
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        </form>
      </Modal>
    </AdminShell>
  );
}

/* ------------------------------ Shared pieces ------------------------------ */

const TIER_STYLE = {
  bronze: { chip: 'bg-orange-500/10 text-orange-300 ring-orange-500/25', ring: 'from-orange-300 via-amber-600 to-orange-900', glow: 'bg-orange-500' },
  silver: { chip: 'bg-slate-300/10 text-slate-200 ring-slate-300/30', ring: 'from-slate-100 via-slate-400 to-slate-700', glow: 'bg-slate-400' },
  gold: { chip: 'bg-yellow-400/10 text-yellow-300 ring-yellow-400/30', ring: 'from-yellow-200 via-yellow-500 to-amber-700', glow: 'bg-yellow-500' },
  platinum: { chip: 'bg-cyan-400/10 text-cyan-200 ring-cyan-400/30', ring: 'from-cyan-100 via-sky-400 to-indigo-600', glow: 'bg-cyan-500' },
};
const DEFAULT_TIER = { chip: 'bg-indigo-500/10 text-indigo-300 ring-indigo-500/25', ring: 'from-indigo-300 via-indigo-500 to-violet-700', glow: 'bg-indigo-500' };

const STATUS_DOT = {
  approved: 'bg-emerald-400',
  active: 'bg-emerald-400',
  pending: 'bg-amber-400',
  suspended: 'bg-rose-500',
  rejected: 'bg-rose-500',
};

const initialsOf = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';

/** Identity card at the top of the page: who the affiliate is, their deal at a glance, and actions. */
function IdentityHeader({ data, onPassword, onSuspend, onDelete }) {
  const [copied, setCopied] = useState(false);
  const tier = TIER_STYLE[String(data.tier_label || '').toLowerCase()] || DEFAULT_TIER;
  const type = data.commission_type;
  const deal = type === 'cpa'
    ? `${inr(data.cpa_amount)} CPA`
    : type === 'hybrid'
      ? `${data.commission_rate ?? 0}% + ${inr(data.cpa_amount)}`
      : `${data.commission_rate ?? 0}% rev share`;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(data.code);
      setCopied(true);
      toast.success('Affiliate code copied');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy the code');
    }
  };

  const facts = [
    { icon: DollarSign, label: 'Deal', value: deal, sub: COMMISSION_TYPE_LABELS[type] ?? type },
    { icon: ShieldCheck, label: 'KYC', value: data.kyc_status ? <StatusBadge status={data.kyc_status} /> : '—' },
    { icon: LogIn, label: 'Last sign-in', value: data.last_login_at ? fmtDateOnly(data.last_login_at) : 'Never' },
    { icon: Network, label: 'Network', value: `Level ${data.commission_tier ?? 1}`, sub: data.parent_name ? `Under ${data.parent_name}` : 'Direct partner' },
  ];

  return (
    <Card className="relative overflow-hidden">
      {/* Decorative backdrop: tier-tinted glow and a fading dot grid */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className={`absolute -left-20 -top-28 h-72 w-72 rounded-full opacity-20 blur-3xl ${tier.glow}`} />
        <div className="absolute -bottom-32 right-0 h-64 w-96 rounded-full bg-indigo-600/15 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(148,163,184,0.09)_1px,transparent_0)] [background-size:18px_18px] [mask-image:linear-gradient(to_right,black,transparent_65%)]" />
      </div>

      {/* Breadcrumb: back to the list, on every screen size */}
      <div className="relative flex items-center justify-between gap-3 px-4 pt-4 sm:px-6 sm:pt-5">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
          <Link
            href="/affiliates"
            aria-label="Back to affiliate list"
            className="group inline-flex shrink-0 items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/70 py-1 pl-1 pr-3 font-medium text-slate-300 backdrop-blur transition hover:border-indigo-500/50 hover:text-white"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-slate-800 text-slate-300 transition group-hover:bg-indigo-600 group-hover:text-white">
              <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" />
            </span>
            Affiliates
          </Link>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-600" />
          <span className="truncate text-slate-500">{data.name}</span>
        </nav>
        {data.id != null && (
          <span className="shrink-0 rounded-full bg-slate-800/70 px-2.5 py-1 font-mono text-[11px] text-slate-400 ring-1 ring-inset ring-slate-700/80">
            ID {data.id}
          </span>
        )}
      </div>

      <div className="relative flex flex-col gap-4 px-4 pb-4 pt-4 sm:px-6 sm:pb-6 sm:pt-5 lg:flex-row lg:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-4 sm:gap-5">
          {/* Avatar with a tier-coloured ring and a status light */}
          <div className="relative shrink-0">
            <div className={`rounded-2xl bg-gradient-to-br p-[2px] shadow-lg shadow-black/40 ${tier.ring}`}>
              <span className="grid h-14 w-14 place-items-center rounded-[14px] bg-gradient-to-br from-indigo-500 via-indigo-600 to-violet-800 font-display text-xl font-bold uppercase tracking-wide text-white sm:h-[4.5rem] sm:w-[4.5rem] sm:text-2xl">
                {initialsOf(data.name)}
              </span>
            </div>
            <span
              title={data.status}
              className={`absolute -bottom-1 -right-1 h-4 w-4 rounded-full ring-[3px] ring-slate-900 ${STATUS_DOT[data.status] || 'bg-slate-500'}`}
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate font-display text-xl font-bold tracking-tight text-white sm:text-[1.7rem]">{data.name}</h2>
              <StatusBadge status={data.status} />
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={copyCode}
                title="Copy affiliate code"
                className="group inline-flex items-center gap-1.5 rounded-md bg-slate-800/80 px-2 py-0.5 font-mono text-[11px] text-slate-300 ring-1 ring-inset ring-slate-700 transition hover:bg-slate-700 hover:text-white"
              >
                {data.code}
                {copied
                  ? <Check className="h-3 w-3 text-emerald-400" />
                  : <Copy className="h-3 w-3 text-slate-500 transition group-hover:text-slate-300" />}
              </button>
              <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${tier.chip}`}>
                <Award className="h-3 w-3" /> {data.tier_label}
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-inset ring-slate-700">
                {data.company_name ? <Building2 className="h-3 w-3 text-slate-500" /> : <User className="h-3 w-3 text-slate-500" />}
                {data.company_name || 'Individual'}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-400 sm:text-sm">
              <a href={`mailto:${data.email}`} className="inline-flex min-w-0 items-center gap-1.5 transition hover:text-indigo-300">
                <Mail className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                <span className="break-all">{data.email}</span>
              </a>
              {data.phone && (
                <a href={`tel:${data.phone}`} className="inline-flex items-center gap-1.5 transition hover:text-indigo-300">
                  <Phone className="h-3.5 w-3.5 shrink-0 text-slate-500" />{data.phone}
                </a>
              )}
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-500" />Joined {fmtDateOnly(data.joined_at)}
              </span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap lg:justify-end">
          <Button variant="secondary" icon={KeyRound} onClick={onPassword} className="bg-slate-900/60 backdrop-blur max-sm:px-2 max-sm:text-xs">
            <span className="sm:hidden">Password</span>
            <span className="hidden sm:inline">Change password</span>
          </Button>
          <Button
            variant="secondary"
            icon={data.status === 'approved' ? Ban : CheckCircle2}
            onClick={onSuspend}
            className="bg-slate-900/60 backdrop-blur max-sm:px-2 max-sm:text-xs"
          >
            {data.status === 'approved' ? 'Suspend' : 'Reactivate'}
          </Button>
          <Button variant="danger" icon={Trash2} onClick={onDelete} className="max-sm:px-2 max-sm:text-xs">Delete</Button>
        </div>
      </div>

      {/* Deal at a glance */}
      <dl className="relative grid grid-cols-2 border-t border-slate-800/80 bg-slate-950/40 sm:grid-cols-4">
        {facts.map((f, i) => (
          <div
            key={f.label}
            className={`flex min-w-0 items-center gap-3 px-4 py-3 sm:px-6 ${i % 2 === 1 ? 'border-l border-slate-800/80' : ''} ${i >= 2 ? 'max-sm:border-t max-sm:border-slate-800/80 sm:border-l' : ''}`}
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-800/80 text-slate-400">
              <f.icon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{f.label}</dt>
              <dd className="truncate text-sm font-semibold text-slate-100">{f.value}</dd>
              {f.sub && <dd className="truncate text-[11px] text-slate-500">{f.sub}</dd>}
            </div>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** One band of lifetime figures, divided by hairlines rather than boxed one by one. */
function KpiStrip({ stats }) {
  const cells = [
    { label: 'Clicks', value: num(stats.clicks) },
    { label: 'Signups', value: num(stats.signups) },
    { label: 'First deposits', value: num(stats.ftds) },
    { label: 'Player deposits', value: inr(stats.total_deposits) },
    { label: 'Bonus', value: inr(stats.total_bonus) },
    { label: 'Commission earned', value: inr(stats.total_earnings), tone: 'text-emerald-400' },
    { label: 'Pending', value: inr(stats.pending_earnings), tone: Number(stats.pending_earnings) ? 'text-amber-400' : undefined },
    { label: 'Paid out', value: inr(stats.paid_earnings) },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-800 bg-slate-800 sm:grid-cols-4 2xl:grid-cols-8">
      {cells.map((c) => (
        <div key={c.label} className="min-w-0 bg-slate-900 px-3 py-2.5 sm:px-4 sm:py-3">
          <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">{c.label}</dt>
          <dd className={`mt-1 truncate text-base font-bold tabular-nums leading-tight sm:text-lg ${c.tone || 'text-white'}`}>{c.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Panel({ title, action, icon: Icon, children, className = '' }) {
  return (
    <Card className={`flex flex-col p-4 sm:p-5 ${className}`}>
      {(title || action) && (
        <div className={`flex items-center justify-between gap-3 ${Icon ? 'mb-2 border-b border-slate-800 pb-3' : 'mb-3'}`}>
          {title && (
            <h3 className="flex items-center gap-2.5 font-semibold text-white">
              {Icon && (
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                  <Icon className="h-3.5 w-3.5" />
                </span>
              )}
              {title}
            </h3>
          )}
          {action}
        </div>
      )}
      {children}
    </Card>
  );
}

/** A label/value row. Values are right-aligned so a column of them scans as one. */
function Row({ label, children, muted = false, sub }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-800/70 py-2 last:border-0 sm:gap-4">
      <dt className="min-w-0 text-xs text-slate-500 sm:shrink-0 sm:text-sm">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className={`text-sm font-medium tabular-nums ${muted ? 'text-slate-600' : 'text-slate-100'}`}>{children}</span>
        {sub && <span className="block text-xs text-slate-500">{sub}</span>}
      </dd>
    </div>
  );
}

const yesNo = (v, yes = 'Yes', no = 'No') => (
  <span className={v ? 'text-emerald-400' : 'text-slate-500'}>{v ? yes : no}</span>
);

/* -------------------------------- Profile tab ------------------------------- */

function ProfileTab({ data }) {
  const s = data.stats;
  const earned = Number(s.total_earnings) || 0;
  const split = [
    { label: 'Pending', value: Number(s.pending_earnings) || 0, cls: 'bg-amber-400', text: 'text-amber-400' },
    { label: 'Approved, not paid', value: Number(s.approved_earnings) || 0, cls: 'bg-sky-400', text: 'text-sky-400' },
    { label: 'Paid out', value: Number(s.paid_earnings) || 0, cls: 'bg-emerald-400', text: 'text-emerald-400' },
  ];
  const splitTotal = split.reduce((t, x) => t + x.value, 0);

  // Layout (xl): Account | Compliance on top, Application across both below,
  // and a right-hand column (Earnings over Payout methods) as tall as both
  // rows, so every card lines up and no grid cell is left empty.
  return (
    <div className="grid gap-3 sm:gap-4 lg:grid-cols-2 xl:grid-cols-3">
      <Panel title="Account" icon={User}>
        <dl>
          <Row label="Affiliate code"><span className="font-mono">{data.code}</span></Row>
          <Row label="Type">{data.company_name || 'Individual'}</Row>
          <Row label="Email"><span className="break-all">{data.email}</span></Row>
          <Row label="Phone">{data.phone || '—'}</Row>
          <Row label="Timezone">{data.timezone || '—'}</Row>
          <Row label="Currency">{data.currency || '—'}</Row>
          <Row label="Joined">{fmtDate(data.joined_at)}</Row>
          <Row label="Last sign-in">{data.last_login_at ? fmtDate(data.last_login_at) : 'Never'}</Row>
        </dl>
      </Panel>

      <Panel title="Compliance & network" icon={ShieldCheck}>
        <dl>
          <Row label="KYC">{data.kyc_status ? <StatusBadge status={data.kyc_status} /> : '—'}</Row>
          <Row label="Two-factor sign-in">{yesNo(data.two_factor_enabled, 'On', 'Off')}</Row>
          <Row label="Onboarding">{yesNo(data.onboarding_complete, 'Complete', 'Not finished')}</Row>
          <Row label="Terms accepted">{data.terms_accepted_at ? fmtDate(data.terms_accepted_at) : <span className="text-slate-500">Not yet</span>}</Row>
          <Row label="Tier"><span className="text-amber-400">{data.tier_label}</span></Row>
          <Row label="Network depth">Level {data.commission_tier}</Row>
          <Row label="Recruited by">
            {data.parent_name
              ? <>{data.parent_name} <span className="font-mono text-xs text-slate-500">#{data.parent_affiliate_id}</span></>
              : 'Direct partner'}
          </Row>
        </dl>
      </Panel>

      {/* Right-hand column */}
      <div className="grid gap-3 sm:gap-4 md:grid-cols-2 lg:col-span-2 xl:col-span-1 xl:row-span-2 xl:flex xl:flex-col">
        <Panel title="Earnings" icon={Wallet}>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Commission earned</p>
            <p className="mt-0.5 font-display text-2xl font-bold tabular-nums text-emerald-400">{inr(earned)}</p>
            {/* Track always shown, so an affiliate with nothing yet still reads as "0 of 0". */}
            <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-slate-800" aria-hidden>
              {splitTotal > 0 && split.map((x) => x.value > 0 && (
                <div key={x.label} className={x.cls} style={{ width: `${(x.value / splitTotal) * 100}%` }} />
              ))}
            </div>
          </div>
          <dl className="mt-2">
            {split.map((x) => (
              <Row key={x.label} label={
                <span className="inline-flex items-center gap-2">
                  <span className={`h-2 w-2 rounded-full ${x.cls}`} />{x.label}
                </span>
              }>
                <span className={x.value ? x.text : 'text-slate-500'}>{inr(x.value)}</span>
              </Row>
            ))}
          </dl>
        </Panel>

        {/* A list, not a single method — an affiliate can register several. */}
        <Panel title="Payout methods" icon={CreditCard} className="xl:flex-1">
          {data.payout_methods.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-800 px-4 py-6 text-center">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-slate-800 text-slate-500">
                <CreditCard className="h-5 w-5" />
              </span>
              <p className="text-sm font-medium text-slate-300">No payout method yet</p>
              <p className="max-w-[16rem] text-xs text-slate-500">The affiliate cannot withdraw until they add one.</p>
            </div>
          ) : (
            <ul className="space-y-2">
              {data.payout_methods.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-sm">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CreditCard className="h-4 w-4 shrink-0 text-slate-500" />
                    <div className="min-w-0">
                      <p className="truncate text-slate-200">{m.label || m.method_type.toUpperCase()}</p>
                      <p className="truncate font-mono text-xs text-slate-500">{m.masked_details}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1.5">
                    {m.is_verified && (
                      <span className="rounded bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-300">Verified</span>
                    )}
                    {m.is_primary && (
                      <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-400">Primary</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Application" icon={ClipboardList} className="lg:col-span-2">
        <dl className="grid gap-x-8 sm:grid-cols-2">
          <Row label="Applied">{data.applied_at ? fmtDate(data.applied_at) : '—'}</Row>
          <Row label="Traffic source">{data.traffic_source || '—'}</Row>
          <Row label="Expected volume">{data.expected_volume || '—'}</Row>
          <Row label="Payment preference">{data.payment_preference || '—'}</Row>
        </dl>
        {data.notes && (
          <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Applicant notes</p>
            <p className="mt-1 whitespace-pre-line text-sm text-slate-300">{data.notes}</p>
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ---------------------------------- KYC tab --------------------------------- */

const isImage = (url = '') => /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url);
const docLabel = (t = '') => t.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function KycTab({ docs, onReview }) {
  const counts = docs.reduce((acc, d) => ({ ...acc, [d.status]: (acc[d.status] || 0) + 1 }), {});
  // Documents waiting for a decision come first; otherwise the API's order is kept.
  const ordered = [...docs].sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1));
  const summary = [
    { label: 'Documents', value: num(docs.length) },
    { label: 'Pending', value: num(counts.pending || 0), tone: counts.pending ? 'text-amber-400' : undefined },
    { label: 'Approved', value: num(counts.approved || 0), tone: counts.approved ? 'text-emerald-400' : undefined },
    { label: 'Rejected', value: num(counts.rejected || 0), tone: counts.rejected ? 'text-rose-400' : undefined },
  ];

  return (
    <div className="space-y-3 sm:space-y-4">
      <SummaryStrip cells={summary} />

      {docs.length === 0 ? (
        <TabEmpty icon={FileText} title="No KYC documents uploaded" hint="Identity and address documents the affiliate uploads from their portal appear here for review." />
      ) : (
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 2xl:grid-cols-4">
        {ordered.map((doc) => {
          // Older payloads used `type` / `uploaded_at`; the API sends these names.
          const type = doc.document_type ?? doc.type;
          const uploaded = doc.created_at ?? doc.uploaded_at;
          const label = docLabel(type) || 'Document';
          const pending = doc.status === 'pending';
          return (
            <Card
              key={doc.id}
              className={`flex min-w-0 flex-col p-3 sm:p-4 ${pending ? 'ring-1 ring-inset ring-amber-500/30' : ''}`}
            >
              <div className="mb-3 flex items-start gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                  <FileText className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-slate-100" title={label}>{label}</p>
                  <p className="truncate text-xs text-slate-500">Uploaded {uploaded ? fmtDate(uploaded) : '—'}</p>
                </div>
                <StatusBadge status={doc.status} />
              </div>

              {doc.file_url ? (
                <a
                  href={doc.file_url}
                  target="_blank"
                  rel="noreferrer"
                  className="group relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-slate-950 text-sm text-slate-400 transition hover:border-slate-600"
                >
                  {isImage(doc.file_url) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={doc.file_url} alt={label} loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]" />
                  ) : (
                    <span className="flex max-w-full flex-col items-center gap-2 px-4 text-center">
                      <span className="grid h-12 w-12 place-items-center rounded-xl bg-slate-800 text-slate-400">
                        <FileText className="h-6 w-6" />
                      </span>
                      <span className="max-w-full truncate text-xs text-slate-300">{doc.original_name || 'Open file'}</span>
                    </span>
                  )}
                  {/* Always shown on touch screens, which have no hover. */}
                  <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-slate-900/90 px-2 py-1 text-[11px] font-semibold text-slate-200 ring-1 ring-slate-700 transition sm:opacity-0 sm:group-hover:opacity-100">
                    <ExternalLink className="h-3 w-3" /> Open
                  </span>
                </a>
              ) : (
                <div className="flex aspect-[4/3] items-center justify-center rounded-lg border border-dashed border-slate-700 text-sm text-slate-500">
                  No file attached
                </div>
              )}

              <div className="mt-3 flex flex-1 flex-col gap-2">
                {doc.status === 'rejected' && doc.rejection_reason && (
                  <p className="rounded-lg border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-xs text-rose-300">
                    <span className="font-semibold">Rejected:</span> {doc.rejection_reason}
                  </p>
                )}
                {doc.reviewed_at && !pending && (
                  <p className="text-xs text-slate-500">Reviewed {fmtDate(doc.reviewed_at)}</p>
                )}
                {pending && (
                  <div className="mt-auto grid grid-cols-2 gap-2 pt-1">
                    <Button variant="success" size="sm" icon={Check} className="py-2" onClick={() => onReview(doc.id, 'approved')}>Approve</Button>
                    <Button variant="danger" size="sm" icon={X} className="py-2" onClick={() => onReview(doc.id, 'rejected')}>Reject</Button>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>
      )}
    </div>
  );
}

/* ----------------------------- Referred users tab --------------------------- */

const playerName = (r) => r.full_name || r.username || r.player_ref;

function PlayerCell({ r }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-800 text-xs font-bold uppercase text-slate-300">
        {String(playerName(r) || '?').slice(0, 1)}
      </span>
      <div className="min-w-0">
        <p className="truncate font-medium text-white">{playerName(r)}</p>
        {(r.username || r.full_name) && <p className="truncate text-xs text-slate-500">{r.username || r.player_ref}</p>}
      </div>
    </div>
  );
}

function ReferredUsersTab({ data }) {
  const rows = data.referred_users;
  const qualified = rows.filter((r) => r.qualified_at).length;
  const deposited = rows.filter((r) => r.ftd_at).length;
  const total = data.stats.signups;
  const sum = (k) => rows.reduce((t, r) => t + Number(r[k] || 0), 0);
  const summary = [
    { label: 'Players', value: num(total) },
    { label: 'Deposited', value: num(deposited), tone: deposited ? 'text-sky-400' : undefined },
    { label: 'Qualified', value: num(qualified), tone: qualified ? 'text-emerald-400' : undefined },
    { label: 'Player deposits', value: inr(sum('lifetime_deposits')) },
    { label: 'Commission', value: inr(sum('lifetime_commission')), tone: 'text-emerald-400' },
  ];

  const mobileCard = (r) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <PlayerCell r={r} />
        <StatusBadge status={r.status} />
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 text-xs">
        {[
          ['Deposits', <span key="d" className="text-emerald-400">{inr(r.lifetime_deposits)}</span>],
          ['Count', r.deposit_count ?? 0],
          ['Bonus', inr(r.bonus)],
          ['Commission', inr(r.lifetime_commission)],
          ['First deposit', r.ftd_at ? fmtDateOnly(r.ftd_at) : '—'],
          ['Qualified', r.qualified_at ? fmtDateOnly(r.qualified_at) : 'Not yet'],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0 bg-slate-950 px-2 py-1.5">
            <dt className="truncate text-[9px] uppercase tracking-wider text-slate-500">{label}</dt>
            <dd className="truncate font-semibold tabular-nums text-slate-200">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] text-slate-500">Signed up {fmtDate(r.signed_up_at)}</p>
    </>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-800 bg-slate-800 sm:grid-cols-3 lg:grid-cols-5">
        {summary.map((c, i) => (
          <div key={c.label} className={`min-w-0 bg-slate-900 px-3 py-2.5 sm:px-4 sm:py-3 ${i === 0 ? 'max-sm:col-span-2' : ''}`}>
            <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">{c.label}</dt>
            <dd className={`mt-1 truncate text-base font-bold tabular-nums leading-tight sm:text-lg ${c.tone || 'text-white'}`}>{c.value}</dd>
          </div>
        ))}
      </dl>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-slate-800 bg-slate-900 px-6 py-12 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
            <Users className="h-6 w-6" />
          </span>
          <p className="mt-4 font-semibold text-white">No players referred yet</p>
          <p className="mt-1 max-w-sm text-sm text-slate-500">
            Players who sign up through this affiliate&apos;s links appear here, with their deposits and commission.
          </p>
        </div>
      ) : (
        <DataTable
          mobileCard={mobileCard}
          searchable
          searchKeys={['full_name', 'username', 'player_ref']}
          searchPlaceholder="Search players by name or username…"
          noun="player"
          emptyMessage="No players match this search"
          columns={[
            { key: 'player_ref', label: 'Player', render: (r) => <PlayerCell r={r} /> },
            { key: 'signed_up_at', label: 'Signed up', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.signed_up_at)}</span> },
            { key: 'ftd_at', label: 'First deposit', render: (r) => (r.ftd_at ? <span className="whitespace-nowrap">{fmtDate(r.ftd_at)}</span> : <span className="text-slate-600">—</span>) },
            { key: 'lifetime_deposits', label: 'Deposits', align: 'right', render: (r) => <span className="tabular-nums text-emerald-400">{inr(r.lifetime_deposits)}</span> },
            { key: 'deposit_count', label: 'Count', align: 'right', render: (r) => <span className="tabular-nums text-slate-300">{r.deposit_count ?? 0}</span> },
            { key: 'bonus', label: 'Bonus', align: 'right', render: (r) => <span className="tabular-nums text-slate-300">{inr(r.bonus)}</span> },
            { key: 'qualified_at', label: 'Qualified', render: (r) => (r.qualified_at
              ? <span className="inline-flex items-center gap-1 whitespace-nowrap text-emerald-400"><Check className="h-3.5 w-3.5" />{fmtDateOnly(r.qualified_at)}</span>
              : <span className="text-slate-600">Not yet</span>) },
            { key: 'lifetime_commission', label: 'Commission', align: 'right', render: (r) => <span className="font-semibold tabular-nums text-white">{inr(r.lifetime_commission)}</span> },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]}
          rows={rows}
        />
      )}
    </div>
  );
}

/* ------------------------------ Payout history tab --------------------------- */

const PAYOUT_GROUP = (status = '') => {
  if (['paid', 'completed', 'success'].includes(status)) return 'paid';
  if (['rejected', 'cancelled', 'canceled', 'failed'].includes(status)) return 'rejected';
  return 'open';
};

function PayoutsTab({ rows = [] }) {
  const total = (g) => rows.filter((r) => PAYOUT_GROUP(r.status) === g).reduce((t, r) => t + Number(r.amount || 0), 0);
  const count = (g) => rows.filter((r) => PAYOUT_GROUP(r.status) === g).length;
  const cells = [
    { label: 'Requests', value: num(rows.length) },
    { label: 'Paid out', value: inr(total('paid')), tone: total('paid') ? 'text-emerald-400' : undefined },
    { label: 'In progress', value: inr(total('open')), tone: total('open') ? 'text-amber-400' : undefined },
    { label: 'Rejected', value: inr(total('rejected')), tone: total('rejected') ? 'text-rose-400' : undefined },
  ];

  const mobileCard = (r) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-display text-lg font-bold tabular-nums text-emerald-400">{inr(r.amount)}</p>
          <p className="truncate text-xs text-slate-400">{r.method_label || '—'}</p>
        </div>
        <StatusBadge status={r.status} />
      </div>
      <MiniGrid items={[
        ['Requested', fmtDate(r.requested_at)],
        ['Processed', r.processed_at ? fmtDate(r.processed_at) : '—'],
      ]}
      />
      {r.reference && <p className="mt-2 truncate font-mono text-[11px] text-slate-500">Ref {r.reference}</p>}
      {r.rejection_reason && (
        <p className="mt-2 rounded-lg border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5 text-xs text-rose-300">{r.rejection_reason}</p>
      )}
    </>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      <SummaryStrip cells={cells} />
      {rows.length === 0 ? (
        <TabEmpty icon={CreditCard} title="No payouts requested yet" hint="Withdrawal requests the affiliate makes from their portal appear here with their status." />
      ) : (
        <DataTable
          mobileCard={mobileCard}
          searchable
          searchKeys={['reference', 'method_label', 'status']}
          searchPlaceholder="Search by reference, method or status…"
          noun="payout"
          emptyMessage="No payouts match this search"
          columns={[
            { key: 'requested_at', label: 'Requested', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.requested_at)}</span> },
            { key: 'processed_at', label: 'Processed', render: (r) => (r.processed_at ? <span className="whitespace-nowrap">{fmtDate(r.processed_at)}</span> : <span className="text-slate-600">—</span>) },
            { key: 'amount', label: 'Amount', align: 'right', render: (r) => <span className="font-bold tabular-nums text-emerald-400">{inr(r.amount)}</span> },
            { key: 'method_label', label: 'Method', render: (r) => (
              <span className="inline-flex items-center gap-2 text-slate-300"><CreditCard className="h-3.5 w-3.5 text-slate-500" />{r.method_label || '—'}</span>
            ) },
            { key: 'reference', label: 'Reference', render: (r) => <span className="font-mono text-xs text-slate-500">{r.reference || '—'}</span> },
            { key: 'status', label: 'Status', render: (r) => (
              <div>
                <StatusBadge status={r.status} />
                {r.rejection_reason && <p className="mt-1 max-w-[16rem] text-xs text-rose-300">{r.rejection_reason}</p>}
              </div>
            ) },
          ]}
          rows={rows}
        />
      )}
    </div>
  );
}

/* ------------------------------- Activity log tab ---------------------------- */

const actorOf = (r) => r.actor_label || r.actor_type || 'System';

function ActivityTab({ rows = [] }) {
  const actors = new Set(rows.map(actorOf));
  const ips = new Set(rows.map((r) => r.ip).filter(Boolean));
  const latest = rows.reduce((m, r) => (!m || r.created_at > m.created_at ? r : m), null);
  const cells = [
    { label: 'Events', value: num(rows.length) },
    { label: 'Last activity', value: latest ? fmtDateOnly(latest.created_at) : '—' },
    { label: 'Actors', value: num(actors.size) },
    { label: 'IP addresses', value: num(ips.size) },
  ];

  const mobileCard = (r) => (
    <>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-800 text-slate-400">
          <Activity className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-white">{r.action}</p>
          <p className="text-xs text-slate-500">{fmtDate(r.created_at)}</p>
        </div>
      </div>
      <MiniGrid
        cols="grid-cols-3"
        items={[
          ['Actor', <span key="a" className="capitalize">{actorOf(r)}</span>],
          ['Target', <span key="t" className="text-amber-400">{r.target || '—'}</span>],
          ['IP', <span key="i" className="font-mono">{r.ip || '—'}</span>],
        ]}
      />
    </>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      <SummaryStrip cells={cells} />
      {rows.length === 0 ? (
        <TabEmpty icon={Activity} title="No activity recorded" hint="Sign-ins, changes and staff actions on this affiliate are logged here." />
      ) : (
        <DataTable
          mobileCard={mobileCard}
          searchable
          searchKeys={['action', 'actor_label', 'target', 'ip']}
          searchPlaceholder="Search actions, actors, IPs…"
          noun="event"
          emptyMessage="No activity matches this search"
          pageSize={20}
          columns={[
            { key: 'created_at', label: 'Time', render: (r) => <span className="whitespace-nowrap text-slate-300">{fmtDate(r.created_at)}</span> },
            { key: 'action', label: 'Action', render: (r) => (
              <span className="inline-flex items-center gap-2 font-medium text-white">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />{r.action}
              </span>
            ) },
            { key: 'actor_label', label: 'Actor', render: (r) => (
              <span className="inline-flex items-center gap-2 capitalize text-slate-300">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-slate-800 text-[10px] font-bold uppercase text-slate-400">
                  {actorOf(r).slice(0, 1)}
                </span>
                {actorOf(r)}
              </span>
            ) },
            { key: 'target', label: 'Target', render: (r) => <span className="text-sm text-amber-400">{r.target || '—'}</span> },
            { key: 'ip', label: 'IP address', render: (r) => <span className="font-mono text-xs text-slate-400">{r.ip || '—'}</span> },
          ]}
          rows={rows}
        />
      )}
    </div>
  );
}

/* ------------------------------- Commission tab ----------------------------- */

const COMMISSION_TYPE_LABELS = {
  revenue_share: 'Revenue Share',
  cpa: 'CPA (Cost Per Action)',
  hybrid: 'Hybrid',
};

const ordinal = (n) => `${n}${(n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;

// One sentence per cycle, shared by the summary and the form.
const settlementHint = (cycle, days = []) => ({
  default: 'Follows the Global Settings auto-approve rule.',
  daily: 'Approved into the balance at every daily run.',
  weekly: 'The previous Mon–Sun week is approved at Monday’s run.',
  monthly: 'The previous month is approved at the run on the 1st.',
  semi_monthly: 'Approved twice a month: on the 1st (for the 16th–end of last month) and the 16th (for the 1st–15th).',
  custom: days.length
    ? `Approved on the ${days.map(ordinal).join(', ')} of each month — everything up to the day before each date.`
    : 'Pick one or more dates below.',
  manual: 'Nothing auto-approves — use Commission Approvals.',
}[cycle]);

/**
 * Per-affiliate commercial terms.
 *
 * Opens on the eligibility checklist beside a read-only summary of the saved
 * terms; Edit swaps in the form, and a successful save (or Cancel) returns.
 */
function CommissionTab({ data, onSave, busy, refreshing }) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <CommissionForm
        data={data}
        busy={busy}
        onCancel={() => setEditing(false)}
        onSave={async (terms) => {
          if (await onSave(terms)) setEditing(false);
        }}
      />
    );
  }

  const e = data.eligibility;
  const onEdit = () => setEditing(true);

  // Aligned card grid: status banner, then equal-height cards row by row.
  return (
    <div className={`space-y-3 transition-opacity sm:space-y-4 ${refreshing ? 'opacity-60' : ''}`}>
      {e && <VerdictBanner e={e} />}

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {e && <CriteriaCard e={e} />}
        {e && <MoneyCard e={e} />}
        <TermsCard data={data} refreshing={refreshing} onEdit={onEdit} className={e ? 'lg:col-span-2 xl:col-span-1' : ''} />
        {!e && <SettlementCard data={data} />}
        {!e && <QualificationCard data={data} />}
      </div>

      {e && (
        <div className="grid gap-3 sm:gap-4 md:grid-cols-2">
          <SettlementCard data={data} />
          <QualificationCard data={data} />
        </div>
      )}

      {e?.players?.gated && <PlayersQualifyingCard players={e.players} />}
    </div>
  );
}

const VERDICT = {
  eligible: { icon: CheckCircle2, cls: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/25' },
  pending: { icon: Clock, cls: 'bg-amber-500/10 text-amber-200 ring-amber-500/25' },
  not_yet: { icon: Clock, cls: 'bg-slate-800/60 text-slate-200 ring-slate-700' },
  blocked: { icon: Ban, cls: 'bg-rose-500/10 text-rose-200 ring-rose-500/25' },
};

// Checks that cannot be judged until some commission exists are shown as
// "not yet", not as failures, so the first real blocker stands out.
const NEEDS_EARNINGS = new Set(['hold', 'threshold']);

const windowLeft = (p) => {
  if (p.days_left == null) return 'No limit';
  if (p.days_left >= 1) return `${p.days_left} day${p.days_left === 1 ? '' : 's'} left`;
  if (p.hours_left >= 1) return `Ends in ${p.hours_left} h`;
  return 'Ends within the hour';
};

// Whether each check passed, failed, or cannot be judged until something is earned.
const checkState = (c, nothingEarned) => (c.ok ? 'ok' : nothingEarned && NEEDS_EARNINGS.has(c.key) ? 'wait' : 'fail');

/** Headline verdict across the top of the tab. */
function VerdictBanner({ e }) {
  const v = VERDICT[e.verdict] || VERDICT.not_yet;
  const met = e.checks.filter((c) => c.ok).length;
  return (
    <div className={`flex flex-col gap-3 rounded-xl px-4 py-4 ring-1 ring-inset sm:flex-row sm:items-center sm:px-5 ${v.cls}`}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-white/5 ring-1 ring-inset ring-white/10">
          <v.icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold leading-snug">{e.headline}</p>
          <p className="text-xs opacity-70">{met} of {e.checks.length} criteria met</p>
        </div>
      </div>
      <div className="flex items-baseline justify-between gap-3 border-t border-white/10 pt-3 sm:block sm:border-0 sm:pt-0 sm:text-right">
        <p className="text-[10px] font-semibold uppercase tracking-wider opacity-70">Earned so far</p>
        <p className="font-display text-xl font-bold tabular-nums">{inr(e.amounts.earned)}</p>
      </div>
    </div>
  );
}

/** The gates between a player's deposit and a withdrawable payout, in order. */
function CriteriaCard({ e }) {
  const nothingEarned = !Number(e.amounts.earned);
  const firstBlocker = e.checks.find((c) => checkState(c, nothingEarned) === 'fail')?.key;
  const met = e.checks.filter((c) => c.ok).length;
  return (
    <Panel
      title="Criteria"
      icon={ListChecks}
      action={(
        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-300">
          {met}/{e.checks.length}
        </span>
      )}
    >
      <ol className="divide-y divide-slate-800/70">
        {e.checks.map((c) => {
          const state = checkState(c, nothingEarned);
          const Icon = { ok: Check, wait: Minus, fail: X }[state];
          return (
            <li key={c.key} className="flex gap-3 py-2.5 first:pt-1 last:pb-0">
              <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${{
                ok: 'bg-emerald-500/15 text-emerald-400',
                wait: 'bg-slate-800 text-slate-500',
                fail: 'bg-rose-500/15 text-rose-400',
              }[state]}`}
              >
                <Icon className="h-3 w-3" strokeWidth={3} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className={`text-sm font-medium ${state === 'wait' ? 'text-slate-400' : 'text-slate-100'}`}>{c.label}</p>
                  {c.key === firstBlocker && (
                    <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                      Blocking
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-500">{c.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

/** Where the affiliate's commission currently sits, and how close it is to payable. */
function MoneyCard({ e }) {
  const a = e.amounts;
  const money = [
    { label: 'Available to withdraw', value: a.available, dot: 'bg-emerald-400', text: 'text-emerald-400' },
    { label: 'Due now — next daily run', value: a.due_now, dot: 'bg-sky-400', text: 'text-sky-400' },
    { label: 'Inside settlement period', value: a.waiting, dot: 'bg-amber-400', text: 'text-amber-400' },
    { label: 'Held for fraud review', value: a.blocked, dot: 'bg-rose-400', text: 'text-rose-400' },
    { label: 'Already paid', value: a.paid, dot: 'bg-slate-400', text: 'text-slate-300' },
  ];
  const pct = Number(a.threshold) ? Math.min(100, (Number(a.available) / Number(a.threshold)) * 100) : 100;

  return (
    <Panel title="Where the money is" icon={Wallet}>
      <dl>
        {money.map((m) => (
          <Row
            key={m.label}
            label={<span className="inline-flex items-center gap-2"><span className={`h-2 w-2 shrink-0 rounded-full ${m.dot}`} />{m.label}</span>}
          >
            <span className={Number(m.value) ? m.text : 'text-slate-600'}>{inr(m.value)}</span>
          </Row>
        ))}
      </dl>

      <div className="mt-auto pt-4">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="mb-2 flex items-baseline justify-between gap-3 text-xs">
            <span className="text-slate-400">Payout threshold <span className="font-semibold text-slate-200">{inr(a.threshold)}</span></span>
            <span className={`shrink-0 font-semibold tabular-nums ${Number(a.short_of_threshold) ? 'text-amber-400' : 'text-emerald-400'}`}>
              {Number(a.short_of_threshold) ? `${inr(a.short_of_threshold)} short` : 'Reached'}
            </span>
          </div>
          <div
            className="h-2 overflow-hidden rounded-full bg-slate-800"
            role="progressbar"
            aria-valuenow={Math.round(pct)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Available balance toward the payout threshold"
          >
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
          </div>
        </div>

        {e.release_schedule.length > 0 && (
          <div className="mt-4">
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Upcoming releases</p>
            <dl>
              {e.release_schedule.map((r) => (
                <Row key={r.date || 'manual'} label={r.date ? day(r.date) : 'Needs manual approval'}>
                  <span className="text-amber-400">{inr(r.amount)}</span>
                </Row>
              ))}
            </dl>
          </div>
        )}
      </div>
    </Panel>
  );
}

/** Players who can still qualify, closest first. */
function PlayersQualifyingCard({ players }) {
  return (
    <Panel
      title="Players still qualifying"
      icon={Users}
      action={(
        <p className="hidden text-xs text-slate-500 sm:block">
          <span className="text-emerald-400">{players.qualified} qualified</span>
          {' · '}{players.in_progress} in progress
          {' · '}{players.expired} can no longer qualify
          {' · '}{players.total} total
        </p>
      )}
    >
      <div className="mb-3 grid grid-cols-4 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 sm:hidden">
        {[
          ['Qualified', players.qualified, 'text-emerald-400'],
          ['In progress', players.in_progress, 'text-white'],
          ['Expired', players.expired, 'text-slate-300'],
          ['Total', players.total, 'text-white'],
        ].map(([label, value, tone]) => (
          <div key={label} className="min-w-0 bg-slate-950/60 px-2 py-2 text-center">
            <p className="truncate text-[9px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
            <p className={`text-sm font-bold tabular-nums ${tone}`}>{num(value)}</p>
          </div>
        ))}
      </div>
      {players.progress.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-800 px-4 py-6 text-center text-sm text-slate-500">No player is still qualifying right now.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border border-slate-800">
          {/* Phones: one card per player instead of a six-column table. */}
          <ul className="divide-y divide-slate-800 md:hidden">
            {players.progress.map((p, i) => (
              <li key={i} className="px-3 py-2.5 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate font-medium text-slate-200">{p.player_ref}</span>
                  <span className={`shrink-0 text-xs ${p.days_left === 0 ? 'text-rose-300' : 'text-slate-400'}`}>{windowLeft(p)}</span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs tabular-nums">
                  <div>
                    <dt className="text-slate-500">Deposited</dt>
                    <dd className="text-white">{inr(p.deposits)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Still needs</dt>
                    <dd>
                      {Number(p.deposits_needed) > 0
                        ? <span className="text-amber-400">{inr(p.deposits_needed)}</span>
                        : <span className="inline-flex items-center gap-1 text-emerald-400"><Check className="h-3.5 w-3.5" /> Met</span>}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Deposits used</dt>
                    <dd className="text-white">{p.deposit_count}{players.deposit_limit > 0 && ` of ${players.deposit_limit}`}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Deposits left</dt>
                    <dd className={p.deposits_left === 1 ? 'text-rose-300' : 'text-slate-300'}>
                      {p.deposits_left == null ? 'No limit' : p.deposits_left}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <thead className="bg-slate-950/40 text-left text-xs text-slate-500">
              <tr>
                <th className="px-3 py-2 font-medium">Player</th>
                <th className="px-3 py-2 text-right font-medium">Deposited</th>
                <th className="px-3 py-2 text-right font-medium">Still needs</th>
                <th className="px-3 py-2 text-right font-medium">Deposits used</th>
                <th className="px-3 py-2 text-right font-medium">Deposits left</th>
                <th className="px-3 py-2 text-right font-medium">Window</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 tabular-nums">
              {players.progress.map((p, i) => (
                <tr key={i} className="hover:bg-slate-800/30">
                  <td className="px-3 py-2 text-slate-200">{p.player_ref}</td>
                  <td className="px-3 py-2 text-right text-white">{inr(p.deposits)}</td>
                  <td className="px-3 py-2 text-right">
                    {Number(p.deposits_needed) > 0
                      ? <span className="text-amber-400">{inr(p.deposits_needed)}</span>
                      : <Check className="ml-auto h-4 w-4 text-emerald-400" aria-label="Met" />}
                  </td>
                  <td className="px-3 py-2 text-right text-white">
                    {p.deposit_count}{players.deposit_limit > 0 && ` of ${players.deposit_limit}`}
                  </td>
                  <td className={`px-3 py-2 text-right ${p.deposits_left === 1 ? 'text-rose-300' : 'text-slate-400'}`}>
                    {p.deposits_left == null ? 'No limit' : p.deposits_left}
                  </td>
                  <td className={`px-3 py-2 text-right ${p.days_left === 0 ? 'text-rose-300' : 'text-slate-400'}`}>
                    {windowLeft(p)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          {players.in_progress > players.progress.length && (
            <p className="border-t border-slate-800 px-3 py-2 text-xs text-slate-500">
              Showing the {players.progress.length} closest to qualifying of {players.in_progress}. The full list is on Referred Users.
            </p>
          )}
        </div>
      )}
    </Panel>
  );
}

function TermsCard({ data, refreshing, onEdit, className = '' }) {
  const type = data.commission_type;
  const revShareUnused = type === 'cpa';
  const cpaUnused = type === 'revenue_share';

  return (
    <Panel
      className={className}
      icon={DollarSign}
      title={(
        <span className="flex items-center gap-2">
          Commission terms
          {refreshing && <Loader2 className="h-4 w-4 animate-spin text-slate-500" />}
        </span>
      )}
      action={(
        <Button variant="secondary" size="sm" icon={Pencil} onClick={onEdit} disabled={refreshing}>
          Edit
        </Button>
      )}
    >
      <dl>
        <Row label="Type">{COMMISSION_TYPE_LABELS[type] ?? type ?? '—'}</Row>
        <Row label="Tier"><span className="text-amber-400">{data.tier_label || '—'}</span></Row>
        <Row label="Rev share" muted={revShareUnused} sub={revShareUnused ? 'Not used for CPA' : undefined}>
          {data.commission_rate ?? 0}%
        </Row>
        <Row label="CPA amount" muted={cpaUnused} sub={cpaUnused ? 'Not used for revenue share' : undefined}>
          {inr(data.cpa_amount)}
        </Row>
        <Row label="Override to parent" sub={data.parent_name ? `Paid to ${data.parent_name}` : 'No parent'}>
          {data.override_rate ?? 0}%
        </Row>
        <Row label="Payout threshold">{inr(data.payout_threshold)}</Row>
        <Row label="Parent affiliate">
          {data.parent_affiliate_id
            ? <>{data.parent_name || 'Affiliate'} <span className="font-mono text-xs text-slate-500">#{data.parent_affiliate_id}</span></>
            : 'Direct partner'}
        </Row>
      </dl>
    </Panel>
  );
}

function SettlementCard({ data }) {
  const cycle = data.settlement_cycle ?? 'default';
  const cycleLabel = data.settlement_options?.find((o) => o.value === cycle)?.label ?? 'Programme default';
  return (
    <Panel title="Settlement" icon={CalendarClock}>
      <div className="flex flex-1 flex-col gap-3">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Cycle</p>
          <p className="mt-0.5 text-base font-semibold text-white">{cycleLabel}</p>
        </div>
        <p className="text-sm text-slate-400">{settlementHint(cycle, data.settlement_days ?? [])}</p>
        {data.settlement_next_at && (
          <dl className="mt-auto">
            <Row label="Next settlement">{day(data.settlement_next_at)}</Row>
          </dl>
        )}
      </div>
    </Panel>
  );
}

function QualificationCard({ data }) {
  const minDeposit = data.min_deposit ?? 4000;
  const minRedeposits = data.min_redeposits ?? 5;
  const qualificationDays = data.qualification_period_days ?? 15;
  const deposits = `${minRedeposits} ${Number(minRedeposits) === 1 ? 'deposit' : 'deposits'}`;
  return (
    <Panel title="Player qualification" icon={UserCheck}>
      <div className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800">
        {[
          ['Min. deposit', inr(minDeposit)],
          ['Within first', deposits],
          ['Window', `${qualificationDays} ${Number(qualificationDays) === 1 ? 'day' : 'days'}`],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0 bg-slate-950/60 px-3 py-2.5">
            <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
            <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-white">{value}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-sm text-slate-400">
        A player counts once their deposits add up to at least {inr(minDeposit)} within their
        first {deposits}, inside {qualificationDays} days of signup.
      </p>
    </Panel>
  );
}

/**
 * The edit form. Zero means "inherit the programme default".
 *
 * Mounted fresh each time Edit is pressed, so it always starts from the
 * terms currently saved rather than from a previous, abandoned edit.
 */
function CommissionForm({ data, onSave, onCancel, busy }) {
  const [terms, setTerms] = useState({
    commissionType: data.commission_type,
    commissionRate: data.commission_rate,
    cpaAmount: data.cpa_amount,
    overrideRate: data.override_rate,
    tierLabel: data.tier_label,
    payoutThreshold: data.payout_threshold,
    minDeposit: data.min_deposit ?? 4000,
    minRedeposits: data.min_redeposits ?? 5,
    qualificationPeriodDays: data.qualification_period_days ?? 15,
    parentAffiliateId: data.parent_affiliate_id ?? '',
    settlementCycle: data.settlement_cycle ?? 'default',
    settlementDays: data.settlement_days ?? [],
  });

  const toggleDay = (d) => setTerms((prev) => ({
    ...prev,
    settlementDays: prev.settlementDays.includes(d)
      ? prev.settlementDays.filter((x) => x !== d)
      : [...prev.settlementDays, d].sort((x, y) => x - y),
  }));

  const set = (key) => (e) => setTerms({ ...terms, [key]: e.target.value });

  // Only the active model’s rate is editable; the other stays visible but locked.
  // Hybrid keeps both open. Values are preserved so switching type doesn’t wipe them.
  const revShareLocked = terms.commissionType === 'cpa';
  const cpaLocked = terms.commissionType === 'revenue_share';
  const fullRow = 'sm:col-span-2 xl:col-span-3 2xl:col-span-4';

  return (
    <Card className="p-4 sm:p-6">
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(terms);
        }}
      >
        <h3 className="font-semibold text-white">Edit commission terms</h3>

        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          <Field label="Commission type">
            <Select value={terms.commissionType} onChange={set('commissionType')}>
              <option value="revenue_share">Revenue Share</option>
              <option value="cpa">CPA (Cost Per Action)</option>
              <option value="hybrid">Hybrid</option>
            </Select>
          </Field>

          <Field label="Tier">
            <Select value={terms.tierLabel} onChange={set('tierLabel')}>
              <option>Bronze</option>
              <option>Silver</option>
              <option>Gold</option>
              <option>Platinum</option>
            </Select>
          </Field>

          <Field label="Rev share (%)">
            <Input
              type="number"
              min="0"
              max="100"
              step="0.5"
              value={terms.commissionRate}
              onChange={set('commissionRate')}
              readOnly={revShareLocked}
              className={revShareLocked ? 'cursor-not-allowed opacity-60' : ''}
              title={revShareLocked ? 'Not used for CPA commission' : undefined}
            />
          </Field>

          <Field label="CPA amount (₹)">
            <Input
              type="number"
              min="0"
              value={terms.cpaAmount}
              onChange={set('cpaAmount')}
              readOnly={cpaLocked}
              className={cpaLocked ? 'cursor-not-allowed opacity-60' : ''}
              title={cpaLocked ? 'Not used for revenue share commission' : undefined}
            />
          </Field>

          <Field label={`Override to parent (%)${data.parent_name ? ` — ${data.parent_name}` : ''}`}>
            <Input type="number" min="0" max="100" step="0.5" value={terms.overrideRate} onChange={set('overrideRate')} />
          </Field>

          <Field label="Payout threshold (₹)">
            <Input type="number" min="0" value={terms.payoutThreshold} onChange={set('payoutThreshold')} />
          </Field>

          {/* When calculated commission is approved into the withdrawable balance.
              Commission itself is still calculated once a day. */}
          <Field label="Settlement cycle" className="sm:col-span-2">
            <Select value={terms.settlementCycle} onChange={set('settlementCycle')}>
              {(data.settlement_options ?? [{ value: 'default', label: 'Programme default' }]).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
            <p className="mt-1.5 text-xs text-slate-500">
              {settlementHint(terms.settlementCycle, terms.settlementDays)}
              {terms.settlementCycle === data.settlement_cycle && data.settlement_next_at
                ? ` Next: ${day(data.settlement_next_at)}.` : ''}
            </p>
          </Field>

          {terms.settlementCycle === 'custom' && (
            <div className={fullRow}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Settlement dates (day of the month)
              </p>
              <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-[repeat(16,minmax(0,1fr))]">
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => {
                  const on = terms.settlementDays.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleDay(d)}
                      className={`rounded-md border py-1.5 text-xs font-semibold transition-colors ${
                        on
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500 hover:text-slate-200'
                      }`}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Up to 10 dates. A date a month does not have (29–31) settles on that month&apos;s last day.
              </p>
            </div>
          )}

          <div className={`${fullRow} border-t border-slate-800 pt-5`}>
            <p className="text-sm font-semibold text-white">Player qualification</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Commission is processed for a player only once their deposits reach the minimum
              amount within their first this-many deposits, inside this many days of signup.
            </p>
          </div>

          <Field label="Minimum deposit (₹)">
            <Input type="number" min="0" value={terms.minDeposit} onChange={set('minDeposit')} />
          </Field>

          <Field label="Within first (deposits)">
            <Input type="number" min="0" step="1" value={terms.minRedeposits} onChange={set('minRedeposits')} />
          </Field>

          <Field label="Qualification period (days)">
            <Input type="number" min="0" step="1" value={terms.qualificationPeriodDays} onChange={set('qualificationPeriodDays')} />
          </Field>

          <Field label="Parent affiliate ID" className={`${fullRow} border-t border-slate-800 pt-5`}>
            <Input
              type="number"
              placeholder="Blank for a direct partner"
              value={terms.parentAffiliateId}
              onChange={set('parentAffiliateId')}
              className="max-w-sm"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Reassigning the parent moves this affiliate in the network tree. A change
              that would create a loop is refused.
            </p>
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-2 border-t border-slate-800 pt-5 sm:flex sm:justify-end">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" busy={busy}>
            <span className="sm:hidden">Save</span>
            <span className="hidden sm:inline">Save commission terms</span>
          </Button>
        </div>
      </form>
    </Card>
  );
}
