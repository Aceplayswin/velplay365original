'use client';

import { useMemo, useState } from 'react';
import {
  AdminShell,
  Button,
  DataTable,
  ErrorState,
  Field,
  Input,
  Modal,
  Select,
  StatCard,
  StatusBadge,
  Textarea,
  confirmDialog,
  fmtDate,
  inr,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi, adminDownload } from '@/services/adminApi';
import { BadgeCheck, Check, Clock, Download, Pencil, PlayCircle, RotateCcw, Users, X, XCircle } from 'lucide-react';

const STATUS_TABS = [
  ['pending', 'Need approval'],
  ['approved', 'Approved'],
  ['paid', 'Paid'],
  ['rejected', 'Rejected'],
  ['clawed_back', 'Clawed back'],
  ['all', 'All records'],
];
const TYPES = [
  ['all', 'All types'],
  ['revenue_share', 'Revenue share'],
  ['cpa', 'CPA'],
  ['override', 'Override'],
  ['adjustment', 'Adjustment'],
  ['clawback', 'Clawback'],
];
const TYPE_LABEL = Object.fromEntries(TYPES);

// Amounts can change until the entry is in a payout request. Mirrors
// edit_ledger_amount in the API, which has the final say.
const canEdit = (r) =>
  (r.status === 'pending' || r.status === 'approved') && !r.payout_id && r.entry_type !== 'clawback';

/**
 * The approval queue for calculated commission.
 *
 * The engine writes every entry as pending; this is where staff sign it off
 * (it then counts toward the affiliate's withdrawable balance), turn it down
 * (pending only), or claw back money already approved. Every action reuses the
 * same backend path as the affiliate detail screen and is audited.
 */
