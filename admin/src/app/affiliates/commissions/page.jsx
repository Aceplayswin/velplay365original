'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AdminShell,
  Button,
  DataTable,
  DateRangeInput,
  ErrorState,
  Field,
  Input,
  Modal,
  Select,
  StatusBadge,
  Textarea,
  confirmDialog,
  fmtDate,
  inr,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi, adminDownload } from '@/services/adminApi';
import { MiniGrid, Row, StatusChips, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';
import { BadgeCheck, Check, Cpu, Download, Pencil, PlayCircle, RotateCcw, Search, X } from 'lucide-react';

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
const num = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';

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
  const router = useRouter();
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
  const selectable = (r) => r.status === 'pending' || (r.status === 'approved' && !r.payout_id);
  const toggleSelected = (id) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const AffiliateCell = ({ r }) => (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-700 text-xs font-bold uppercase text-white">
        {initialsOf(r.affiliate_name)}
      </span>
      <div className="min-w-0">
        <p className="truncate font-medium text-white">{r.affiliate_name}</p>
        <p className="truncate text-xs">
          <span className="text-orange-300">{r.tier_label}</span>
          <span className="font-mono text-slate-500"> · {r.affiliate_code}</span>
        </p>
      </div>
    </div>
  );

  const RowActions = ({ r, full = false }) => {
    const edit = canEdit(r) && (
      <Button variant={full ? 'secondary' : 'ghost'} size="sm" icon={Pencil} className={full ? 'py-2' : ''} title="Edit amount" aria-label={`Edit amount of entry ${r.id}`} onClick={() => openEdit(r)} />
    );
    if (r.status === 'pending') {
      return (
        <div className={full ? 'grid grid-cols-[auto_1fr_auto] gap-1.5' : 'flex justify-end gap-2'}>
          {edit || (full && <span />)}
          <Button variant="success" size="sm" icon={Check} className={full ? 'py-2' : ''} onClick={() => approveRows([r.id])}>Approve</Button>
          <Button variant="danger" size="sm" icon={X} className={full ? 'py-2' : ''} title="Reject" aria-label={`Reject entry ${r.id}`} onClick={() => setReasonFor({ mode: 'reject', rows: [r] })} />
        </div>
      );
    }
    if (r.status === 'approved' && !r.payout_id && r.entry_type !== 'clawback') {
      return (
        <div className={full ? 'grid grid-cols-[auto_1fr] gap-1.5' : 'flex justify-end gap-2'}>
          {edit || (full && <span />)}
          <Button variant="secondary" size="sm" icon={RotateCcw} className={full ? 'py-2' : ''} onClick={() => setReasonFor({ mode: 'clawback', rows: [r] })}>
            Claw back
          </Button>
        </div>
      );
    }
    return edit ? <div className={full ? '' : 'flex justify-end'}>{edit}</div> : null;
  };

  const StatusCell = ({ r }) => (
    <div className="min-w-0">
      <StatusBadge status={r.status} />
      {r.payout_id && <p className="mt-1 text-[10px] text-slate-500">In payout #{r.payout_id}</p>}
      {r.notes && <p className="mt-1 max-w-[180px] truncate text-[10px] text-slate-500" title={r.notes}>{r.notes}</p>}
    </div>
  );

  const columns = [
    { key: 'id', label: 'Entry', render: (r) => <span className="font-mono text-xs text-slate-400">#{r.id}</span> },
    { key: 'affiliate_name', label: 'Affiliate', render: (r) => <AffiliateCell r={r} /> },
    { key: 'entry_type', label: 'Type', render: (r) => (
      <div>
        <p className="whitespace-nowrap text-slate-200">{TYPE_LABEL[r.entry_type] || r.entry_type}</p>
        <p className="text-xs text-slate-500">{r.base_label}</p>
      </div>
    ) },
    { key: 'period_start', label: 'Period', render: (r) => <span className="whitespace-nowrap text-slate-300">{r.period_start}</span> },
    { key: 'player', label: 'Player / source', render: (r) => (
      <span className="text-slate-300">{r.player || r.source_affiliate_name || '—'}</span>
    ) },
    { key: 'rate', label: 'Rate', render: (r) => <span className="tabular-nums text-slate-400">{r.rate ? `${r.rate}%` : '—'}</span> },
    { key: 'amount', label: 'Amount', render: (r) => (
      <span className={`font-bold tabular-nums ${r.amount < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{inr(r.amount)}</span>
    ) },
    { key: 'status', label: 'Status', render: (r) => <StatusCell r={r} /> },
    { key: 'created_at', label: 'Created', render: (r) => <span className="whitespace-nowrap text-xs text-slate-400">{fmtDate(r.created_at)}</span> },
    { key: 'actions', label: '', render: (r) => <RowActions r={r} /> },
  ];

  // Phones: one card per entry. Selection lives here because the table's
  // checkbox column is desktop-only.
  const mobileCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start gap-3">
        {selectable(r) && (
          <input
            type="checkbox"
            checked={selectedIds.includes(r.id)}
            onChange={() => toggleSelected(r.id)}
            aria-label={`Select entry ${r.id}`}
            className="mt-2.5 h-4 w-4 shrink-0 accent-indigo-500"
          />
        )}
        <div className="min-w-0 flex-1"><AffiliateCell r={r} /></div>
        <span className="shrink-0 font-mono text-[11px] text-slate-500">#{r.id}</span>
      </div>
      <div className={`mt-3 flex items-end justify-between gap-3 rounded-lg border px-3 py-2 ${r.amount < 0 ? 'border-rose-500/20 bg-rose-500/5' : 'border-emerald-500/20 bg-emerald-500/5'}`}>
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Amount</p>
          <p className={`font-display text-lg font-bold tabular-nums ${r.amount < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{inr(r.amount)}</p>
        </div>
        <div className="shrink-0 text-right"><StatusCell r={r} /></div>
      </div>
      <MiniGrid items={[
        ['Type', TYPE_LABEL[r.entry_type] || r.entry_type],
        ['Period', r.period_start],
        ['Rate', r.rate ? `${r.rate}%` : '—'],
        ['Player / source', r.player || r.source_affiliate_name || '—'],
      ]}
      />
      {r.base_label && <p className="mt-2 break-words text-[11px] text-slate-500">{r.base_label} · {fmtDate(r.created_at)}</p>}
      <div className="mt-3 empty:hidden"><RowActions r={r} full /></div>
    </div>
  );

  if (error) {
    return (
      <AdminShell title="Commission Approvals">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  const lastRun = summary?.last_run;
  const runFailed = lastRun?.status === 'failed';

  const cells = [
    { label: 'Awaiting approval', value: num(summary?.pending_count ?? 0), tone: summary?.pending_count ? 'text-amber-400' : undefined },
    { label: 'Pending amount', value: inr(summary?.pending_amount ?? 0), tone: 'text-amber-300' },
    { label: 'Affiliates waiting', value: num(summary?.pending_affiliates ?? 0), tone: 'text-indigo-300' },
    { label: 'Approved this month', value: inr(summary?.approved_this_month ?? 0), tone: 'text-emerald-400' },
    { label: 'Rejected', value: num(summary?.rejected_count ?? 0), tone: summary?.rejected_count ? 'text-rose-400' : undefined },
    { label: 'Clawed back', value: num(summary?.clawed_back_count ?? 0), tone: summary?.clawed_back_count ? 'text-rose-400' : undefined },
  ];

  const tabCount = {
    pending: summary?.pending_count,
    rejected: summary?.rejected_count,
    clawed_back: summary?.clawed_back_count,
  };

  return (
    <AdminShell
      title="Commission Approvals"
      subtitle="Verify calculated commission before it becomes withdrawable"
      actions={(
        // Header copy from sm up; phones get the grid at the top of the page.
        <div className="hidden gap-2 sm:flex">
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
      <div className="space-y-3 sm:space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:hidden">
          <Button variant="secondary" icon={Download} className="py-2.5" onClick={exportCsv}>Export CSV</Button>
          <Button variant="secondary" icon={PlayCircle} className="py-2.5" busy={busy} onClick={runEngine}>Run now</Button>
          {status === 'pending' && rows.length > 0 && (
            <Button variant="success" icon={BadgeCheck} className="col-span-2 py-2.5" busy={busy} onClick={approveAllFiltered}>
              Approve all ({data?.total ?? 0})
            </Button>
          )}
        </div>
        <SummaryStrip cells={cells} cols="sm:grid-cols-3 xl:grid-cols-6" />

        {/* Commission engine: the last run at a glance */}
        {lastRun && (
          <div className={`overflow-hidden rounded-xl border ${runFailed ? 'border-rose-500/40 bg-rose-500/[0.06]' : 'border-slate-800 bg-slate-900'}`}>
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ring-1 ring-inset ${runFailed ? 'bg-rose-500/10 text-rose-400 ring-rose-500/20' : 'bg-indigo-500/10 text-indigo-400 ring-indigo-500/20'}`}>
                <Cpu className="h-4 w-4" />
              </span>
              <p className="flex min-w-0 flex-1 flex-wrap items-center gap-2 font-semibold text-white">
                Commission engine · run #{lastRun.id}
                <StatusBadge status={lastRun.status} />
              </p>
            </div>
            <dl className="grid grid-cols-2 gap-px border-t border-slate-800 bg-slate-800 sm:grid-cols-3 xl:grid-cols-6">
              {[
                ['Period', `${lastRun.period_start}${lastRun.period_end !== lastRun.period_start ? ` – ${lastRun.period_end}` : ''}`],
                ['Started', fmtDate(lastRun.started_at)],
                ['Finished', lastRun.finished_at ? fmtDate(lastRun.finished_at) : '—'],
                ['Entries written', num(lastRun.entries_written)],
                ['Oldest pending', summary?.oldest_pending || 'Nothing waiting'],
                ['Auto-approve', summary?.auto_approve_days ? `After ${summary.auto_approve_days} days` : 'Off'],
              ].map(([label, value]) => (
                <div key={label} className="min-w-0 bg-slate-900 px-4 py-2.5">
                  <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
                  <dd className="mt-0.5 break-words text-sm font-medium text-slate-200">{value}</dd>
                </div>
              ))}
            </dl>
            {lastRun.error && (
              <p className="break-words border-t border-rose-500/30 px-4 py-2 text-xs text-rose-300">{lastRun.error}</p>
            )}
          </div>
        )}

        {/* Status chips + filters in one toolbar */}
        <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900 p-2">
          <StatusChips
            value={status}
            onChange={(key) => { setStatus(key); setSelectedIds([]); }}
            items={STATUS_TABS.map(([key, text]) => ({ key, label: text, count: tabCount[key] || undefined }))}
          />
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Affiliate name, code, email or #id" style={{ paddingLeft: '2.5rem' }} aria-label="Search affiliate or entry id" />
            </div>
            <Select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type" className="lg:w-44 lg:flex-none">
              {TYPES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </Select>
            <DateRangeInput
              label="Period"
              from={from}
              to={to}
              fromMax={to || undefined}
              toMin={from || undefined}
              onFromChange={(e) => setFrom(e.target.value)}
              onToChange={(e) => setTo(e.target.value)}
            />
            {(q || type !== 'all' || from || to) && (
              <Button variant="secondary" icon={X} onClick={() => { setQ(''); setType('all'); setFrom(''); setTo(''); }} className="h-[42px] justify-center lg:flex-none">
                Clear
              </Button>
            )}
          </div>
        </div>

        {selectedIds.length > 0 && (
          <div className="sticky top-2 z-20 flex flex-col gap-3 rounded-xl border border-indigo-500/40 bg-slate-900/95 p-3 shadow-xl shadow-black/40 backdrop-blur sm:flex-row sm:items-center sm:justify-between sm:px-4">
            <div className="flex items-center gap-2 text-sm">
              <span className="grid h-7 min-w-[1.75rem] place-items-center rounded-full bg-indigo-600 px-2 text-xs font-bold tabular-nums text-white">
                {selectedIds.length}
              </span>
              <span className="font-medium text-slate-200">selected</span>
              <button type="button" onClick={() => setSelectedIds([])} className="ml-1 text-xs font-semibold text-slate-400 hover:text-white">Clear</button>
            </div>
            <div className="grid auto-cols-fr grid-flow-col gap-2 sm:flex">
              {selectedPending.length > 0 && (
                <>
                  <Button variant="success" size="sm" icon={Check} busy={busy} className="py-2" onClick={() => approveRows(selectedPending.map((r) => r.id))}>
                    Approve {selectedPending.length}
                  </Button>
                  <Button variant="danger" size="sm" icon={X} busy={busy} className="py-2" onClick={() => setReasonFor({ mode: 'reject', rows: selectedPending })}>
                    Reject {selectedPending.length}
                  </Button>
                </>
              )}
              {selectedApproved.length > 0 && (
                <Button variant="secondary" size="sm" icon={RotateCcw} busy={busy} className="py-2" onClick={() => setReasonFor({ mode: 'clawback', rows: selectedApproved })}>
                  Claw back {selectedApproved.length}
                </Button>
              )}
            </div>
          </div>
        )}

        {!loading && rows.length === 0 ? (
          <TabEmpty
            icon={BadgeCheck}
            title={status === 'pending' ? 'Nothing waiting for approval' : 'No entries match these filters'}
          />
        ) : (
          <DataTable
            stickyHeader
            columns={columns}
            rows={rows}
            loading={loading}
            mobileCard={mobileCard}
            onRowClick={(r) => r.affiliate_id && router.push(`/affiliates/${r.affiliate_id}`)}
            noun="entry"
            pageSize={25}
            emptyIcon={BadgeCheck}
            emptyMessage={status === 'pending' ? 'Nothing waiting for approval' : 'No entries match these filters'}
            emptyHint="Entries appear here after each commission run."
            selectable
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
          />
        )}
        {data && data.total > rows.length && (
          <p className="text-xs text-slate-500">Showing the first {rows.length} of {data.total}. Narrow the filters or export to see everything.</p>
        )}
      </div>

      <Modal
        open={!!reasonFor}
        onClose={() => !busy && setReasonFor(null)}
        title={reasonFor?.mode === 'clawback' ? 'Claw back commission' : 'Reject commission'}
      >
        {reasonFor && (
          <form onSubmit={submitReason} className="space-y-4">
            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800">
              <div className="bg-slate-950/60 px-3 py-2.5">
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Entries</dt>
                <dd className="mt-0.5 text-lg font-bold tabular-nums text-white">{reasonFor.rows.length}</dd>
              </div>
              <div className="bg-slate-950/60 px-3 py-2.5">
                <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Total</dt>
                <dd className="mt-0.5 text-lg font-bold tabular-nums text-rose-300">
                  {inr(reasonFor.rows.reduce((sum, r) => sum + Number(r.amount || 0), 0))}
                </dd>
              </div>
            </dl>
            <p className="text-sm text-slate-400">
              {reasonFor.mode === 'clawback'
                ? 'A compensating negative entry is written for each; the originals are kept for the record.'
                : 'Rejected entries never reach the affiliate’s balance, and later engine runs leave them alone.'}
            </p>
            <Field label="Reason (shown to the affiliate)">
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} required disabled={busy}
                placeholder="e.g. Duplicate account, bonus abuse" />
            </Field>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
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
            <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-1">
              <dl>
                <Row label="Affiliate">{editing.affiliate_name}</Row>
                <Row label="Type">{TYPE_LABEL[editing.entry_type] || editing.entry_type}</Row>
                <Row label="Period">{editing.period_start}</Row>
                <Row label="Base">
                  <span className="break-words">{editing.base_label}{editing.rate ? ` × ${editing.rate}%` : ''}</span>
                </Row>
                <Row label="Current amount"><span className="font-bold text-emerald-400">{inr(editing.amount)}</span></Row>
              </dl>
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
            <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setEditing(null)} disabled={busy}>Cancel</Button>
              <Button type="submit" busy={busy}>Save amount</Button>
            </div>
          </form>
        )}
      </Modal>
    </AdminShell>
  );
}
