'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { 
  AdminShell,
  DataTable,
  StatusBadge,
  Button,
  confirmDialog,
  toast,
  fmtDate,
  Modal,
  Field,
  Input,
  Textarea
} from '@/components/admin/AdminShell';
import {
  ErrorState,
  inr,
  useAdminData,
} from '@/components/admin/AdminShell';
import { StatusChips, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';
import { adminApi, adminDownload } from '@/services/adminApi';
import { Check, X, Wallet, CheckCircle2, Download } from 'lucide-react';
import CopyButton from '@/components/admin/CopyButton';

const num = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';

const METHOD_TYPE = { bank: 'Bank transfer', upi: 'UPI', crypto: 'Crypto' };

/** Every field as "Label: value" lines, for pasting into a banking app. */
const accountText = (account) =>
  account.fields.map((f) => `${f.label}: ${f.value}`).join('\n');

/**
 * Where the money goes. `account` is the method on file with full details;
 * when the affiliate has since deleted it, only the masked snapshot the payout
 * kept is left.
 */
function PayoutAccount({ row, detailed = false }) {
  const { account } = row;
  if (!account) {
    return (
      <div>
        <p className="text-slate-300">{row.method_label || '—'}</p>
        <p className="break-all font-mono text-xs text-slate-500">{row.method_details}</p>
        <p className="mt-0.5 text-[11px] text-amber-400">Method no longer on file</p>
      </div>
    );
  }
  return (
    <div className={detailed ? 'space-y-1.5' : 'space-y-0.5'}>
      <p className="flex min-w-0 flex-wrap items-center text-slate-200">
        <span className="font-medium">{account.label}</span>
        {account.label !== METHOD_TYPE[account.method_type] && (
          <span className="ml-1.5 text-xs text-slate-500">{METHOD_TYPE[account.method_type]}</span>
        )}
        {account.fields.length > 1 && (
          <CopyButton value={accountText(account)} label="All details" />
        )}
      </p>
      {account.fields.map((field) => (
        <p key={field.label} className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs sm:flex-nowrap">
          <span className="w-full shrink-0 text-slate-500 sm:w-28">{field.label}</span>
          <span className="min-w-0 break-all font-mono text-slate-200">{field.value}</span>
          <CopyButton value={field.value} label={field.label} />
        </p>
      ))}
    </div>
  );
}

export default function PayoutApprovalsPage() {
  const router = useRouter();
  const { data, loading, error, reload } = useAdminData(
    '/api/v1/admin/affiliates/payouts',
    [],
  );
  const [selectedIds, setSelectedIds] = useState([]);

  // Modals state
  const [approveData, setApproveData] = useState(null);
  const [rejectData, setRejectData] = useState(null);
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const requests = data?.records ?? [];
  const summary = data?.summary;

  /**
   * Bulk actions go through one endpoint that handles each payout
   * independently, so one failure (an already-paid row, say) reports itself
   * without voiding the rest of the batch.
   */
  const runBulk = async (action, extra = {}) => {
    if (selectedIds.length === 0) return;

    const labels = {
      approve: ['Approve selected payouts?', 'Approve'],
      pay: ['Mark selected payouts as paid?', 'Mark paid'],
      reject: ['Reject selected payouts?', 'Reject'],
    };
    const [title, confirmText] = labels[action];

    const ok = await confirmDialog({
      title,
      text: `${selectedIds.length} request${selectedIds.length === 1 ? '' : 's'} selected. `
        + (action === 'pay'
          ? 'Only do this once the transfers have actually been sent.'
          : action === 'reject'
            ? 'The commission returns to each affiliate\'s available balance.'
            : 'They move to approved and can then be marked paid.'),
      confirmText,
      danger: action === 'reject',
    });
    if (!ok) return;

    setBusy(true);
    try {
      const result = await adminApi('/api/v1/admin/affiliates/payouts/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds, action, ...extra }),
      });
      if (result.failed_count) {
        toast.error(
          `${result.succeeded_count} done, ${result.failed_count} failed: `
          + result.failed.map((f) => f.error).join('; '),
        );
      } else {
        toast.success(`${result.succeeded_count} payouts updated`);
      }
      setSelectedIds([]);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const approvePayout = async (row) => {
    const ok = await confirmDialog({
      title: 'Approve this payout?',
      text: `${inr(row.amount)} to ${row.affiliate_name}. Approving signs it off; `
        + 'money moves when you mark it paid.',
      confirmText: 'Approve',
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/affiliates/payouts/${row.id}/approve`, {
        method: 'POST',
      });
      toast.success('Payout approved');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitPaid = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliates/payouts/${approveData.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({ reference }),
      });
      toast.success('Payout marked as paid');
      setApproveData(null);
      setReference('');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitReject = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliates/payouts/${rejectData.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      });
      toast.success('Payout rejected — the commission is available again');
      setRejectData(null);
      setReason('');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const [statusView, setStatusView] = useState('all');
  const counts = requests.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] || 0) + 1 }), {});
  const shownRows = statusView === 'all' ? requests : requests.filter((r) => r.status === statusView);
  const actionable = (r) => r.status === 'requested' || r.status === 'approved';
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

  const RowActions = ({ r, full = false }) => (
    actionable(r) ? (
      <div className={full ? 'grid grid-cols-[1fr_1fr_auto] gap-1.5' : 'flex justify-end gap-2'}>
        {r.status === 'requested' ? (
          <Button variant="secondary" size="sm" icon={CheckCircle2} className={full ? 'py-2' : ''} onClick={() => approvePayout(r)}>
            Approve
          </Button>
        ) : full && <span />}
        <Button variant="success" size="sm" icon={Check} className={full ? 'py-2' : ''} onClick={() => setApproveData(r)} title="Mark as paid">
          Mark paid
        </Button>
        <Button variant="danger" size="sm" icon={X} className={full ? 'py-2' : ''} onClick={() => setRejectData(r)} aria-label="Reject payout" title="Reject" />
      </div>
    ) : (
      <div className={`min-w-0 break-all font-mono text-xs ${full ? 'rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2' : 'max-w-[16rem] text-right'} ${r.status === 'rejected' ? 'text-rose-300' : 'text-slate-500'}`}>
        {r.reference ? `Ref: ${r.reference}` : r.rejection_reason || '—'}
      </div>
    )
  );

  const columns = [
    { key: 'affiliate_name', label: 'Affiliate', render: (r) => <AffiliateCell r={r} /> },
    { key: 'amount', label: 'Amount', render: (r) => (
      <div>
        <p className="font-bold tabular-nums text-emerald-400">{inr(r.amount)}</p>
        <p className="text-xs text-slate-500">{r.entry_count} ledger entries</p>
      </div>
    )},
    { key: 'method_label', label: 'Payment method', render: (r) => <PayoutAccount row={r} /> },
    { key: 'requested_at', label: 'Requested', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.requested_at)}</span> },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'actions', label: '', render: (r) => <RowActions r={r} /> },
  ];

  // Phones: one card per payout. Selection lives here because the table's own
  // checkbox column is desktop-only.
  const mobileCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start gap-3">
        {actionable(r) && (
          <input
            type="checkbox"
            checked={selectedIds.includes(r.id)}
            onChange={() => toggleSelected(r.id)}
            aria-label={`Select payout for ${r.affiliate_name}`}
            className="mt-2.5 h-4 w-4 shrink-0 accent-indigo-500"
          />
        )}
        <div className="min-w-0 flex-1"><AffiliateCell r={r} /></div>
        <StatusBadge status={r.status} />
      </div>
      <div className="mt-3 flex items-end justify-between gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Amount</p>
          <p className="font-display text-lg font-bold tabular-nums text-emerald-400">{inr(r.amount)}</p>
        </div>
        <p className="text-right text-[11px] text-slate-500">
          {r.entry_count} entries<br />{fmtDate(r.requested_at)}
        </p>
      </div>
      <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-sm">
        <PayoutAccount row={r} />
      </div>
      <div className="mt-3"><RowActions r={r} full /></div>
    </div>
  );

  if (error) {
    return (
      <AdminShell title="Payout Approvals">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  const cells = [
    { label: 'Awaiting review', value: num(summary?.pending_count ?? 0), tone: summary?.pending_count ? 'text-amber-400' : undefined },
    { label: 'Pending amount', value: inr(summary?.pending_amount ?? 0), tone: 'text-indigo-300' },
    { label: 'Approved, unpaid', value: num(counts.approved || 0), tone: counts.approved ? 'text-sky-400' : undefined },
    { label: 'Paid this month', value: inr(summary?.paid_this_month ?? 0), tone: 'text-emerald-400' },
  ];

  const VIEWS = [
    ['all', 'All', requests.length],
    ['requested', 'Requested', counts.requested || 0],
    ['approved', 'Approved', counts.approved || 0],
    ['paid', 'Paid', counts.paid || 0],
    ['rejected', 'Rejected', counts.rejected || 0],
  ];

  return (
    <AdminShell
      title="Payout Approvals"
      subtitle="Review and release affiliate withdrawal requests"
      actions={(
        <Button
          variant="secondary"
          icon={Download}
          onClick={() => adminDownload(
            '/api/v1/admin/affiliates/payouts/export',
            `affiliate-payouts-${new Date().toISOString().slice(0, 10)}.csv`,
          ).catch((err) => toast.error(err.message))}
        >
          Export CSV
        </Button>
      )}
    >
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip cells={cells} />

        {selectedIds.length > 0 && (
          <div className="sticky top-2 z-20 flex flex-col gap-3 rounded-xl border border-indigo-500/40 bg-slate-900/95 p-3 shadow-xl shadow-black/40 backdrop-blur sm:flex-row sm:items-center sm:justify-between sm:px-4">
            {/* Selection is per-page, because the table pages client-side and a
                silent "select all across every page" is not what anyone means. */}
            <div className="flex items-center gap-2 text-sm">
              <span className="grid h-7 min-w-[1.75rem] place-items-center rounded-full bg-indigo-600 px-2 text-xs font-bold tabular-nums text-white">
                {selectedIds.length}
              </span>
              <span className="font-medium text-slate-200">selected on this page</span>
              <button type="button" onClick={() => setSelectedIds([])} className="ml-1 text-xs font-semibold text-slate-400 hover:text-white">
                Clear
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:flex">
              <Button variant="secondary" size="sm" icon={CheckCircle2} busy={busy} className="py-2" onClick={() => runBulk('approve')}>
                Approve
              </Button>
              <Button
                variant="success"
                size="sm"
                icon={Check}
                busy={busy}
                className="py-2"
                onClick={() => {
                  const ref = window.prompt('Transfer reference for these payouts');
                  if (ref) runBulk('pay', { reference: ref });
                }}
              >
                Mark paid
              </Button>
              <Button
                variant="danger"
                size="sm"
                icon={X}
                busy={busy}
                className="py-2"
                onClick={() => {
                  const why = window.prompt('Reason (shown to each affiliate)');
                  if (why) runBulk('reject', { reason: why });
                }}
              >
                Reject
              </Button>
            </div>
          </div>
        )}

        {!loading && requests.length === 0 ? (
          <TabEmpty
            icon={Wallet}
            title="No payout requests"
            hint="Requests appear here once affiliates withdraw approved commission."
          />
        ) : (
          <DataTable
            stickyHeader
            columns={columns}
            rows={shownRows}
            loading={loading}
            mobileCard={mobileCard}
            onRowClick={(r) => r.affiliate_id && router.push(`/affiliates/${r.affiliate_id}`)}
            toolbar={(
              <StatusChips
                value={statusView}
                onChange={(id) => { setStatusView(id); setSelectedIds([]); }}
                items={VIEWS.map(([id, label, count]) => ({ key: id, label, count }))}
              />
            )}
            searchable
            searchKeys={['affiliate_name', 'affiliate_code', 'reference']}
            searchPlaceholder="Search by affiliate or reference…"
            noun="payout"
            pageSize={20}
            emptyIcon={Wallet}
            emptyMessage="No payouts with this status"
            emptyHint="Pick another status above."
            selectable
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
          />
        )}
      </div>

      {/* Approve Modal */}
      {/* `open`, not `isOpen` — with the wrong prop name Modal read undefined
          and returned null, so these buttons appeared to do nothing at all. */}
      <Modal
        open={!!approveData}
        onClose={() => !busy && setApproveData(null)}
        title="Mark Payout as Paid"
      >
        {approveData && (
          <form onSubmit={submitPaid} className="space-y-4">
            <div className="bg-emerald-500/10 border border-emerald-500/20 p-4 rounded-lg">
              <p className="flex items-center text-sm font-medium text-emerald-400">
                Amount to pay: {inr(approveData.amount)}
                <CopyButton value={Number(approveData.amount).toFixed(2)} label="Amount" />
              </p>
              <div className="mt-3 border-t border-emerald-500/20 pt-3">
                <PayoutAccount row={approveData} detailed />
              </div>
            </div>
            <p className="text-sm text-slate-300">
              Please manually process the payment using the details above. Once paid, enter the transaction reference to mark it as complete.
            </p>
            {/* Required by the API: a payout marked paid with no reference is
                unreconcilable the moment anyone disputes it. */}
            <Field label="Transaction reference">
              <Input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. NEFT-123456"
                disabled={busy}
                required
              />
            </Field>
            <div className="grid grid-cols-2 gap-2 pt-4 sm:flex sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setApproveData(null)} disabled={busy}>Cancel</Button>
              <Button type="submit" variant="success" busy={busy}>Confirm Paid</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Reject Modal */}
      <Modal
        open={!!rejectData}
        onClose={() => !busy && setRejectData(null)}
        title="Reject Payout"
      >
        {rejectData && (
          <form onSubmit={submitReject} className="space-y-4">
            <p className="text-sm text-slate-300">
              Rejecting returns {inr(rejectData.amount)} to {rejectData.affiliate_name}&apos;s
              available balance so they can request it again.
            </p>
            <Field label="Rejection Reason (sent to affiliate)">
              <Textarea 
                value={reason}
                onChange={e => setReason(e.target.value)}
                placeholder="e.g. Invalid bank details provided"
                disabled={busy}
                required
              />
            </Field>
            <div className="grid grid-cols-2 gap-2 pt-4 sm:flex sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => setRejectData(null)} disabled={busy}>Cancel</Button>
              <Button type="submit" variant="danger" busy={busy}>Reject Payout</Button>
            </div>
          </form>
        )}
      </Modal>

    </AdminShell>
  );
}
