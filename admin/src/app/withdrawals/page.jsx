'use client';

import { useMemo, useState } from 'react';
import {
  ArrowUpFromLine,
  Check,
  X,
  Wallet,
  Clock,
  CheckCircle2,
  XCircle,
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

/** Local calendar date as YYYY-MM-DD (not UTC — ops work in local time). */
function localDateISO(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Row fields the filter bar's search text looks in.
const WITHDRAWAL_SEARCH_KEYS = ['username', 'full_name', 'reference_number', 'affiliate_name'];

const METHOD_LABELS = {
  bank_transfer: 'Bank Transfer',
  upi: 'UPI',
  crypto: 'Crypto',
};

// The player's payout destination, stored by services.create_withdrawal as a
// "Label: value | Label: value" string. Split back into rows so an admin can
// read (and copy) each part instead of scanning one long line.
function PayoutDetails({ reference }) {
  if (!reference) return <span className="text-slate-600">—</span>;

  const parts = reference.split('|').map((p) => p.trim()).filter(Boolean);
  // One icon copies the whole cell, one "Label: value" per line.
  const copyText = parts
    .map((part) => {
      const idx = part.indexOf(':');
      return idx === -1 ? part : `${part.slice(0, idx).trim()}: ${part.slice(idx + 1).trim()}`;
    })
    .join('\n');
  return (
    <div className="flex items-start gap-1">
      <div className="space-y-0.5">
        {parts.map((part) => {
          const idx = part.indexOf(':');
          const label = idx === -1 ? null : part.slice(0, idx).trim();
          const value = idx === -1 ? part : part.slice(idx + 1).trim();
          return (
            <p key={part} className="whitespace-nowrap text-xs">
              {label && <span className="text-slate-500">{label}: </span>}
              <span className="font-mono text-slate-200">{value}</span>
            </p>
          );
        })}
      </div>
      <CopyButton value={copyText} label="Payout details" />
    </div>
  );
}

const TAB_COPY = {
  all: {
    title: 'Withdrawals',
    subtitle: (n) => `${n} in total`,
    empty: 'No withdrawals',
    hint: 'Every request — pending, approved and rejected — in one list.',
  },
  pending: {
    title: 'Pending Withdrawals',
    subtitle: (n) => `${n} awaiting review`,
    empty: 'No pending withdrawals',
    hint: 'Approved payouts move to Transactions.',
  },
  approved: {
    title: 'Approved Withdrawals',
    subtitle: (n) => `${n} paid out`,
    empty: 'No approved withdrawals',
    hint: 'Payouts you approve appear here.',
  },
  rejected: {
    title: 'Rejected Withdrawals',
    subtitle: (n) => `${n} rejected`,
    empty: 'No rejected withdrawals',
    hint: 'Rejected payouts appear here; the funds were returned to the player.',
  },
};

/** A request still awaiting review — the only kind that can be actioned. */
const isPending = (r) => r?.status === 'pending' || r?.status === 'processing';

export default function AdminWithdrawalsPage() {
  const [tab, setTab] = useState('pending');
  // Cards + list default to today; Filters can widen/narrow the range.
  const [dateFrom, setDateFrom] = useState(localDateISO);
  const [dateTo, setDateTo] = useState(localDateISO);
  // One player's withdrawals ({ id, username, full_name }), or everyone's.
  const [player, setPlayer] = useState(null);
  // The filter bar's search text (filters the table rows) and payout method.
  const [term, setTerm] = useState('');
  const [method, setMethod] = useState('');
  const today = localDateISO();
  const dateParams = useMemo(() => {
    const params = new URLSearchParams();
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    if (player) params.set('userId', String(player.id));
    return params.toString();
  }, [dateFrom, dateTo, player]);
  const { data: items, loading, reload, setData } = useAdminData(
    `/api/v1/admin/withdrawals/pending?tab=${tab}${dateParams ? `&${dateParams}` : ''}`,
    [tab, dateParams],
  );
  // Badge counts load separately so they stay accurate regardless of which
  // tab's rows are currently on screen.
  const { data: counts, reload: reloadCounts } = useAdminData(
    `/api/v1/admin/withdrawals/counts${dateParams ? `?${dateParams}` : ''}`,
    [dateParams],
  );
  // A new request lands in the list without the operator refreshing.
  useNotificationRefresh('withdrawal', () => {
    reload({ silent: true });
    reloadCounts({ silent: true });
  });
  const [rejectRow, setRejectRow] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);

  const approve = async (row) => {
    const ok = await confirmDialog({
      title: 'Approve withdrawal?',
      // Show the destination here too: this dialog is the last step before the
      // money actually leaves, so the admin should confirm where it is going.
      text:
        `Approve payout of ${inr(row.amount)} to ${row.full_name || row.username}` +
        ` via ${METHOD_LABELS[row.payment_method] ?? row.payment_method ?? 'unknown method'}.` +
        (row.reference_number ? `\n\n${row.reference_number}` : ''),
      confirmText: 'Approve',
      icon: 'question',
    });
    if (!ok) return;
    try {
      await adminApi(`/api/v1/admin/withdrawals/${row.id}/approve`, { method: 'POST' });
      toast.success('Withdrawal approved');
      setData((prev) => prev?.filter((w) => w.id !== row.id) ?? []);
      reloadCounts();
    } catch (e) {
      toast.error(e.message);
      reload();
    }
  };

  const reject = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/withdrawals/${rejectRow.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason }),
      });
      toast.success('Withdrawal rejected & funds returned');
      setData((prev) => prev?.filter((w) => w.id !== rejectRow.id) ?? []);
      reloadCounts();
      setRejectRow(null);
      setRejectReason('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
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
      render: (r) => <span className="font-semibold text-rose-400">{inr(r.amount)}</span>,
    },
    {
      key: 'payment_method',
      label: 'Method',
      render: (r) => (
        <span className="text-xs font-medium text-slate-300">
          {METHOD_LABELS[r.payment_method] ?? r.payment_method ?? '—'}
        </span>
      ),
    },
    {
      key: 'reference_number',
      label: 'Payout details',
      sortable: false,
      render: (r) => <PayoutDetails reference={r.reference_number} />,
    },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    // Why the payout was turned down (or any note left on it) — shown on every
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
    // Approve/Reject apply only to a request still awaiting review; a settled
    // one would be refused server-side, so the buttons are not shown.
    ...(tab === 'pending' || tab === 'all'
      ? [
          {
            key: 'actions',
            label: '',
            render: (r) => isPending(r) && (
              <div className="flex justify-end gap-1.5">
                <Button variant="success" size="sm" icon={Check} onClick={() => approve(r)}>
                  Approve
                </Button>
                <Button variant="danger" size="sm" icon={X} onClick={() => setRejectRow(r)}>
                  Reject
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const copy = TAB_COPY[tab];
  const sums = counts?.sums;
  const listed = cashierTabCount(counts, 'all') ?? 0;
  const rangeChanged = dateFrom !== today || dateTo !== today;

  // Payout methods present in the loaded rows.
  const methodOptions = useMemo(
    () => [...new Set((items || []).map((r) => r.payment_method).filter(Boolean))].sort(),
    [items],
  );
  // The table follows the bar's search text and method; cards don't (they come
  // from the API for the picked player / period).
  const shown = useMemo(() => {
    const q = term.trim().toLowerCase();
    return (items || []).filter((r) => {
      if (method && r.payment_method !== method) return false;
      if (!q) return true;
      return WITHDRAWAL_SEARCH_KEYS.some((k) => String(r[k] ?? '').toLowerCase().includes(q));
    });
  }, [items, term, method]);

  // Picking a player shows everything they requested in the range.
  const pickPlayer = (next) => {
    setPlayer(next);
    if (next) setTab('all');
  };

  // For one player the headline is what was actually paid out, and the count
  // of everything listed for them; for everyone, the sum per status.
  const cards = player
    ? [
        {
          label: 'Total withdrawals',
          value: inr(sums?.approved ?? 0),
          icon: CheckCircle2,
          accent: 'emerald',
          hint: `${counts?.approved ?? 0} paid out`,
        },
        {
          label: 'Pending',
          value: inr(sums?.pending ?? 0),
          icon: Clock,
          accent: 'amber',
          hint: `${counts?.pending ?? 0} awaiting`,
        },
        {
          label: 'Rejected',
          value: inr(sums?.rejected ?? 0),
          icon: XCircle,
          accent: 'rose',
          hint: `${counts?.rejected ?? 0} rejected`,
        },
        { label: 'Transactions', value: listed, icon: Receipt, accent: 'brand', hint: 'Every status' },
      ]
    : [
        {
          label: 'Total sum',
          value: inr(sums?.total ?? 0),
          icon: Wallet,
          accent: 'brand',
          hint: `${listed} withdrawals`,
        },
        {
          label: 'Pending sum',
          value: inr(sums?.pending ?? 0),
          icon: Clock,
          accent: 'amber',
          hint: `${counts?.pending ?? 0} awaiting`,
        },
        {
          label: 'Approved sum',
          value: inr(sums?.approved ?? 0),
          icon: CheckCircle2,
          accent: 'emerald',
          hint: `${counts?.approved ?? 0} paid out`,
        },
        {
          label: 'Rejected sum',
          value: inr(sums?.rejected ?? 0),
          icon: XCircle,
          accent: 'rose',
          hint: `${counts?.rejected ?? 0} rejected`,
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
          player || rangeChanged || method
            ? () => {
                const t = localDateISO();
                setPlayer(null);
                setDateFrom(t);
                setDateTo(t);
                setMethod('');
              }
            : undefined
        }
      >
        <Select aria-label="Payout method" value={method} onChange={(e) => setMethod(e.target.value)} className="sm:w-40 sm:flex-none">
          <option value="">All methods</option>
          {methodOptions.map((m) => (
            <option key={m} value={m}>
              {METHOD_LABELS[m] ?? m}
            </option>
          ))}
        </Select>
      </CashierFilterBar>
      {player && (
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">
          Withdrawals
          <span className="normal-case tracking-normal text-slate-400">
            {' · '}
            {playerLabel(player)} · {dateFrom ? fmtDateOnly(dateFrom) : 'all time'}
            {dateTo && dateTo !== dateFrom ? ` to ${fmtDateOnly(dateTo)}` : ''}
          </span>
        </p>
      )}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:mb-5 sm:gap-3 xl:grid-cols-4">
        {cards.map((card) => (
          <StatCard key={card.label} {...card} />
        ))}
      </div>
      <DataTable
        stickyHeader
        // Approved payouts (a Pending or Rejected tab adds its own rows).
        summaryBar={(pageRows, allRows) => (
          <CashierTotalBar
            pageRows={pageRows}
            allRows={allRows}
            tab={tab}
            noun="withdrawal"
            tone="text-rose-400"
          />
        )}
        columns={columns}
        rows={shown}
        mobileCard={cashierMobileCard(columns)}
        loading={loading}
        noun="withdrawal"
        pageSize={15}
        emptyIcon={ArrowUpFromLine}
        emptyMessage={term.trim() ? `No withdrawals match “${term.trim()}”` : copy.empty}
        emptyHint={copy.hint}
      />

      <Modal
        open={!!rejectRow}
        onClose={() => setRejectRow(null)}
        title="Reject withdrawal"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectRow(null)}>
              Cancel
            </Button>
            <Button variant="danger" form="reject-form" type="submit" disabled={busy}>
              {busy ? 'Rejecting…' : 'Reject & refund'}
            </Button>
          </>
        }
      >
        <form id="reject-form" onSubmit={reject} className="space-y-4">
          <p className="text-sm text-slate-400">
            Rejecting returns {inr(rejectRow?.amount)} to the player&apos;s main balance.
          </p>
          <Field label="Reason (optional)">
            <Textarea
              rows={3}
              placeholder="e.g. KYC mismatch"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </Field>
        </form>
      </Modal>
    </AdminShell>
  );
}
