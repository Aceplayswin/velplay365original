'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AdminShell,
  DataTable,
  StatusBadge,
  Button,
  toast,
  confirmDialog,
} from '@/components/admin/AdminShell';
import { ErrorState, fmtDate, inr, useAdminData } from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { MiniGrid, StatusChips, SummaryStrip } from '@/components/admin/DetailUI';
import { AlertTriangle, ArrowRight, EyeOff, History, PlayCircle, ShieldAlert } from 'lucide-react';

const num = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';
const show = (v) => {
  if (v === null || v === undefined || v === '') return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
};

const RISK = {
  critical: { chip: 'text-red-400 bg-red-500/10 ring-red-500/30', bar: 'border-l-red-500', avatar: 'from-red-500 to-rose-700' },
  high: { chip: 'text-orange-400 bg-orange-500/10 ring-orange-500/30', bar: 'border-l-orange-500', avatar: 'from-orange-500 to-red-600' },
  medium: { chip: 'text-amber-400 bg-amber-500/10 ring-amber-500/30', bar: 'border-l-amber-500', avatar: 'from-amber-500 to-orange-600' },
  low: { chip: 'text-slate-300 bg-slate-800 ring-slate-700', bar: 'border-l-slate-600', avatar: 'from-slate-500 to-slate-700' },
};
const risk = (level) => RISK[level] || RISK.low;

