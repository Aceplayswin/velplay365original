'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Receipt } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import PlayerProfileModal from '@/components/admin/PlayerProfileModal';
import {
  DateRangeInput,
  AdminShell,
  DataTable,
  LedgerTypeCell,
  Select,
  StatusBadge,
  TxReference,
  toast,
  inr,
  fmtDateOnly,
  fmtTime,
} from '@/components/admin/AdminShell';

// The manual_* values are not ledger types: the API maps them to manual
// adjustments of each wallet, and "Bonus credit" to promotions only.
const TYPE_OPTIONS = [
  { value: 'deposit', label: 'Deposit' },
  { value: 'withdrawal', label: 'Withdrawal' },
  { value: 'manual_adjustment', label: 'Manual adjustment (all)' },
  { value: 'manual_real_money', label: 'Manual · Real Money' },
  { value: 'manual_bonus_money', label: 'Manual · Bonus Money' },
  { value: 'bonus_credit', label: 'Bonus credit (promotion)' },
  { value: 'bet_settlement', label: 'Bet settlement' },
  { value: 'refund', label: 'Refund' },
];

// A bet row's profit/loss, exactly as the Result column has always worked it
// out. Returns null (not a bet / no figure), { pending: true }, or
// { pl, isWin } with pl signed (+ win, − loss). Shared by the cell and the
// footer total so the two can never disagree.
function resultOf(r) {
  const note = String(r.notes || r.description || '').trim().toLowerCase();
  if (r.type !== 'bet_settlement' && note !== 'win' && note !== 'loss') return null;
  if (r.result === 'pending') return { pending: true };
  let pl = r.profit_loss;
  let isWin;
  if (r.result) {
    isWin = pl >= 0;
  } else {
    if (pl == null) {
      if (r.win_amount != null && r.bet_amount != null) {
        pl = r.win_amount - r.bet_amount;
      } else if (r.bet_amount != null && r.amount != null) {
        pl = note === 'win'
          ? (r.amount > r.bet_amount ? r.amount - r.bet_amount : r.amount)
          : -r.bet_amount;
      } else if (r.amount != null) {
        pl = note === 'win' ? r.amount : -r.amount;
      }
    } else if (note === 'loss' && pl > 0) {
      pl = -pl;
    }
    if (pl == null) return null;
    isWin = note === 'loss' ? false : (note === 'win' ? true : pl >= 0);
  }
  return { pl: isWin ? Math.abs(pl) : -Math.abs(pl), isWin };
}

// The Bet Amount column's figure (falls back to the row amount).
const amountOf = (r) => Number(r.bet_amount != null ? r.bet_amount : r.amount) || 0;

// Footer totals, over every row that survives search / filters.
const sumAmount = (rows) => (rows || []).reduce((s, r) => s + amountOf(r), 0);
const sumResult = (rows) =>
  (rows || []).reduce((s, r) => {
    const res = resultOf(r);
    return res && !res.pending ? s + Number(res.pl || 0) : s;
  }, 0);

