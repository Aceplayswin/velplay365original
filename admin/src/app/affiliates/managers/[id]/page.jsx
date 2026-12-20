'use client';

// One affiliate manager, presented like the affiliate detail screen. Manager
// commission is always named separately from the assigned affiliates' earnings.

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Calculator, CalendarDays, Check, ChevronRight, Coins, Copy,
  DollarSign, Gift, LayoutDashboard, LogIn, Mail, MousePointerClick, Pencil, Percent, Phone, Scale,
  TrendingUp, UserCog, UserPlus, Users,
} from 'lucide-react';
import {
  AdminShell, Button, Card, DataTable, ErrorState, Field, Input, Modal, Select,
  StatusBadge, fmtDate, fmtDateOnly, inr, toast, useAdminData,
} from '@/components/admin/AdminShell';
import { MiniGrid, Panel, Row, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';
import { adminApi } from '@/services/adminApi';
import { AFFILIATE_COLUMNS, WinLoss } from '../../_components/affiliateColumns';
import { useDateRange } from '../_components/dateRange';

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'commission', label: 'Commission', icon: DollarSign },
  { id: 'affiliates', label: 'Assigned Affiliates', icon: Users },
];

const fmtCount = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';
const STATUS_DOT = { active: 'bg-emerald-400', suspended: 'bg-rose-500' };