function RiskChip({ level }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider ring-1 ring-inset ${risk(level).chip}`}>
      {level || 'low'}
    </span>
  );
}

// Chip items for "All" plus every distinct value of `key` in rows.
const chipItems = (rows, key, order = []) => {
  const counts = rows.reduce((m, r) => ({ ...m, [r[key] || 'other']: (m[r[key] || 'other'] || 0) + 1 }), {});
  const keys = [...order.filter((k) => counts[k]), ...Object.keys(counts).filter((k) => !order.includes(k))];
  return [{ key: 'all', label: 'All', count: rows.length }, ...keys.map((k) => ({ key: k, label: k.replace(/_/g, ' '), count: counts[k] }))];
};

export default function FraudAuditPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('fraud');
  const [flagFilter, setFlagFilter] = useState('all');
  const [actorFilter, setActorFilter] = useState('all');
  const [runFilter, setRunFilter] = useState('all');

  const fraudQuery = useAdminData('/api/v1/admin/affiliates/fraud-flags', []);
  const auditQuery = useAdminData('/api/v1/admin/affiliates/audit', []);
  const runsQuery = useAdminData('/api/v1/admin/affiliates/commissions/runs?limit=50', []);

  const flags = fraudQuery.data?.records ?? [];
  const auditRows = auditQuery.data?.records ?? [];
  const runs = runsQuery.data?.records ?? [];
  const openCount = fraudQuery.data?.summary?.open ?? 0;

  const resolveFlag = async (row, status) => {
    if (status === 'actioned') {
      const ok = await confirmDialog({
        title: 'Suspend this affiliate?',
        text: `${row.affiliate_name} loses access and their links stop attributing. `
          + 'The flag is recorded as actioned.',
        confirmText: 'Suspend',
        danger: true,
      });
      if (!ok) return;
    }

    try {
      // Actioning a flag suspends the account as well; dismissing only clears
      // the flag, which is what unblocks the commission auto-approval.
      if (status === 'actioned') {
        await adminApi(`/api/v1/admin/affiliates/${row.affiliate_id}/status`, {
          method: 'POST',
          body: JSON.stringify({ status: 'suspended' }),
        });
      }
      await adminApi(`/api/v1/admin/affiliates/fraud-flags/${row.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      toast.success(status === 'actioned' ? 'Affiliate suspended' : 'Flag dismissed');
      fraudQuery.reload();
      auditQuery.reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  // ---- Client-side chip filters (data and API calls unchanged) -------------
  const flagChips = useMemo(() => chipItems(flags, 'status', ['open', 'actioned', 'dismissed']), [flags]);
  const actorChips = useMemo(() => chipItems(auditRows, 'actor_type', ['admin', 'system', 'affiliate']), [auditRows]);
  const runChips = useMemo(() => chipItems(runs, 'status', ['completed', 'running', 'failed']), [runs]);
  const shownFlags = flagFilter === 'all' ? flags : flags.filter((r) => (r.status || 'other') === flagFilter);
  const shownAudit = actorFilter === 'all' ? auditRows : auditRows.filter((r) => (r.actor_type || 'other') === actorFilter);
  const shownRuns = runFilter === 'all' ? runs : runs.filter((r) => (r.status || 'other') === runFilter);

  const criticalOpen = flags.filter((r) => r.status === 'open' && (r.risk_level === 'critical' || r.risk_level === 'high')).length;
  const lastRun = runs[0];
  const failedRuns = runs.filter((r) => r.status === 'failed').length;

  // ---- Shared cells -------------------------------------------------------
  const AffiliateCell = ({ r }) => (
    <div className="flex min-w-0 items-center gap-3">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br text-xs font-bold uppercase text-white ${risk(r.risk_level).avatar}`}>
        {initialsOf(r.affiliate_name)}
      </span>
      <div className="min-w-0">
        <p className="truncate font-medium text-white">{r.affiliate_name}</p>
        <p className="truncate font-mono text-[11px] text-slate-500">{r.affiliate_code}</p>
      </div>
    </div>
  );

  const FlagActions = ({ r, full = false }) => (
    r.status === 'open' ? (
      <div className={full ? 'grid grid-cols-2 gap-2' : 'flex justify-end gap-2'}>
        <Button variant="danger" size="sm" icon={ShieldAlert} className={full ? 'py-2' : ''} onClick={() => resolveFlag(r, 'actioned')}>
          Suspend
        </Button>
        <Button variant="secondary" size="sm" icon={EyeOff} className={full ? 'py-2' : ''} onClick={() => resolveFlag(r, 'dismissed')}>
          Dismiss
        </Button>
      </div>
    ) : null
  );

  const Change = ({ r }) => {
    const before = show(r.before_value);
    const after = show(r.after_value);
    if (!before && !after) return null;
    return (
      <p className="mt-1 flex min-w-0 flex-wrap items-center gap-1 text-[11px]">
        {before && <span className="max-w-full break-all rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-rose-300 line-through decoration-rose-400/50">{before}</span>}
        {before && after && <ArrowRight className="h-3 w-3 shrink-0 text-slate-500" />}
        {after && <span className="max-w-full break-all rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-emerald-300">{after}</span>}
      </p>
    );
  };

  const fraudColumns = [
    { key: 'affiliate_name', label: 'Affiliate', render: (r) => <AffiliateCell r={r} /> },
    { key: 'reason', label: 'Flag Reason', render: (r) => (
      <span className="text-slate-300">{r.reason}</span>
    )},
    { key: 'risk_level', label: 'Risk Level', render: (r) => <RiskChip level={r.risk_level} /> },
    { key: 'created_at', label: 'Detected At', render: (r) => (
      <span className="whitespace-nowrap text-sm text-slate-400">{fmtDate(r.created_at)}</span>
    )},
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'actions', label: '', render: (r) => <FlagActions r={r} /> },
  ];

  const flagCard = (r) => (
    <div className={`min-w-0 border-l-2 pl-3 ${risk(r.risk_level).bar}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><AffiliateCell r={r} /></div>
        <RiskChip level={r.risk_level} />
      </div>
      <p className="mt-2 break-words text-sm text-slate-200">{r.reason}</p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-slate-500">{fmtDate(r.created_at)}</span>
        <StatusBadge status={r.status} />
      </div>
      {r.status === 'open' && <div className="mt-3"><FlagActions r={r} full /></div>}
    </div>
  );

  const auditColumns = [
    { key: 'created_at', label: 'Time', render: (r) => (
      <span className="whitespace-nowrap text-sm text-slate-400">{fmtDate(r.created_at)}</span>
    )},
    { key: 'actor_label', label: 'Actor', render: (r) => (
      <div>
        <span className="font-medium text-emerald-400">
          {r.actor_label || r.actor_type}
        </span>
        <p className="text-xs capitalize text-slate-500">{r.actor_type}</p>
      </div>
    )},
    { key: 'action', label: 'Action Taken', render: (r) => (
      <div className="min-w-0 max-w-md">
        <span className="text-slate-200">{r.action}</span>
        <Change r={r} />
      </div>
    )},
    { key: 'target', label: 'Target', render: (r) => (
      <span className="text-sm text-amber-400">
        {r.target || r.affiliate_name || '—'}
      </span>
    )},
    { key: 'ip', label: 'IP', render: (r) => (
      <span className="font-mono text-xs text-slate-500">{r.ip || '—'}</span>
    )},
  ];

  const auditCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-700 text-xs font-bold uppercase text-white">
          {initialsOf(r.actor_label || r.actor_type)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words font-medium text-slate-100">{r.action}</p>
          <p className="truncate text-xs">
            <span className="text-emerald-400">{r.actor_label || r.actor_type}</span>
            <span className="capitalize text-slate-500"> · {r.actor_type}</span>
          </p>
        </div>
      </div>
      <Change r={r} />
      <MiniGrid
        items={[
          ['Target', r.target || r.affiliate_name || '—'],
          ['Time', fmtDate(r.created_at)],
        ]}
      />
      {r.ip && <p className="mt-2 break-all font-mono text-[11px] text-slate-500">IP {r.ip}</p>}
    </div>
  );

  // Third tab: what the commission engine has actually done. Without it, a
  // "Run now" click reports a toast and then leaves no trace anyone can review.
  const period = (r) => (r.period_start === r.period_end ? r.period_start : `${r.period_start} → ${r.period_end}`);
  const runColumns = [
    { key: 'started_at', label: 'Started', render: (r) => (
      <span className="whitespace-nowrap text-sm text-slate-400">{fmtDate(r.started_at)}</span>
    )},
    { key: 'period_start', label: 'Period', render: (r) => (
      <span className="text-slate-300">{period(r)}</span>
    )},
    { key: 'trigger_source', label: 'Triggered by', render: (r) => (
      <span className="capitalize text-slate-400">{r.triggered_by_label}</span>
    )},
    { key: 'entries_written', label: 'Written', render: (r) => (
      <span className="font-semibold text-white">{r.entries_written}</span>
    )},
    { key: 'entries_skipped', label: 'Skipped', render: (r) => (
      <span className="text-slate-400" title="Already approved or paid — never rewritten">
        {r.entries_skipped}
      </span>
    )},
    { key: 'entries_approved', label: 'Auto-approved', render: (r) => (
      <span className="text-slate-400">{r.entries_approved}</span>
    )},
    { key: 'total_amount', label: 'Total', render: (r) => (
      <span className="font-semibold text-emerald-400">{inr(r.total_amount)}</span>
    )},
    { key: 'status', label: 'Status', render: (r) => (
      <div>
        <StatusBadge status={r.status === 'completed' ? 'completed' : r.status} />
        {r.error && <p className="mt-1 max-w-xs text-xs text-rose-400">{r.error}</p>}
      </div>
    )},
  ];

  const runCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-white">{period(r)}</p>
          <p className="truncate text-[11px] capitalize text-slate-500">{fmtDate(r.started_at)} · {r.triggered_by_label}</p>
        </div>
        <StatusBadge status={r.status} />
      </div>
      <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Total</span>
        <span className="font-display text-lg font-bold tabular-nums text-emerald-400">{inr(r.total_amount)}</span>
      </div>
      <MiniGrid
        cols="grid-cols-3"
        items={[
          ['Written', num(r.entries_written)],
          ['Skipped', num(r.entries_skipped)],
          ['Auto-approved', num(r.entries_approved)],
        ]}
      />
      {r.error && <p className="mt-2 break-words text-[11px] text-rose-400">{r.error}</p>}
    </div>
  );

  const TABS = [
    { key: 'fraud', label: 'Fraud Alerts', icon: AlertTriangle, count: openCount, alert: openCount > 0 },
    { key: 'audit', label: 'Audit Log', icon: History, count: auditRows.length },
    { key: 'runs', label: 'Commission Runs', icon: PlayCircle, count: runs.length },
  ];

  return (
    <AdminShell title="Fraud & Audit" subtitle="Review suspicious affiliate activity and monitor admin actions">
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Open flags', value: num(openCount), tone: openCount ? 'text-rose-400' : 'text-emerald-400' },
            { label: 'High / critical open', value: num(criticalOpen), tone: criticalOpen ? 'text-orange-400' : undefined },
            { label: 'Flags total', value: num(flags.length) },
            { label: 'Audit entries', value: num(auditRows.length), tone: 'text-indigo-300' },
            { label: 'Last run', value: lastRun ? inr(lastRun.total_amount) : '—', tone: lastRun?.status === 'failed' ? 'text-rose-400' : 'text-emerald-400' },
            { label: 'Failed runs', value: num(failedRuns), tone: failedRuns ? 'text-rose-400' : undefined },
          ]}
        />

        {/* Tabs: 3-col grid on phones, segmented row on desktop */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1.5 sm:flex">
          {TABS.map(({ key, label, icon: Icon, count, alert }) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-2 py-2 text-[11px] font-semibold transition sm:flex-1 sm:flex-row sm:gap-2 sm:py-2.5 sm:text-sm ${
                activeTab === key
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{label}</span>
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                alert ? 'bg-rose-500 text-white' : activeTab === key ? 'bg-indigo-500 text-indigo-100' : 'bg-slate-800 text-slate-400'
              }`}
              >
                {num(count)}
              </span>
            </button>
          ))}
        </div>

        {activeTab === 'fraud' &&
          (fraudQuery.error ? (
            <ErrorState message={fraudQuery.error} onRetry={fraudQuery.reload} />
          ) : (
            <DataTable
              stickyHeader
              columns={fraudColumns}
              rows={shownFlags}
              loading={fraudQuery.loading}
              searchable
              searchKeys={['affiliate_name', 'reason', 'rule_key']}
              searchPlaceholder="Search flags…"
              toolbar={<StatusChips items={flagChips} value={flagFilter} onChange={setFlagFilter} />}
              mobileCard={flagCard}
              onRowClick={(r) => r.affiliate_id && router.push(`/affiliates/${r.affiliate_id}`)}
              noun="flag"
              pageSize={20}
              emptyIcon={AlertTriangle}
              emptyMessage="No fraud flags"
            />
          ))}

        {activeTab === 'audit' &&
          (auditQuery.error ? (
            <ErrorState message={auditQuery.error} onRetry={auditQuery.reload} />
          ) : (
            <DataTable
              stickyHeader
              columns={auditColumns}
              rows={shownAudit}
              loading={auditQuery.loading}
              searchable
              searchKeys={['action', 'actor_label', 'target', 'affiliate_name']}
              searchPlaceholder="Search the audit trail…"
              toolbar={<StatusChips items={actorChips} value={actorFilter} onChange={setActorFilter} />}
              mobileCard={auditCard}
              onRowClick={(r) => r.affiliate_id && router.push(`/affiliates/${r.affiliate_id}`)}
              noun="entry"
              pageSize={25}
              emptyIcon={History}
              emptyMessage="No activity recorded yet"
            />
          ))}

        {activeTab === 'runs' &&
          (runsQuery.error ? (
            <ErrorState message={runsQuery.error} onRetry={runsQuery.reload} />
          ) : (
            <DataTable
              stickyHeader
              columns={runColumns}
              rows={shownRuns}
              loading={runsQuery.loading}
              searchable
              searchKeys={['period_start', 'triggered_by_label', 'status']}
              searchPlaceholder="Search runs…"
              toolbar={<StatusChips items={runChips} value={runFilter} onChange={setRunFilter} />}
              mobileCard={runCard}
              noun="run"
              pageSize={20}
              emptyIcon={PlayCircle}
              emptyMessage="No commission runs yet"
            />
          ))}
      </div>
    </AdminShell>
  );
}
