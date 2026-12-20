'use client';

import { useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  Check,
  X,
  Image as ImageIcon,
  ExternalLink,
  Wallet,
  Clock,
  CheckCircle2,
  XCircle,
  PlusCircle,
  MinusCircle,
  Receipt,
} from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import { useNotificationRefresh } from '@/services/adminNotifications';
import {
  CashierFilterBar,
  cashierMobileCard,
  CashierTotalBar,
  cashierTabCount,
} from '@/components/admin/CashierTabs';
import { playerLabel } from '@/components/admin/PlayerPicker';
import {
  CASHIER_CATEGORY_OPTIONS,
  CashierAmount,
  CashierCategoryBadge,
  MANUAL_ADJUSTMENT_KINDS,
  AdminShell,
  DataTable,
  StatusBadge,
  StatCard,
  Button,
  Modal,
  Field,
  Select,
  Textarea,
  confirmDialog,
  toast,
  useAdminData,
  inr,
  fmtDate,
  fmtDateOnly,
} from '@/components/admin/AdminShell';
import CopyButton from '@/components/admin/CopyButton';

const TAB_COPY = {
  all: {
    title: 'Deposits',
    subtitle: (n) => `${n} in total`,
    empty: 'No deposits',
    hint: 'Every request — pending, approved and rejected — and every manual adjustment, in one list.',
  },
  pending: {
    title: 'Pending Deposits',
    subtitle: (n) => `${n} awaiting approval`,
    empty: 'No pending deposits',
    hint: 'Approved deposits move to Transactions.',
  },
  approved: {
    title: 'Approved Deposits',
    subtitle: (n) => `${n} credited`,
    empty: 'No approved deposits',
    hint: 'Deposits you confirm, and manual wallet adjustments, appear here.',
  },
  rejected: {
    title: 'Rejected Deposits',
    subtitle: (n) => `${n} rejected`,
    empty: 'No rejected deposits',
    hint: 'Deposits you reject appear here, with the reason.',
  },
};

/** Local calendar date as YYYY-MM-DD (not UTC — ops work in local time). */
function localDateISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** A request still awaiting review — the only kind that can be actioned. */
const isPending = (r) => r?.status === 'pending' || r?.status === 'processing';

// Row fields the filter bar's search text looks in.
const DEPOSIT_SEARCH_KEYS = [
  'username',
  'full_name',
  'reference_number',
  'affiliate_name',
  'adjusted_by',
  'cashier_category_label',
];

/** A manual wallet adjustment: listed here, but never a payment deposit. */
const isManual = (r) => !!r?.adjustment_category;