export default function AffiliateManagerDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('overview');
  const [editingCommission, setEditingCommission] = useState(false);
  const dates = useDateRange();
  const { data, loading, error, reload } = useAdminData(
    `/api/v1/admin/affiliate-managers/${id}?${dates.query}`,
    [id, dates.query],
  );

  if (error) {
    return (
      <AdminShell title="Affiliate Manager" subtitle="Manager details">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  const summary = data?.summary;
  const kpis = data ? [
    { label: 'Affiliates', value: fmtCount(data.assigned_count) },
    { label: 'Clicks', value: fmtCount(summary.clicks) },
    { label: 'Signups', value: fmtCount(summary.signups) },
    { label: 'Deposits', value: inr(summary.deposits) },
    { label: 'Affiliate commission', value: inr(summary.affiliate_commission) },
    { label: 'Manager commission', value: inr(summary.manager_commission), tone: 'text-emerald-400' },
  ] : [];

  return (
    <AdminShell title={data?.name ?? 'Affiliate Manager'} subtitle={data?.login_id ?? 'Manager details'}>
      <div className="space-y-3 sm:space-y-4">
        {data && (
          <>
            <ManagerHeader data={data} onEditCommission={() => setEditingCommission(true)} />

            {/* One date range for the whole page: figures, commission and affiliates */}
            <div className={`flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900 p-2 transition-opacity sm:flex-row sm:flex-wrap sm:items-center ${loading ? 'opacity-70' : ''}`}>
              {dates.bar}
            </div>

            <SummaryStrip cells={kpis} cols="sm:grid-cols-3 xl:grid-cols-6" />

            {/* Tabs — phones: a row of icon buttons; tablet and up: underline bar */}
            <div role="tablist" className="grid grid-cols-3 gap-1.5 sm:hidden">
              {TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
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
                    {tab.id === 'affiliates' && data.assigned_count > 0 && (
                      <span className="absolute -right-1 -top-1.5 rounded-full bg-slate-700 px-1.5 py-px text-[10px] font-semibold tabular-nums text-slate-200 ring-2 ring-slate-950">
                        {data.assigned_count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <div role="tablist" className="scrollbar-hide hidden overflow-x-auto border-b border-slate-800 sm:flex">
              {TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={`-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
                      active
                        ? 'border-indigo-500 text-white'
                        : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <tab.icon size={16} />
                    {tab.label}
                    {tab.id === 'affiliates' && data.assigned_count > 0 && (
                      <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-400">
                        {data.assigned_count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div role="tabpanel">
              {activeTab === 'overview' && <OverviewTab data={data} />}
              {activeTab === 'commission' && (
                <CommissionTab data={data} onEdit={() => setEditingCommission(true)} />
              )}
              {activeTab === 'affiliates' && (
                <AffiliatesTab
                  rows={data.affiliates ?? []}
                  loading={loading}
                  onOpen={(r) => router.push(`/affiliates/${r.id}`)}
                />
              )}
            </div>

            {editingCommission && (
              <CommissionModal
                data={data}
                onClose={() => setEditingCommission(false)}
                onSaved={() => { setEditingCommission(false); reload(); }}
              />
            )}
          </>
        )}
        {!data && !error && <Card className="p-8 text-center text-sm text-slate-400">Loading manager...</Card>}
      </div>
    </AdminShell>
  );
}

/** Identity card: breadcrumb back to the list, avatar, login ID, deal chip, contact line. */
function ManagerHeader({ data, onEditCommission }) {
  const [copied, setCopied] = useState(false);
  const enabled = data.commission_model !== 'none';

  const copyLogin = async () => {
    try {
      await navigator.clipboard.writeText(data.login_id);
      setCopied(true);
      toast.success('Login ID copied');
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('Could not copy the login ID');
    }
  };

  return (
    <Card className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-20 -top-28 h-72 w-72 rounded-full bg-violet-500 opacity-20 blur-3xl" />
        <div className="absolute -bottom-32 right-0 h-64 w-96 rounded-full bg-indigo-600/15 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,rgba(148,163,184,0.09)_1px,transparent_0)] [background-size:18px_18px] [mask-image:linear-gradient(to_right,black,transparent_65%)]" />
      </div>

      {/* Breadcrumb */}
      <div className="relative flex items-center justify-between gap-3 px-4 pt-4 sm:px-6 sm:pt-5">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
          <Link
            href="/affiliates/managers"
            aria-label="Back to affiliate managers"
            className="group inline-flex shrink-0 items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/70 py-1 pl-1 pr-3 font-medium text-slate-300 backdrop-blur transition hover:border-indigo-500/50 hover:text-white"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-slate-800 text-slate-300 transition group-hover:bg-indigo-600 group-hover:text-white">
              <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" />
            </span>
            Managers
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
          <div className="relative shrink-0">
            <div className="rounded-2xl bg-gradient-to-br from-violet-300 via-indigo-500 to-violet-800 p-[2px] shadow-lg shadow-black/40">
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
                onClick={copyLogin}
                title="Copy login ID"
                className="group inline-flex items-center gap-1.5 rounded-md bg-slate-800/80 px-2 py-0.5 font-mono text-[11px] text-slate-300 ring-1 ring-inset ring-slate-700 transition hover:bg-slate-700 hover:text-white"
              >
                {data.login_id}
                {copied
                  ? <Check className="h-3 w-3 text-emerald-400" />
                  : <Copy className="h-3 w-3 text-slate-500 transition group-hover:text-slate-300" />}
              </button>
              <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
                enabled ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/25' : 'bg-slate-800/80 text-slate-400 ring-slate-700'}`}
              >
                <Percent className="h-3 w-3" />
                {enabled ? `${data.commission_rate}% of affiliate commission` : 'No manager commission'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-300 ring-1 ring-inset ring-indigo-500/20">
                <Users className="h-3 w-3" /> {fmtCount(data.assigned_count)} affiliate{data.assigned_count === 1 ? '' : 's'}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-400 sm:text-sm">
              {data.email && (
                <a href={`mailto:${data.email}`} className="inline-flex min-w-0 items-center gap-1.5 transition hover:text-indigo-300">
                  <Mail className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  <span className="break-all">{data.email}</span>
                </a>
              )}
              {data.phone && (
                <a href={`tel:${data.phone}`} className="inline-flex items-center gap-1.5 transition hover:text-indigo-300">
                  <Phone className="h-3.5 w-3.5 shrink-0 text-slate-500" />{data.phone}
                </a>
              )}
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 shrink-0 text-slate-500" />Created {fmtDateOnly(data.created_at)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <LogIn className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                {data.last_login_at ? `Last login ${fmtDateOnly(data.last_login_at)}` : 'Never signed in'}
              </span>
            </div>
          </div>
        </div>

        <Button variant="secondary" icon={Pencil} onClick={onEditCommission} className="w-full bg-slate-900/60 backdrop-blur sm:w-auto">
          Edit commission
        </Button>
      </div>
    </Card>
  );
}

function OverviewTab({ data }) {
  const summary = data.summary;
  const metrics = [
    { label: 'Player deposits', value: inr(summary.deposits), icon: ArrowDownToLine },
    { label: 'Bonus', value: inr(summary.bonus), icon: Gift },
    { label: 'Withdrawals', value: inr(summary.withdrawals), icon: ArrowUpFromLine },
    { label: 'Stake', value: inr(summary.stake), icon: Coins },
    { label: 'Clicks', value: fmtCount(summary.clicks), icon: MousePointerClick },
    { label: 'Signups', value: fmtCount(summary.signups), icon: UserPlus },
    { label: 'FTDs', value: fmtCount(summary.ftds), icon: Users },
    { label: 'Win/Loss', value: <WinLoss value={summary.win_loss} />, icon: Scale },
  ];

  return (
    <div className="grid gap-3 sm:gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Panel title="Performance" icon={TrendingUp}>
        <div className="grid flex-1 grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 sm:grid-cols-4">
          {metrics.map((m) => (
            <div key={m.label} className="flex min-w-0 flex-col justify-between gap-3 bg-slate-950/60 p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">{m.label}</p>
                <m.icon className="h-4 w-4 shrink-0 text-indigo-400" />
              </div>
              <div className="truncate text-base font-bold tabular-nums text-white sm:text-lg">{m.value}</div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Manager profile" icon={UserCog}>
        <dl>
          <Row label="Login ID"><span className="font-mono">{data.login_id}</span></Row>
          <Row label="Email"><span className="break-all">{data.email || '—'}</span></Row>
          <Row label="Phone">{data.phone || '—'}</Row>
          <Row label="Status"><StatusBadge status={data.status} /></Row>
          <Row label="Last login">{fmtDate(data.last_login_at)}</Row>
          <Row label="Created">{fmtDate(data.created_at)}</Row>
        </dl>
      </Panel>
    </div>
  );
}

function CommissionTab({ data, onEdit }) {
  const enabled = data.commission_model !== 'none';
  const rate = Number(data.commission_rate || 0);
  const rows = useMemo(
    () => (data.affiliates ?? []).map((affiliate) => {
      const affiliateCommission = Number(affiliate.total_earnings || 0);
      return {
        ...affiliate,
        affiliate_commission: affiliateCommission,
        manager_commission: enabled ? affiliateCommission * rate / 100 : 0,
      };
    }),
    [data.affiliates, enabled, rate],
  );

  const columns = [
    {
      key: 'name', label: 'Affiliate',
      render: (r) => (
        <div className="min-w-0">
          <Link href={`/affiliates/${r.id}`} className="block truncate font-medium text-white hover:text-indigo-300">{r.name}</Link>
          <p className="truncate font-mono text-xs text-slate-500">{r.code}</p>
        </div>
      ),
    },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'affiliate_commission', label: 'Affiliate commission', align: 'right', render: (r) => <span className="font-semibold tabular-nums text-slate-200">{inr(r.affiliate_commission)}</span> },
    { key: 'manager_rate', label: 'Manager rate', align: 'right', render: () => <span className="tabular-nums">{enabled ? `${rate}%` : 'Not enabled'}</span> },
    { key: 'manager_commission', label: 'Manager commission', align: 'right', render: (r) => <span className="font-bold tabular-nums text-emerald-400">{inr(r.manager_commission)}</span> },
  ];

  const mobileCard = (r) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium text-white">{r.name}</p>
          <p className="truncate font-mono text-xs text-slate-500">{r.code}</p>
        </div>
        <StatusBadge status={r.status} />
      </div>
      <MiniGrid
        cols="grid-cols-3"
        items={[
          ['Affiliate comm.', inr(r.affiliate_commission)],
          ['Rate', enabled ? `${rate}%` : 'Off'],
          ['Manager comm.', <span key="m" className="text-emerald-400">{inr(r.manager_commission)}</span>],
        ]}
      />
    </>
  );

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid gap-3 sm:gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel title="Commission calculation" icon={Calculator}>
          <div className="grid gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 sm:grid-cols-3">
            {[
              ['Affiliate commission base', inr(data.summary.affiliate_commission), 'text-white'],
              ['Manager rate', enabled ? `${rate}%` : 'Not enabled', enabled ? 'text-white' : 'text-slate-500'],
              ['Manager commission', inr(data.summary.manager_commission), 'text-emerald-400'],
            ].map(([label, value, tone]) => (
              <div key={label} className="min-w-0 bg-slate-950/60 px-4 py-3">
                <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">{label}</p>
                <p className={`mt-1 truncate text-lg font-bold tabular-nums sm:text-xl ${tone}`}>{value}</p>
              </div>
            ))}
          </div>

          <div className="mt-auto pt-4">
            {enabled ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs sm:gap-2 sm:text-sm">
                <span className="rounded-md bg-slate-800/80 px-2.5 py-1 font-semibold tabular-nums text-slate-200 ring-1 ring-inset ring-slate-700">
                  {inr(data.summary.affiliate_commission)}
                </span>
                <span className="font-semibold text-slate-500">×</span>
                <span className="rounded-md bg-indigo-500/10 px-2.5 py-1 font-semibold tabular-nums text-indigo-300 ring-1 ring-inset ring-indigo-500/20">{rate}%</span>
                <span className="font-semibold text-slate-500">=</span>
                <span className="rounded-md bg-emerald-500/10 px-2.5 py-1 font-bold tabular-nums text-emerald-300 ring-1 ring-inset ring-emerald-500/25">
                  {inr(data.summary.manager_commission)}
                </span>
              </div>
            ) : (
              <p className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2.5 text-sm text-slate-400">
                Manager commission is disabled. Affiliate commission continues to belong to each affiliate and is unchanged.
              </p>
            )}
          </div>
        </Panel>

        <Panel
          title="Manager commission terms"
          icon={DollarSign}
          action={<Button variant="secondary" size="sm" icon={Pencil} onClick={onEdit}>Edit</Button>}
        >
          <dl>
            <Row label="Model">{enabled ? '% of affiliate commission' : 'No manager commission'}</Row>
            <Row label="Rate">{enabled ? `${rate}%` : '—'}</Row>
            <Row label="Assigned affiliates">{fmtCount(data.assigned_count)}</Row>
            <Row label="Currency">INR</Row>
          </dl>
          <p className="mt-auto pt-3 text-xs leading-5 text-slate-500">
            Stored on the manager only. Editing does not change any affiliate&apos;s plan, rate, ledger or balance.
          </p>
        </Panel>
      </div>

      <section className="space-y-3">
        <h3 className="font-semibold text-white">Commission by affiliate</h3>
        {rows.length === 0 ? (
          <TabEmpty icon={DollarSign} title="No affiliate commission in this period" hint="Assign affiliates or choose a wider date range." />
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            mobileCard={mobileCard}
            searchable
            searchKeys={['name', 'code', 'email']}
            searchPlaceholder="Search affiliates..."
            noun="affiliate"
            pageSize={15}
            emptyMessage="No affiliates match this search"
          />
        )}
      </section>
    </div>
  );
}

function AffiliatesTab({ rows, loading, onOpen }) {
  const columns = AFFILIATE_COLUMNS.map(({ filter: _filter, ...col }) => col);

  // Phone card built from the table's own column renders, so both views match.
  const byKey = Object.fromEntries(columns.map((c) => [c.key, c]));
  const cell = (key, row) => byKey[key]?.render?.(row) ?? row[key] ?? '—';
  const figures = ['clicks', 'signups', 'ftds', 'total_deposits', 'total_withdrawals', 'total_win_loss'].filter((k) => byKey[k]);
  const mobileCard = (r) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">{cell('name', r)}</div>
        <div className="shrink-0">{cell('status', r)}</div>
      </div>
      {byKey.total_earnings && (
        <div className="mt-2.5 flex items-center justify-between gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Commission</span>
          <div className="text-right text-sm">{cell('total_earnings', r)}</div>
        </div>
      )}
      <MiniGrid cols="grid-cols-3" items={figures.map((k) => [byKey[k].label, cell(k, r)])} />
    </>
  );

  if (!loading && rows.length === 0) {
    return <TabEmpty icon={Users} title="No affiliates assigned" hint="Use Assign on the managers list to give this manager affiliates." />;
  }

  return (
    <DataTable
      columns={columns}
      rows={rows}
      loading={loading}
      mobileCard={mobileCard}
      onRowClick={onOpen}
      searchable
      searchKeys={['name', 'company', 'email']}
      searchPlaceholder="Search by name, company, email..."
      noun="affiliate"
      pageSize={15}
      emptyMessage="No affiliates match this search"
    />
  );
}

function CommissionModal({ data, onClose, onSaved }) {
  const [form, setForm] = useState({
    commissionModel: data.commission_model || 'none',
    commissionRate: String(data.commission_rate || 0),
  });
  const [busy, setBusy] = useState(false);
  const enabled = form.commissionModel !== 'none';

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliate-managers/${data.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          commissionModel: form.commissionModel,
          commissionRate: enabled ? Number(form.commissionRate) : 0,
        }),
      });
      toast.success('Manager commission terms updated');
      onSaved();
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open size="md" onClose={onClose}
      title="Edit manager commission"
      subtitle="This changes only the affiliate manager's commission terms."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button form="manager-commission-form" type="submit" busy={busy}>Save commission terms</Button>
        </>
      }
    >
      <form id="manager-commission-form" onSubmit={submit} className="space-y-4">
        <Field label="Commission model" required>
          <Select value={form.commissionModel} onChange={(e) => setForm((current) => ({ ...current, commissionModel: e.target.value }))}>
            <option value="none">No manager commission</option>
            <option value="affiliate_commission_percentage">Percentage of affiliate commission</option>
          </Select>
        </Field>
        <Field label="Manager commission rate (%)" hint="Applied to the affiliate commission base shown on this page.">
          <Input
            type="number" min="0" max="100" step="0.01" required={enabled} disabled={!enabled}
            value={enabled ? form.commissionRate : '0'}
            onChange={(e) => setForm((current) => ({ ...current, commissionRate: e.target.value }))}
          />
        </Field>
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-xs leading-5 text-amber-200">
          Affiliate commission remains separate. Saving here never edits an affiliate's commission type, rate, or payout balance.
        </div>
      </form>
    </Modal>
  );
}