function SignedMoney({ value }) {
  const up = value >= 0;
  return (
    <span className={`tabular-nums ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
      {up ? '+' : '−'}{inr(Math.abs(value))}
    </span>
  );
}

const emptyFilters = {
  type: '',
  dateFrom: '',
  dateTo: '',
};

// A read-only ledger: pending deposits and withdrawals are approved or rejected
// on the Deposits and Withdrawals pages, so this page only reports each row
// and its status.
export default function AdminTransactionsPage() {
  const [draft, setDraft] = useState(emptyFilters);
  const [applied, setApplied] = useState(emptyFilters);
  const [txs, setTxs] = useState(null);
  const [loading, setLoading] = useState(true);
  const [listVersion, setListVersion] = useState(0);
  // Player profile popup opened from the User column.
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const openProfile = async (userId) => {
    if (!userId) return;
    setProfileLoading(true);
    setProfile({ id: userId });
    try {
      setProfile(await adminApi(`/api/v1/admin/users/${userId}`));
    } catch (e) {
      toast.error(e.message);
      setProfile(null);
    } finally {
      setProfileLoading(false);
    }
  };

  const refreshProfile = async () => {
    const userId = profile?.id;
    if (!userId) return;
    setListVersion((v) => v + 1);
    try {
      const fresh = await adminApi(`/api/v1/admin/users/${userId}`);
      setProfile((d) => (d?.id === userId ? fresh : d));
    } catch (e) {
      toast.error(e.message);
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({ limit: '200' });
    if (applied.type) params.set('type', applied.type);
    if (applied.dateFrom) params.set('from', applied.dateFrom);
    if (applied.dateTo) params.set('to', applied.dateTo);
    adminApi(`/api/v1/admin/transactions?${params}`)
      .then((res) => active && setTxs(res))
      .catch((e) => active && toast.error(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [applied, listVersion]);

  const columns = [
    {
      key: 'username',
      label: 'User',
      // Pinned on the left (like /users) so the player stays in view while the
      // table scrolls sideways. Full name over username; opens the profile.
      sticky: true,
      render: (r) => (
        <button
          type="button"
          onClick={() => openProfile(r.user_id)}
          title="View player profile"
          className="text-left transition hover:underline"
        >
          <p className="whitespace-nowrap font-medium text-indigo-300 hover:text-indigo-200">
            {r.full_name || '—'}
          </p>
          <p className="whitespace-nowrap text-xs text-slate-500">{r.username || '—'}</p>
        </button>
      ),
    },
    // The sportsbook's bet id; rounds without one (casino) show their reference.
    { key: 'bet_id', label: 'Bet Id', sortable: false, render: (r) => <TxReference transaction={r} /> },
    { key: 'game_provider', label: 'Provider', sortable: false, render: (r) => r.game_provider || '—' },
    {
      key: 'game_name',
      label: 'Game Name',
      sortable: false,
      render: (r) =>
        r.game_name ? (
          <div className="whitespace-nowrap">
            <p className="text-slate-200">{r.game_name}</p>
            {r.game_category && (
              <p className="text-xs capitalize text-slate-500">
                {r.game_category.replace(/_/g, ' ')}
              </p>
            )}
          </div>
        ) : (
          '—'
        ),
    },
    {
      key: 'type',
      label: 'Type',
      // A manual adjustment names the wallet it moved: Real Money or Bonus Money.
      render: (r) => <LedgerTypeCell row={r} />,
    },
    {
      key: 'balance_before',
      label: 'Balance Before',
      render: (r) => (r.balance_before == null ? '—' : inr(r.balance_before)),
    },
    {
      key: 'bet_amount',
      label: 'Bet Amount',
      render: (r) => inr(r.bet_amount != null ? r.bet_amount : r.amount),
      footer: (_pageRows, allRows) => <span className="tabular-nums text-white">{inr(sumAmount(allRows))}</span>,
    },
    {
      // After the stake was taken: Balance Before − Bet Amount. One row per
      // bet — a payout booked after its stake is folded into the stake's row.
      key: 'balance_after_stake',
      label: 'Balance After',
      render: (r) => (r.balance_after_stake == null ? '—' : inr(r.balance_after_stake)),
    },
    {
      key: 'result',
      label: 'Result',
      sortable: false,
      render: (r) => {
        // A bet's row shows its round's result, whichever ledger row (stake or
        // payout) stands for the bet.
        const res = resultOf(r);
        if (!res) return '—';
        if (res.pending) return <span className="text-amber-400">Pending</span>;
        return (
          <div className="flex flex-col items-start leading-tight">
            <span className={res.isWin ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
              {res.isWin ? '+' : '−'}{inr(Math.abs(res.pl))}
            </span>
            <span className="text-xs text-slate-500">{res.isWin ? 'Win' : 'Loss'}</span>
          </div>
        );
      },
      footer: (_pageRows, allRows) => <SignedMoney value={sumResult(allRows)} />,
    },
    {
      key: 'balance_after_result',
      label: 'Balance After Result',
      // Balance After plus the bet's payout; blank while pending.
      render: (r) => (r.balance_after_result == null ? '—' : inr(r.balance_after_result)),
    },
    // How the bet ended; the raw ledger note stays on the row for the popup.
    {
      key: 'description',
      label: 'Description',
      sortable: false,
      render: (r) => r.description || r.notes || '—',
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'created_at',
      label: 'Created',
      render: (r) => {
        if (!r.created_at) return '—';
        const dt = new Date(r.created_at);
        return (
          <div className="whitespace-nowrap">
            <p className="text-slate-200">{fmtDateOnly(dt)}</p>
            <p className="text-xs text-slate-500">{fmtTime(dt)}</p>
          </div>
        );
      },
    },
    {
      key: 'settled_at',
      label: 'Settled',
      sortable: false,
      // A bet's row settles when its round did, not when the stake was booked.
      render: (r) => {
        const settled = r.bet_settled_at ?? r.settled_at;
        if (!settled) return '—';
        const dt = new Date(settled);
        return (
          <div className="whitespace-nowrap">
            <p className="text-slate-200">{fmtDateOnly(dt)}</p>
            <p className="text-xs text-slate-500">{fmtTime(dt)}</p>
          </div>
        );
      },
    },
  ];

  const filterActive = Object.values(applied).some((v) => v !== '');

  // Phone layout: each transaction as a card. Cells reuse the column renders,
  // so the card and the table always agree (notably the Result calculation).
  const cell = (key, row) => columns.find((c) => c.key === key)?.render(row);
  const mobileCard = (row) => {
    const result = cell('result', row);
    const hasGame = row.game_name || row.game_provider;
    return (
      <>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">{cell('username', row)}</div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <StatusBadge status={row.status} />
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <LedgerTypeCell row={row} />
          {hasGame && (
            <span className="min-w-0 truncate text-slate-400">
              {row.game_name || '—'}
              {row.game_provider && <span className="text-slate-500"> · {row.game_provider}</span>}
            </span>
          )}
        </div>

        <dl className="mt-2.5 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 text-center">
          {[
            ['Before', row.balance_before == null ? '—' : inr(row.balance_before), 'text-slate-400'],
            ['Amount', inr(row.bet_amount != null ? row.bet_amount : row.amount), 'text-white'],
            ['After', row.balance_after_stake == null ? '—' : inr(row.balance_after_stake), 'text-slate-400'],
          ].map(([label, value, tone]) => (
            <div key={label} className="min-w-0 bg-slate-950 px-1.5 py-1.5">
              <dt className="text-[9px] uppercase tracking-wider text-slate-500">{label}</dt>
              <dd className={`truncate text-xs font-semibold tabular-nums ${tone}`}>{value}</dd>
            </div>
          ))}
        </dl>

        {result !== '—' && (
          <div className="mt-2 flex items-center justify-between gap-3 rounded-lg bg-slate-950/60 px-2.5 py-1.5">
            <div className="text-xs">{result}</div>
            <div className="text-right">
              <p className="text-[9px] uppercase tracking-wider text-slate-500">Balance after result</p>
              <p className="text-xs font-semibold tabular-nums text-slate-200">
                {row.balance_after_result == null ? '—' : inr(row.balance_after_result)}
              </p>
            </div>
          </div>
        )}

        <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-slate-500">
          <div className="min-w-0 truncate">{cell('bet_id', row)}</div>
          <span className="shrink-0">
            {row.created_at ? `${fmtDateOnly(new Date(row.created_at))} · ${fmtTime(new Date(row.created_at))}` : '—'}
          </span>
        </div>
        {(row.description || row.notes) && (
          <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">{row.description || row.notes}</p>
        )}
      </>
    );
  };

  // Phones show cards, and DataTable does not render its footer there, so the
  // same totals sit in a strip above the list (over the rows loaded for the
  // current filters; the table footer also follows the search box).
  // The bar is portalled to <body>: AdminShell's <main> keeps a transform from
  // its fade-in animation (`animate-fade-up … both`), which would make a
  // `fixed` child stick to <main> instead of the screen.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const phoneTotals = useMemo(
    () => ({ count: (txs || []).length, amount: sumAmount(txs), result: sumResult(txs) }),
    [txs],
  );

  return (
    <AdminShell title="Transactions" subtitle="All deposits, withdrawals and adjustments">
      <DataTable
        columns={columns}
        rows={txs}
        mobileCard={mobileCard}
        loading={loading}
        compact
        stickyHeader
        searchable
        inlineFilters
        filterActive={filterActive}
        onFilterApply={() => setApplied(draft)}
        onFilterClear={() => {
          setDraft(emptyFilters);
          setApplied(emptyFilters);
        }}
        filters={
          <>
            <Select
              aria-label="Transaction type"
              value={draft.type}
              onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value }))}
              className="sm:w-48 sm:flex-none"
            >
              <option value="">All types</option>
              {TYPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
            <DateRangeInput
              label="Date"
              from={draft.dateFrom}
              to={draft.dateTo}
              onFromChange={(e) => setDraft((d) => ({ ...d, dateFrom: e.target.value }))}
              onToChange={(e) => setDraft((d) => ({ ...d, dateTo: e.target.value }))}
            />
          </>
        }
        searchKeys={['username', 'full_name', 'bet_id', 'reference_number', 'game_name', 'game_provider', 'description', 'adjustment_category_label']}
        searchPlaceholder="Search transactions…"
        noun="transaction"
        pageSize={20}
        emptyIcon={Receipt}
        emptyMessage="No transactions"
      />

      {/* Phone totals: a bar fixed to the bottom of the screen (DataTable
          footers don't render in mobile cards). The spacer keeps the last card
          and the pager clear of it. */}
      {txs && txs.length > 0 && (
        <>
          <div className="h-16 md:hidden" aria-hidden />
          {mounted && createPortal(
          <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-700 bg-slate-950/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(0,0,0,0.45)] backdrop-blur md:hidden">
            <dl className="grid grid-cols-3 divide-x divide-slate-800">
              {[
                ['Rows', phoneTotals.count.toLocaleString('en-IN'), 'text-white'],
                ['Bet amount', inr(phoneTotals.amount), 'text-white'],
                [
                  'Net result',
                  `${phoneTotals.result >= 0 ? '+' : '−'}${inr(Math.abs(phoneTotals.result))}`,
                  phoneTotals.result >= 0 ? 'text-emerald-400' : 'text-rose-400',
                ],
              ].map(([label, value, tone]) => (
                <div key={label} className="min-w-0 px-3 py-2.5">
                  <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
                  <dd className={`truncate text-sm font-bold tabular-nums ${tone}`}>{value}</dd>
                </div>
              ))}
            </dl>
          </div>,
          document.body,
          )}
        </>
      )}

      <PlayerProfileModal
        open={!!profile}
        detail={profile}
        loading={profileLoading}
        onClose={() => setProfile(null)}
        onRefresh={refreshProfile}
      />
    </AdminShell>
  );
}
