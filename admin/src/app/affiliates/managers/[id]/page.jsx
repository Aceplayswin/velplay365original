'use client';

// One affiliate manager, presented like the affiliate detail screen. Manager
// commission is always named separately from the assigned affiliates' earnings.

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowDownToLine, ArrowLeft, ArrowUpFromLine, Coins, DollarSign, Eye, Gift,
  LayoutDashboard, MousePointerClick, Pencil, Scale, UserPlus, Users,
} from 'lucide-react';
import {
  AdminShell, Button, Card, DataTable, ErrorState, Field, Input, Modal, Select,
  StatusBadge, fmtDate, fmtDateOnly, inr, toast, useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { AFFILIATE_COLUMNS, WinLoss } from '../../_components/affiliateColumns';
import { useDateRange } from '../_components/dateRange';

const TABS = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'commission', label: 'Commission', icon: DollarSign },
  { id: 'affiliates', label: 'Assigned Affiliates', icon: Users },
];

const fmtCount = (n) => Number(n || 0).toLocaleString('en-IN');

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

  const affiliateColumns = [
    ...AFFILIATE_COLUMNS.map(({ filter: _filter, ...col }) => col),
    {
      key: 'actions', label: '',
      render: (r) => (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" icon={Eye} onClick={() => router.push(`/affiliates/${r.id}`)}>
            View
          </Button>
        </div>
      ),
    },
  ];

  if (error) {
    return (
      <AdminShell title="Affiliate Manager" subtitle="Manager details">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  return (
    <AdminShell title={data?.name ?? 'Affiliate Manager'} subtitle={data?.login_id ?? 'Manager details'}>
      <div className="space-y-5">
        {data && (
          <>
            <ManagerHeader data={data} />
            <KpiStrip data={data} />

            <div role="tablist" className="scrollbar-hide flex overflow-x-auto border-b border-slate-800">
              {TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(tab.id)}
                    className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
                      active
                        ? 'border-emerald-500 text-emerald-400'
                        : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <tab.icon size={16} />
                    {tab.label}
                    {tab.id === 'affiliates' && data.assigned_count > 0 && (
                      <span className="rounded-full bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                        {data.assigned_count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div role="tabpanel">
              {activeTab === 'overview' && <OverviewTab data={data} dates={dates} />}
              {activeTab === 'commission' && (
                <CommissionTab data={data} dates={dates} onEdit={() => setEditingCommission(true)} />
              )}
              {activeTab === 'affiliates' && (
                <DataTable
                  columns={affiliateColumns}
                  rows={data.affiliates ?? []}
                  loading={loading}
                  onRowClick={(r) => router.push(`/affiliates/${r.id}`)}
                  {...dates.tableProps}
                  searchable
                  searchKeys={['name', 'company', 'email']}
                  searchPlaceholder="Search by name, company, email..."
                  noun="affiliate"
                  pageSize={15}
                  emptyIcon={Users}
                  emptyMessage="No affiliates assigned"
                  emptyHint="Use Assign on the managers list to give this manager affiliates."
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

function ManagerHeader({ data }) {
  return (
    <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
      <Link
        href="/affiliates/managers"
        aria-label="Back to affiliate managers"
        className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
      >
        <ArrowLeft size={20} />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold text-white">
          {data.name}
          <StatusBadge status={data.status} />
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-400">
          <span className="font-mono text-slate-300">{data.login_id}</span>
          {data.email && (<><Dot /><span>{data.email}</span></>)}
          {data.phone && (<><Dot /><span>{data.phone}</span></>)}
          <Dot />
          <span>Created {fmtDateOnly(data.created_at)}</span>
          {data.last_login_at && (<><Dot /><span>Last login {fmtDate(data.last_login_at)}</span></>)}
        </p>
      </div>
    </div>
  );
}

function KpiStrip({ data }) {
  const summary = data.summary;
  const items = [
    ['Affiliates', fmtCount(data.assigned_count), `${summary.active} active`],
    ['Clicks', fmtCount(summary.clicks)],
    ['Signups', fmtCount(summary.signups), `${fmtCount(summary.ftds)} FTDs`],
    ['Deposits', inr(summary.deposits)],
    ['Affiliate commission', inr(summary.affiliate_commission), `${inr(summary.pending_earnings)} pending`],
    ['Manager commission', inr(summary.manager_commission), data.commission_model === 'none' ? 'Not enabled' : `${data.commission_rate}% rate`],
  ];

  return (
    <div className="grid overflow-hidden rounded-xl border border-slate-800 bg-slate-900 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      {items.map(([label, value, hint]) => (
        <div key={label} className="border-b border-slate-800 p-4 last:border-b-0 sm:border-r lg:border-b-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
          <p className={`mt-1 text-xl font-bold ${label === 'Manager commission' ? 'text-emerald-400' : 'text-white'}`}>{value}</p>
          {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
        </div>
      ))}
    </div>
  );
}

function OverviewTab({ data, dates }) {
  const summary = data.summary;
  const details = [
    ['Login ID', data.login_id],
    ['Email', data.email || '—'],
    ['Phone', data.phone || '—'],
    ['Status', <StatusBadge key="status" status={data.status} />],
    ['Last login', fmtDate(data.last_login_at)],
    ['Created', fmtDate(data.created_at)],
  ];

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,.65fr)]">
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-white">Performance overview</h2>
            <p className="text-xs text-slate-400">Figures for {dates.label}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">{dates.bar}</div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Metric label="Player deposits" value={inr(summary.deposits)} icon={ArrowDownToLine} />
          <Metric label="Bonus" value={inr(summary.bonus)} icon={Gift} />
          <Metric label="Withdrawals" value={inr(summary.withdrawals)} icon={ArrowUpFromLine} />
          <Metric label="Stake" value={inr(summary.stake)} icon={Coins} />
          <Metric label="Clicks" value={fmtCount(summary.clicks)} icon={MousePointerClick} />
          <Metric label="Signups" value={fmtCount(summary.signups)} icon={UserPlus} />
          <Metric label="FTDs" value={fmtCount(summary.ftds)} icon={Users} />
          <Metric label="Win/Loss" value={<WinLoss value={summary.win_loss} />} icon={Scale} />
        </div>
      </Card>

      <Card className="p-5">
        <h2 className="mb-4 font-semibold text-white">Manager profile</h2>
        <dl className="divide-y divide-slate-800">
          {details.map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
              <dt className="text-sm text-slate-500">{label}</dt>
              <dd className="break-all text-right text-sm font-medium text-slate-200">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}

function CommissionTab({ data, dates, onEdit }) {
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
        <div>
          <Link href={`/affiliates/${r.id}`} className="font-medium text-white hover:text-indigo-300">{r.name}</Link>
          <p className="font-mono text-xs text-slate-500">{r.code}</p>
        </div>
      ),
    },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'affiliate_commission', label: 'Affiliate commission', align: 'right', render: (r) => <span className="font-semibold text-slate-200">{inr(r.affiliate_commission)}</span> },
    { key: 'manager_rate', label: 'Manager rate', align: 'right', render: () => <span>{enabled ? `${rate}%` : 'Not enabled'}</span> },
    { key: 'manager_commission', label: 'Manager commission', align: 'right', render: (r) => <span className="font-bold text-emerald-400">{inr(r.manager_commission)}</span> },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(320px,.65fr)]">
        <Card className="p-5">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-white">Commission calculation</h2>
              <p className="mt-1 text-xs text-slate-400">Manager commission for {dates.label}</p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">{dates.bar}</div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <CalculationCard label="Affiliate commission base" value={inr(data.summary.affiliate_commission)} />
            <CalculationCard label="Manager rate" value={enabled ? `${rate}%` : 'Not enabled'} />
            <CalculationCard label="Manager commission" value={inr(data.summary.manager_commission)} accent />
          </div>
          <div className="mt-5 rounded-lg border border-slate-800 bg-slate-950/40 p-4 text-sm text-slate-400">
            {enabled ? (
              <>
                <span className="font-medium text-slate-200">{inr(data.summary.affiliate_commission)}</span>
                {' × '}{rate}% ={' '}
                <span className="font-semibold text-emerald-400">{inr(data.summary.manager_commission)}</span>
              </>
            ) : (
              'Manager commission is disabled. Affiliate commission continues to belong to each affiliate and is unchanged.'
            )}
          </div>
        </Card>

        <Card className="p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="font-semibold text-white">Manager commission terms</h2>
            <Button variant="secondary" size="sm" icon={Pencil} onClick={onEdit}>Edit</Button>
          </div>
          <dl className="divide-y divide-slate-800">
            <TermRow label="Model" value={enabled ? 'Percentage of affiliate commission' : 'No manager commission'} />
            <TermRow label="Rate" value={enabled ? `${rate}%` : '—'} />
            <TermRow label="Assigned affiliates" value={fmtCount(data.assigned_count)} />
            <TermRow label="Currency" value="INR" />
          </dl>
          <p className="mt-4 text-xs leading-5 text-slate-500">
            These terms are stored on the affiliate manager only. Editing them does not change any affiliate's plan, rate, ledger, or balance.
          </p>
        </Card>
      </div>

      <div>
        <div className="mb-3">
          <h2 className="font-semibold text-white">Commission by affiliate</h2>
          <p className="text-xs text-slate-400">The two commission amounts are shown in separate columns.</p>
        </div>
        <DataTable
          columns={columns}
          rows={rows}
          searchable
          searchKeys={['name', 'code', 'email']}
          searchPlaceholder="Search affiliates..."
          noun="affiliate commission"
          pageSize={15}
          emptyIcon={DollarSign}
          emptyMessage="No affiliate commission in this period"
          emptyHint="Assign affiliates or choose a wider date range."
        />
      </div>
    </div>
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

function Metric({ label, value, icon: Icon }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/30 p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        <Icon size={16} className="text-indigo-400" />
      </div>
      <div className="mt-2 text-lg font-bold text-white">{value}</div>
    </div>
  );
}

function CalculationCard({ label, value, accent = false }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/30 p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={`mt-2 text-xl font-bold ${accent ? 'text-emerald-400' : 'text-white'}`}>{value}</p>
    </div>
  );
}

function TermRow({ label, value }) {
  return (
    <div className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="text-right text-sm font-semibold text-slate-200">{value}</dd>
    </div>
  );
}

function Dot() {
  return <span aria-hidden className="text-slate-600">·</span>;
}