export default function CommissionApprovalsPage() {
  const [status, setStatus] = useState('pending');
  const [type, setType] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [reasonFor, setReasonFor] = useState(null); // { mode: 'reject'|'clawback', rows: [...] }
  const [reason, setReason] = useState('');
  const [editing, setEditing] = useState(null); // the ledger row being edited
  const [editAmount, setEditAmount] = useState('');
  const [editReason, setEditReason] = useState('');

  const query = useMemo(() => {
    const params = new URLSearchParams({ status, limit: '500' });
    if (type !== 'all') params.set('type', type);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    if (q.trim()) params.set('q', q.trim());
    return params.toString();
  }, [status, type, from, to, q]);

  const { data, loading, error, reload } = useAdminData(
    `/api/v1/admin/affiliates/ledger?${query}`,
    [query],
  );
  const rows = data?.records ?? [];
  const summary = data?.summary;
  const filters = { type: type === 'all' ? '' : type, from, to, q: q.trim() };

  const refresh = () => {
    setSelectedIds([]);
    reload();
  };

  const bulk = async (body, successText) => {
    setBusy(true);
    try {
      const result = await adminApi('/api/v1/admin/affiliates/ledger/bulk', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      if (result.failed_count) {
        toast.error(`${result.succeeded_count} done, ${result.failed_count} failed: `
          + result.failed.map((f) => `#${f.id} ${f.error}`).join('; '));
      } else {
        toast.success(successText(result.succeeded_count));
      }
      refresh();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const approveRows = async (ids) => {
    const ok = await confirmDialog({
      title: `Approve ${ids.length} entr${ids.length === 1 ? 'y' : 'ies'}?`,
      text: 'Approved commission becomes withdrawable for the affiliate.',
      confirmText: 'Approve',
    });
    if (!ok) return;
    // Single-row approval uses the canonical audited transition endpoint.
    if (ids.length === 1) {
      setBusy(true);
      try {
        await adminApi(`/api/v1/admin/affiliates/ledger/${ids[0]}/approve`, {
          method: 'POST',
          body: '{}',
        });
        toast.success('1 approved');
        refresh();
      } catch (err) {
        toast.error(err.message);
      } finally {
        setBusy(false);
      }
      return;
    }
    bulk({ action: 'approve', ids }, (n) => `${n} approved`);
  };

  const approveAllFiltered = async () => {
    const ok = await confirmDialog({
      title: 'Approve every pending entry matching these filters?',
      text: `${data?.total ?? 0} entr${data?.total === 1 ? 'y' : 'ies'} totalling ${inr(data?.filtered_amount ?? 0)} (up to 5,000 per run). Entries with an open fraud flag are still approved — review the Fraud/Audit page first.`,
      confirmText: 'Approve all',
    });
    if (ok) bulk({ action: 'approve', scope: 'filtered', filters }, (n) => `${n} approved`);
  };

  const submitReason = async (e) => {
    e.preventDefault();
    const { mode, rows: targets } = reasonFor;
    await bulk({ action: mode, ids: targets.map((r) => r.id), reason },
      (n) => (mode === 'reject' ? `${n} rejected` : `${n} clawed back`));
    setReasonFor(null);
    setReason('');
  };

  const openEdit = (row) => {
    setEditing(row);
    setEditAmount(String(row.amount ?? ''));
    setEditReason('');
  };

  const submitEdit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliates/ledger/${editing.id}/edit`, {
        method: 'POST',
        body: JSON.stringify({ amount: editAmount, reason: editReason }),
      });
      toast.success(`Entry #${editing.id} changed to ${inr(Number(editAmount))}`);
      setEditing(null);
      refresh();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const runEngine = async () => {
    const ok = await confirmDialog({
      title: 'Run commissions now?',
      text: 'Calculates yesterday for every affiliate. Re-running is safe: approved and paid entries are never rewritten.',
      confirmText: 'Run now',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await adminApi('/api/v1/admin/affiliates/commissions/run', { method: 'POST', body: '{}' });
      toast.success(`Run #${res.id}: ${res.entries_written} written, ${res.entries_approved} auto-approved`);
      refresh();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    try {
      await adminDownload(`/api/v1/admin/affiliates/ledger/export?${query}`,
        `commission-ledger-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const selectedRows = rows.filter((r) => selectedIds.includes(r.id));
  const selectedPending = selectedRows.filter((r) => r.status === 'pending');
  const selectedApproved = selectedRows.filter((r) => r.status === 'approved' && !r.payout_id);

  const columns = [
    { key: 'id', label: 'Entry', render: (r) => <span className="font-mono text-xs text-slate-400">#{r.id}</span> },
    { key: 'affiliate_name', label: 'Affiliate', render: (r) => (
      <div>
        <p className="font-medium text-white">{r.affiliate_name}</p>
        <p className="text-xs text-amber-400">{r.tier_label} · {r.affiliate_code}</p>
      </div>
    ) },
    { key: 'entry_type', label: 'Type', render: (r) => (
      <div>
        <p className="text-slate-200">{TYPE_LABEL[r.entry_type] || r.entry_type}</p>
        <p className="text-xs text-slate-500">{r.base_label}</p>
      </div>
    ) },
    { key: 'period_start', label: 'Period', render: (r) => <span className="text-slate-300">{r.period_start}</span> },
    { key: 'player', label: 'Player / source', render: (r) => (
      <span className="text-slate-300">{r.player || r.source_affiliate_name || '—'}</span>
    ) },
    { key: 'rate', label: 'Rate', render: (r) => <span className="text-slate-400">{r.rate ? `${r.rate}%` : '—'}</span> },
    { key: 'amount', label: 'Amount', render: (r) => (
      <span className={`font-bold ${r.amount < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{inr(r.amount)}</span>
    ) },
    { key: 'status', label: 'Status', render: (r) => (
      <div>
        <StatusBadge status={r.status} />
        {r.payout_id && <p className="mt-1 text-[10px] text-slate-500">In payout #{r.payout_id}</p>}
        {r.notes && <p className="mt-1 max-w-[180px] truncate text-[10px] text-slate-500" title={r.notes}>{r.notes}</p>}
      </div>
    ) },
    { key: 'created_at', label: 'Created', render: (r) => <span className="text-xs text-slate-400">{fmtDate(r.created_at)}</span> },
    { key: 'actions', label: '', render: (r) => (
      <div className="flex justify-end gap-2">
        {canEdit(r) && (
          <Button variant="ghost" size="sm" icon={Pencil} title="Edit amount" aria-label={`Edit amount of entry ${r.id}`} onClick={() => openEdit(r)} />
        )}
        {r.status === 'pending' && (
          <>
            <Button variant="success" size="sm" icon={Check} onClick={() => approveRows([r.id])}>Approve</Button>
            <Button variant="danger" size="sm" icon={X} title="Reject" onClick={() => setReasonFor({ mode: 'reject', rows: [r] })} />
          </>
        )}
        {r.status === 'approved' && !r.payout_id && r.entry_type !== 'clawback' && (
          <Button variant="secondary" size="sm" icon={RotateCcw} onClick={() => setReasonFor({ mode: 'clawback', rows: [r] })}>
            Claw back
          </Button>
        )}
      </div>
    ) },
  ];

  if (error) {
    return (
      <AdminShell title="Commission Approvals">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  const lastRun = summary?.last_run;

  return (
    <AdminShell
      title="Commission Approvals"
      subtitle="Verify calculated commission before it becomes withdrawable"
      actions={(
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" icon={Download} onClick={exportCsv}>Export CSV</Button>
          <Button variant="secondary" icon={PlayCircle} busy={busy} onClick={runEngine}>Run commissions now</Button>
          {status === 'pending' && rows.length > 0 && (
            <Button variant="success" icon={BadgeCheck} busy={busy} onClick={approveAllFiltered}>
              Approve all ({data?.total ?? 0})
            </Button>
          )}
        </div>
      )}
    >
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Awaiting approval"
          value={`${summary?.pending_count ?? 0} · ${inr(summary?.pending_amount ?? 0)}`}
          icon={Clock}
          accent="amber"
          hint={summary?.oldest_pending ? `Oldest: ${summary.oldest_pending}` : 'Nothing waiting'}
        />
        <StatCard label="Affiliates waiting" value={summary?.pending_affiliates ?? 0} icon={Users} accent="indigo" />
        <StatCard label="Approved this month" value={inr(summary?.approved_this_month ?? 0)} icon={BadgeCheck} accent="emerald" />
        <StatCard
          label="Rejected / clawed back"
          value={`${summary?.rejected_count ?? 0} / ${summary?.clawed_back_count ?? 0}`}
          icon={XCircle}
          accent="rose"
        />
      </div>

      {lastRun && (
        <div className={`mb-5 rounded-lg border px-4 py-3 text-sm ${lastRun.status === 'failed' ? 'border-rose-500/40 bg-rose-500/10 text-rose-300' : 'border-slate-800 bg-slate-900 text-slate-300'}`}>
          <span className="font-semibold">Engine:</span>{' '}
          last run #{lastRun.id} ({lastRun.status}) for {lastRun.period_start}
          {lastRun.period_end !== lastRun.period_start ? ` – ${lastRun.period_end}` : ''}, started {fmtDate(lastRun.started_at)}
          {lastRun.finished_at ? `, finished ${fmtDate(lastRun.finished_at)}` : ''} · {lastRun.entries_written} entries written.
          {lastRun.error && <span className="block text-xs">{lastRun.error}</span>}
          <span className="block text-xs text-slate-500">
            {summary.auto_approve_days
              ? `Pending entries auto-approve after ${summary.auto_approve_days} days unless a fraud flag is open.`
              : 'Auto-approval is off — every entry needs a decision here.'}
          </span>
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        {STATUS_TABS.map(([key, text]) => (
          <button
            key={key}
            type="button"
            onClick={() => { setStatus(key); setSelectedIds([]); }}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${status === key ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
          >
            {text}
            {key === 'pending' && summary?.pending_count ? ` (${summary.pending_count})` : ''}
          </button>
        ))}
      </div>

      <div className="mb-4 grid gap-3 rounded-lg border border-slate-800 bg-slate-900 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Search affiliate / entry id">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, code, email or #id" />
        </Field>
        <Field label="Type">
          <Select value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </Select>
        </Field>
        <Field label="Period from">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Period to">
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>

      {selectedIds.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-700 bg-slate-800/50 px-4 py-3">
          <span className="text-sm font-medium text-slate-300">{selectedIds.length} selected</span>
          <div className="flex gap-2">
            {selectedPending.length > 0 && (
              <>
                <Button variant="success" size="sm" busy={busy} onClick={() => approveRows(selectedPending.map((r) => r.id))}>
                  Approve {selectedPending.length}
                </Button>
                <Button variant="danger" size="sm" busy={busy} onClick={() => setReasonFor({ mode: 'reject', rows: selectedPending })}>
                  Reject {selectedPending.length}
                </Button>
              </>
            )}
            {selectedApproved.length > 0 && (
              <Button variant="secondary" size="sm" busy={busy} onClick={() => setReasonFor({ mode: 'clawback', rows: selectedApproved })}>
                Claw back {selectedApproved.length}
              </Button>
            )}
          </div>
        </div>
      )}

      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        noun="entry"
        pageSize={25}
        emptyIcon={BadgeCheck}
        emptyMessage={status === 'pending' ? 'Nothing waiting for approval' : 'No entries match these filters'}
        emptyHint="Entries appear here after each commission run."
        selectable
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
      />
      {data && data.total > rows.length && (
        <p className="mt-2 text-xs text-slate-500">Showing the first {rows.length} of {data.total}. Narrow the filters or export to see everything.</p>
      )}

      <Modal
        open={!!reasonFor}
        onClose={() => !busy && setReasonFor(null)}
        title={reasonFor?.mode === 'clawback' ? 'Claw back commission' : 'Reject commission'}
      >
        {reasonFor && (
          <form onSubmit={submitReason} className="space-y-4">
            <p className="text-sm text-slate-300">
              {reasonFor.rows.length} entr{reasonFor.rows.length === 1 ? 'y' : 'ies'} totalling{' '}
              {inr(reasonFor.rows.reduce((sum, r) => sum + Number(r.amount || 0), 0))}.{' '}
              {reasonFor.mode === 'clawback'
                ? 'A compensating negative entry is written for each; the originals are kept for the record.'
                : 'Rejected entries never reach the affiliate’s balance, and later engine runs leave them alone.'}
            </p>
            <Field label="Reason (shown to the affiliate)">
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} required disabled={busy}
                placeholder="e.g. Duplicate account, bonus abuse" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReasonFor(null)} disabled={busy}>Cancel</Button>
              <Button type="submit" variant="danger" busy={busy}>
                {reasonFor.mode === 'clawback' ? 'Claw back' : 'Reject'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
      <Modal
        open={!!editing}
        onClose={() => !busy && setEditing(null)}
        title={editing ? `Edit commission #${editing.id}` : 'Edit commission'}
      >
        {editing && (
          <form onSubmit={submitEdit} className="space-y-4">
            <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3 text-sm">
              <p className="font-medium text-white">
                {editing.affiliate_name}
                <span className="text-slate-500"> · {TYPE_LABEL[editing.entry_type] || editing.entry_type} · {editing.period_start}</span>
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {editing.base_label}
                {editing.rate ? ` × ${editing.rate}%` : ''} · current amount{' '}
                <span className="font-semibold text-slate-200">{inr(editing.amount)}</span>
              </p>
            </div>
            <Field label="New amount (₹)">
              <Input
                type="number"
                min="0"
                step="0.01"
                required
                autoFocus
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                disabled={busy}
              />
            </Field>
            <Field label="Reason (shown to the affiliate)">
              <Textarea
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                required
                disabled={busy}
                placeholder="e.g. Corrected for a voided bet"
              />
            </Field>
            <p className="text-xs text-slate-500">
              {editing.status === 'approved'
                ? 'This entry is approved, so the affiliate’s withdrawable balance changes straight away.'
                : 'The entry stays pending. Later commission runs keep your amount instead of recalculating it.'}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
              <Button type="submit" busy={busy}>Save amount</Button>
            </div>
          </form>
        )}
      </Modal>
    </AdminShell>
  );
}
