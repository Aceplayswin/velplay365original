'use client';

import { useEffect, useState } from 'react';
import { Receipt } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import PlayerProfileModal from '@/components/admin/PlayerProfileModal';
import {
  AdminShell,
  DataTable,
  Input,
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
      // Full name over username; opens the player's profile.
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
        const note = String(r.notes || r.description || '').trim().toLowerCase();
        if (r.type !== 'bet_settlement' && note !== 'win' && note !== 'loss') {
          return '—';
        }
        // A bet's row shows its round's result, whichever ledger row (stake or
        // payout) stands for the bet.
        if (r.result === 'pending') {
          return <span className="text-amber-400">Pending</span>;
        }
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
          if (pl == null) return '—';
          isWin = note === 'loss' ? false : (note === 'win' ? true : pl >= 0);
        }
        return (
          <div className="flex flex-col items-start leading-tight">
            <span className={isWin ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
              {isWin ? '+' : '−'}{inr(Math.abs(pl))}
            </span>
            <span className="text-xs text-slate-500">{isWin ? 'Win' : 'Loss'}</span>
          </div>
        );
      },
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

  return (
    <AdminShell title="Transactions" subtitle="All deposits, withdrawals and adjustments">
      <DataTable
        columns={columns}
        rows={txs}
        loading={loading}
        compact
        searchable
        inlineFilters
        filterActive={filterActive}
        onFilterApply={() => setApplied(draft)}
        onFilterClear={() => {
          setDraft(emptyFilters);
          setApplied(emptyFilters);
        }}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Type:
              </span>
              <Select
                value={draft.type}
                onChange={(e) => setDraft((d) => ({ ...d, type: e.target.value }))}
                className="w-48 text-xs"
              >
                <option value="">All</option>
                {TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Date:
              </span>
              <Input
                type="date"
                value={draft.dateFrom}
                onChange={(e) => setDraft((d) => ({ ...d, dateFrom: e.target.value }))}
                className="w-36 text-xs"
              />
              <span className="text-xs text-slate-500">to</span>
              <Input
                type="date"
                value={draft.dateTo}
                onChange={(e) => setDraft((d) => ({ ...d, dateTo: e.target.value }))}
                className="w-36 text-xs"
              />
            </div>
          </div>
        }
        searchKeys={['username', 'full_name', 'bet_id', 'reference_number', 'game_name', 'game_provider', 'description', 'adjustment_category_label']}
        searchPlaceholder="Search transactions…"
        noun="transaction"
        pageSize={20}
        emptyIcon={Receipt}
        emptyMessage="No transactions"
      />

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