export default function AdminDepositsPage() {
  const [tab, setTab] = useState('pending');
  // Cards + list default to today; Filters can widen/narrow the range.
  const [dateFrom, setDateFrom] = useState(localDateISO);
  const [dateTo, setDateTo] = useState(localDateISO);
  // Regular deposits, manual adjustments, or one manual kind ('' = all).
  const [category, setCategory] = useState('');
  // One player's deposits ({ id, username, full_name }), or everyone's.
  const [player, setPlayer] = useState(null);
  // The filter bar's search text (filters the table rows) and payment method.
  const [term, setTerm] = useState('');
  const [method, setMethod] = useState('');
  const today = localDateISO();
  const dateParams = useMemo(() => {
    const params = new URLSearchParams();
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    if (category) params.set('category', category);
    if (player) params.set('userId', String(player.id));
    return params.toString();
  }, [dateFrom, dateTo, category, player]);
  const { data: items, loading, reload, setData } = useAdminData(
    `/api/v1/admin/deposits/pending?tab=${tab}${dateParams ? `&${dateParams}` : ''}`,
    [tab, dateParams],
  );
  // Tab badges come from their own endpoint so a count stays correct while
  // another tab's rows are on screen; reloaded whenever a request is actioned.
  const { data: counts, reload: reloadCounts } = useAdminData(
    `/api/v1/admin/deposits/counts${dateParams ? `?${dateParams}` : ''}`,
    [dateParams],
  );
  // A new request lands in the list without the operator refreshing.
  useNotificationRefresh('deposit', () => {
    reload({ silent: true });
    reloadCounts({ silent: true });
  });
  const [busyId, setBusyId] = useState(null);
  const [rejectRow, setRejectRow] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);
  // The screenshot being viewed full-size before approving/rejecting.
  const [proofRow, setProofRow] = useState(null);

  const confirm = async (row) => {
    const ok = await confirmDialog({
      title: 'Approve deposit?',
      text: `Credit ${inr(row.amount)} to ${row.full_name || row.username}'s wallet.`,
      confirmText: 'Approve & credit',
      icon: 'question',
    });
    if (!ok) return;
    setBusyId(row.id);
    try {
      await adminApi(`/api/v1/admin/deposits/${row.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({ referenceNumber: `ADMIN-${Date.now()}` }),
      });
      toast.success('Deposit credited');
      setData((prev) => prev?.filter((d) => d.id !== row.id) ?? []);
      reloadCounts();
    } catch (e) {
      toast.error(e.message);
      reload();
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (e) => {
    e.preventDefault();
    setRejecting(true);
    try {
      await adminApi(`/api/v1/admin/deposits/${rejectRow.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason }),
      });
      toast.success('Deposit rejected — no funds credited');
      setData((prev) => prev?.filter((d) => d.id !== rejectRow.id) ?? []);
      reloadCounts();
      setRejectRow(null);
      setRejectReason('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRejecting(false);
    }
  };

  const columns = [
    // The date range lives in the bar above the cards (server-side) so cards
    // and the list stay in sync — the column itself is display-only.
    { key: 'created_at', label: 'Created', render: (r) => fmtDate(r.created_at) },
    // When the request was actually actioned, so a report shows how long it sat
    // pending rather than only when the player raised it.
    {
      key: 'settled_at',
      label: 'Settled',
      sortable: false,
      render: (r) => (r.settled_at ? fmtDate(r.settled_at) : '—'),
    },
    {
      key: 'id',
      label: 'Txn ID',
      title: 'Transaction ID',
      render: (r) => (
        <span className="inline-flex items-center whitespace-nowrap font-mono text-xs text-slate-300">
          {r.id}
          <CopyButton value={String(r.id)} label="Transaction ID" />
        </span>
      ),
    },
    {
      key: 'username',
      label: 'User',
      render: (r) => (
        <div>
          <p className="flex items-center font-medium text-white">
            {r.full_name || r.username}
            <CopyButton value={r.full_name || r.username} label="Name" />
          </p>
          <p className="flex items-center text-xs text-slate-500">
            {r.username}
            <CopyButton value={r.username} label="Username" />
          </p>
        </div>
      ),
    },
    {
      // Regular deposit, or which of the four manual adjustments the row is.
      key: 'cashier_category',
      label: 'Category',
      render: (r) => <CashierCategoryBadge row={r} />,
      sortValue: (r) => r.cashier_category_label || '',
    },
    {
      key: 'affiliate_name',
      label: 'Affiliate',
      render: (r) =>
        r.affiliate_name ? (
          <div>
            <p className="flex items-center font-medium text-sky-300">
              {r.affiliate_name}
              <CopyButton value={r.affiliate_name} label="Affiliate name" />
            </p>
            {r.affiliate_code ? (
              <p className="flex items-center font-mono text-[11px] text-slate-500">
                ({r.affiliate_code})
                <CopyButton value={r.affiliate_code} label="Affiliate ID" />
              </p>
            ) : null}
          </div>
        ) : (
          <span className="text-slate-500">—</span>
        ),
      sortValue: (r) => r.affiliate_name || '',
    },
    {
      key: 'amount',
      label: 'Amount',
      // A manual deduction shows as −₹, in red.
      render: (r) => <CashierAmount row={r} />,
      sortValue: (r) => Number(r.signed_amount ?? r.amount) || 0,
      // Totals live in the full-width bar under the table (summaryBar).
    },
    {
      key: 'payment_method',
      label: 'Method',
      // A manual adjustment has no payment method; its Category says what it is.
      render: (r) => (isManual(r) ? <span className="text-slate-600">—</span> : r.payment_method || '—'),
    },
    {
      key: 'reference_number',
      label: 'UTR',
      sortable: false,
      render: (r) =>
        r.reference_number ? (
          <span className="inline-flex items-center whitespace-nowrap font-mono text-xs text-slate-300">
            {r.reference_number}
            <CopyButton value={r.reference_number} label="UTR" />
          </span>
        ) : (
          <span className="text-slate-600">—</span>
        ),
    },
    {
      key: 'payment_proof_url',
      label: 'Proof',
      sortable: false,
      render: (r) =>
        r.payment_proof_url ? (
          <button
            type="button"
            onClick={() => setProofRow(r)}
            title="View payment screenshot"
            className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-1 text-xs font-semibold text-indigo-300 transition hover:bg-indigo-500/20"
          >
            <ImageIcon className="h-3.5 w-3.5" /> View
          </button>
        ) : (
          <span className="text-xs text-slate-600">—</span>
        ),
    },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      // The admin who made a manual adjustment. Adjustments made before this
      // was recorded say "Not recorded"; a payment deposit has none.
      key: 'adjusted_by',
      label: 'Adjusted by',
      render: (r) =>
        r.adjusted_by ? (
          <span
            className={`whitespace-nowrap text-xs ${
              r.adjusted_by === 'Not recorded' ? 'text-slate-500' : 'font-medium text-slate-200'
            }`}
          >
            {r.adjusted_by}
          </span>
        ) : (
          <span className="text-xs text-slate-600">—</span>
        ),
      sortValue: (r) => r.adjusted_by || '',
    },
    // Why a request was turned down (or any note left on it) — shown on every
    // tab so it's visible regardless of status.
    {
      key: 'notes',
      label: 'Reason',
      sortable: false,
      render: (r) =>
        r.notes ? (
          <span className="text-xs text-slate-300">{r.notes}</span>
        ) : (
          <span className="text-xs text-slate-600">—</span>
        ),
    },
    // Approve/Reject only exist while a request is still pending; an already
    // settled one would fail server-side, so the buttons are not offered.
    ...(tab === 'pending' || tab === 'all'
      ? [
          {
            key: 'actions',
            label: '',
            render: (r) => isPending(r) && (
              <div className="flex justify-end gap-1.5">
                <Button variant="success" size="sm" icon={Check} disabled={busyId === r.id} onClick={() => confirm(r)}>
                  {busyId === r.id ? 'Crediting…' : 'Approve'}
                </Button>
                <Button variant="danger" size="sm" icon={X} disabled={busyId === r.id} onClick={() => setRejectRow(r)}>
                  Reject
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const copy = TAB_COPY[tab];
  // Payment deposits only; manual adjustments are totalled on their own below.
  const sums = counts?.sums;
  const paid = counts?.payment_counts;
  const manual = counts?.manual;
  const rangeChanged = dateFrom !== today || dateTo !== today;

  // Payment methods present in the loaded rows (manual adjustments have none).
  const methodOptions = useMemo(
    () => [...new Set((items || []).filter((r) => !isManual(r)).map((r) => r.payment_method).filter(Boolean))].sort(),
    [items],
  );
  // The table follows the bar's search text and method; cards don't (they come
  // from the API for the picked player / period).
  const shown = useMemo(() => {
    const q = term.trim().toLowerCase();
    return (items || []).filter((r) => {
      if (method && (isManual(r) || r.payment_method !== method)) return false;
      if (!q) return true;
      return DEPOSIT_SEARCH_KEYS.some((k) => String(r[k] ?? '').toLowerCase().includes(q));
    });
  }, [items, term, method]);

  // Picking a player shows everything they requested in the range.
  const pickPlayer = (next) => {
    setPlayer(next);
    if (next) setTab('all');
  };

  // For one player the headline is what was actually credited, and the
  // count of everything listed for them; for everyone, the sum per status.
  const cards = player
    ? [
        {
          label: 'Total deposits',
          value: inr(sums?.approved ?? 0),
          icon: CheckCircle2,
          accent: 'emerald',
          hint: `${paid?.approved ?? 0} approved`,
        },
        {
          label: 'Pending',
          value: inr(sums?.pending ?? 0),
          icon: Clock,
          accent: 'amber',
          hint: `${paid?.pending ?? 0} awaiting`,
        },
        {
          label: 'Rejected',
          value: inr(sums?.rejected ?? 0),
          icon: XCircle,
          accent: 'rose',
          hint: `${paid?.rejected ?? 0} rejected`,
        },
        {
          label: 'Transactions',
          value: cashierTabCount(counts, 'all') ?? 0,
          icon: Receipt,
          accent: 'brand',
          hint: manual?.count
            ? `${paid?.total ?? 0} deposits · ${manual.count} manual adjustments`
            : 'Every status',
        },
      ]
    : [
        {
          label: 'Total sum',
          value: inr(sums?.total ?? 0),
          icon: Wallet,
          accent: 'brand',
          hint: `${paid?.total ?? 0} payment deposits`,
        },
        {
          label: 'Pending sum',
          value: inr(sums?.pending ?? 0),
          icon: Clock,
          accent: 'amber',
          hint: `${paid?.pending ?? 0} awaiting`,
        },
        {
          label: 'Approved sum',
          value: inr(sums?.approved ?? 0),
          icon: CheckCircle2,
          accent: 'emerald',
          hint: `${paid?.approved ?? 0} credited`,
        },
        {
          label: 'Rejected sum',
          value: inr(sums?.rejected ?? 0),
          icon: XCircle,
          accent: 'rose',
          hint: `${paid?.rejected ?? 0} rejected`,
        },
      ];

  return (
    <AdminShell title={copy.title} subtitle={copy.subtitle(cashierTabCount(counts, tab) ?? items?.length ?? 0)}>
      <CashierFilterBar
        player={player}
        onPlayer={pickPlayer}
        onTerm={setTerm}
        searchPlaceholder="Search player, UTR, affiliate…"
        tab={tab}
        onTab={setTab}
        counts={counts}
        dateFrom={dateFrom}
        dateTo={dateTo}
        onDates={(from, to) => {
          setDateFrom(from);
          setDateTo(to);
        }}
        onReset={
          player || rangeChanged || category || method
            ? () => {
                const t = localDateISO();
                setPlayer(null);
                setDateFrom(t);
                setDateTo(t);
                setCategory('');
                setMethod('');
              }
            : undefined
        }
      >
        {/* Manual adjustments are always completed, so they sit under
            Approved (and All). */}
        <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="sm:w-44 sm:flex-none">
          {CASHIER_CATEGORY_OPTIONS.map(({ value, label }) => (
            <option key={value || 'all'} value={value}>
              {value ? label : 'All categories'}
            </option>
          ))}
        </Select>
        <Select aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value)} className="sm:w-40 sm:flex-none">
          <option value="">All methods</option>
          {methodOptions.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </Select>
      </CashierFilterBar>
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">
        Payment deposits
        {player && (
          <span className="normal-case tracking-normal text-slate-400">
            {' · '}
            {playerLabel(player)} · {dateFrom ? fmtDateOnly(dateFrom) : 'all time'}
            {dateTo && dateTo !== dateFrom ? ` to ${fmtDateOnly(dateTo)}` : ''}
          </span>
        )}
      </p>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:mb-5 sm:gap-3 xl:grid-cols-4">
        {cards.map((card) => (
          <StatCard key={card.label} {...card} />
        ))}
      </div>
      {/* Never part of the payment totals above: money an admin added to or
          took from a wallet by hand, per wallet and direction. */}
      <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">
        Manual adjustments · not deposits
      </p>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:mb-5 sm:gap-3 xl:grid-cols-4">
        {MANUAL_ADJUSTMENT_KINDS.map((k) => {
          const deduction = k.value.endsWith('_deduction');
          const bonus = k.value.startsWith('bonus');
          const entry = manual?.[k.value];
          const net = manual?.net?.[bonus ? 'bonus_money' : 'real_money'] ?? 0;
          return (
            <StatCard
              key={k.value}
              label={k.short}
              value={`${deduction ? '−' : '+'}${inr(Math.abs(entry?.amount ?? 0))}`}
              icon={deduction ? MinusCircle : PlusCircle}
              accent={deduction ? (bonus ? 'amber' : 'rose') : bonus ? 'indigo' : 'emerald'}
              hint={
                deduction
                  ? `${entry?.count ?? 0} adjustments · net ${net < 0 ? '−' : '+'}${inr(Math.abs(net))}`
                  : `${entry?.count ?? 0} adjustments`
              }
            />
          );
        })}
      </div>
      <DataTable
        stickyHeader
        // Approved payment deposits (a Pending or Rejected tab adds its own
        // rows). Manual adjustments are never added in: they have their own
        // cards above.
        summaryBar={(pageRows, allRows) => (
          <CashierTotalBar
            pageRows={pageRows}
            allRows={allRows}
            tab={tab}
            noun="deposit"
            counted={(r) => !isManual(r)}
            note={allRows.some(isManual) ? 'Payment deposits only; manual adjustments excluded' : undefined}
          />
        )}
        columns={columns}
        rows={shown}
        mobileCard={cashierMobileCard(columns)}
        loading={loading}
        noun="deposit"
        pageSize={15}
        emptyIcon={ArrowDownToLine}
        emptyMessage={term.trim() ? `No deposits match “${term.trim()}”` : copy.empty}
        emptyHint={copy.hint}
      />

      {/* Payment screenshot review — the evidence behind a manual deposit.
          Approving from here runs the same confirm that credits the wallet. */}
      <Modal
        open={!!proofRow}
        onClose={() => setProofRow(null)}
        title="Payment proof"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setProofRow(null)}>
              Close
            </Button>
            {/* On a settled deposit the proof is evidence to look back at, not
                something to action — the confirm/reject calls would be refused
                server-side, so only pending requests get the buttons. */}
            {isPending(proofRow) && (
              <>
                <Button
                  variant="danger"
                  icon={X}
                  onClick={() => {
                    const row = proofRow;
                    setProofRow(null);
                    setRejectRow(row);
                  }}
                >
                  Reject
                </Button>
                <Button
                  variant="success"
                  icon={Check}
                  disabled={busyId === proofRow?.id}
                  onClick={async () => {
                    const row = proofRow;
                    setProofRow(null);
                    await confirm(row);
                  }}
                >
                  Approve &amp; credit
                </Button>
              </>
            )}
          </>
        }
      >
        {proofRow && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="text-xs text-slate-500">Player</p>
                <p className="font-medium text-white">
                  {proofRow.full_name || proofRow.username}
                </p>
                <p className="text-xs text-slate-500">{proofRow.username}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Amount</p>
                <p className="font-semibold text-emerald-400">{inr(proofRow.amount)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Method</p>
                <p className="text-slate-300">{proofRow.payment_method || '—'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">UTR / Reference</p>
                <p className="font-mono text-xs text-slate-300">
                  {proofRow.reference_number || '—'}
                </p>
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={proofRow.payment_proof_url}
                alt="Payment screenshot"
                className="mx-auto max-h-[55vh] w-auto rounded-md object-contain"
              />
            </div>

            <a
              href={proofRow.payment_proof_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-400 hover:text-indigo-300"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open full size in a new tab
            </a>

            {isPending(proofRow) && (
              <p className="text-xs text-slate-500">
                Check the amount, date and recipient on the screenshot against the
                request above before crediting. Approving credits the wallet
                immediately.
              </p>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={!!rejectRow}
        onClose={() => setRejectRow(null)}
        title="Reject deposit"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectRow(null)}>
              Cancel
            </Button>
            <Button variant="danger" form="reject-deposit-form" type="submit" disabled={rejecting}>
              {rejecting ? 'Rejecting…' : 'Reject deposit'}
            </Button>
          </>
        }
      >
        <form id="reject-deposit-form" onSubmit={reject} className="space-y-4">
          <p className="text-sm text-slate-400">
            Rejecting marks this {inr(rejectRow?.amount)} deposit as rejected. No funds are credited.
          </p>
          <Field label="Reason (optional)">
            <Textarea
              rows={3}
              placeholder="e.g. Payment not received"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </Field>
        </form>
      </Modal>
    </AdminShell>
  );
}
