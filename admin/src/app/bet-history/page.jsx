'use client';

// Admin bet history — every player's game sessions, with a round-by-round
// drill-down. A session still awaiting the provider's result reads Pending
// rather than being reported as a loss. A round's result can be set by hand
// from the drill-down; the player's wallet moves by the difference.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, Dices, Receipt } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  EditResultButton,
  RoundResultModal,
  useCanEditRoundResults,
} from '@/components/admin/RoundResultModal';
import PlayerProfileModal, { SportsBetDetailModal } from '@/components/admin/PlayerProfileModal';
import {
  AdminShell,
  Button,
  Field,
  Input,
  Modal,
  Select,
  StatCard,
  DataTable,
  Pagination,
  toast,
  inr,
  fmtDate,
  fmtDateOnly,
  fmtTime,
} from '@/components/admin/AdminShell';

const PAGE_SIZE = 50;

// The settlement report expects the player-profile sports-bet shape. A bet
// history round already carries the stake, the result and, for sportsbook
// play, the match the stake was placed on.
function settlementFromRound(round) {
  if (!round) return null;
  const pending = round.result === 'pending' || round.settle_status === 'pending';
  return {
    id: round.serial_number || round.game_round || round.id,
    bet_id: round.bet_id,
    selection_name: round.selection_name || round.game_name,
    line: round.line,
    runs: round.runs,
    event_name: round.event_name,
    event_key: round.event_key || round.game_round,
    sport: round.sport,
    home: round.home,
    away: round.away,
    league: round.league,
    market_name: round.market_name || round.game_name,
    winner: round.winner,
    side: round.side,
    odds: round.odds,
    stake: round.bet_amount,
    profit_loss: pending ? null : round.profit_loss,
    status: round.result,
    placed_at: round.placed_at || round.created_at,
    settled_at: pending ? null : round.settled_at,
    created_at: round.created_at,
    round: {
      game_name: round.game_name,
      provider: round.provider,
      category: round.category,
      game_round: round.game_round,
      serial_number: round.serial_number,
      win_amount: round.win_amount,
      settle_status: round.settle_status,
      line: round.line,
      runs: round.runs,
    },
  };
}

// Columns for the per-session round breakdown shown in the detail modal.
// `onEdit` is passed when the signed-in role may set a round's result by hand.
// `onOpen` opens the round's settlement report.
const roundColumns = (onEdit, onOpen) => [
  {
    // The sportsbook's bet id; rounds without one (casino) show their reference.
    key: 'bet_id',
    label: 'Bet Id',
    sortValue: (r) => r.bet_id || r.serial_number || r.game_round,
    render: (r) => (
      <button
        type="button"
        onClick={() => onOpen(r)}
        title="View round details"
        className="inline-flex max-w-[180px] items-center gap-1 truncate font-mono text-xs text-indigo-300 transition hover:text-indigo-200 hover:underline"
      >
        <Receipt className="h-3 w-3 shrink-0" />
        <span className="truncate">{r.bet_id || r.serial_number || r.game_round || '—'}</span>
      </button>
    ),
  },
  {
    key: 'game_name',
    label: 'Game',
    render: (r) => (
      <div>
        <p>{r.game_name || '—'}</p>
        {r.provider && <p className="text-xs text-slate-500">{r.provider}</p>}
        {r.category && (
          <p className="text-xs capitalize text-slate-500">{r.category.replace(/_/g, ' ')}</p>
        )}
      </div>
    ),
  },
  {
    key: 'balance_before',
    label: 'Balance before',
    align: 'right',
    render: (r) => (
      <span className="text-slate-400">
        {r.balance_before == null ? '—' : inr(r.balance_before)}
      </span>
    ),
  },
  { key: 'bet_amount', label: 'Bet amount', align: 'right', render: (r) => inr(r.bet_amount) },
  {
    key: 'balance_after',
    label: 'Balance after',
    align: 'right',
    render: (r) => (
      <span className="text-slate-400">{r.balance_after == null ? '—' : inr(r.balance_after)}</span>
    ),
  },
  // One wager per row, so the result is that round's own outcome: the payout a
  // provider sends as a second callback is folded into the stake it belongs to
  // rather than listed as a separate +win line.
  {
    key: 'result',
    label: 'Result',
    align: 'right',
    sortValue: (r) => r.profit_loss,
    render: (r) => (
      <div className="flex items-center justify-end gap-2">
        {r.result === 'pending' ? (
          <span className="text-amber-400">Pending</span>
        ) : (
          <div className="flex flex-col items-end leading-tight">
            <span className={r.profit_loss >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {r.profit_loss >= 0 ? '+' : '−'}
              {inr(Math.abs(r.profit_loss))}
            </span>
            <span className="text-xs text-slate-500">
              {r.profit_loss >= 0 ? 'Win' : 'Loss'}
            </span>
          </div>
        )}
        {onEdit && r.editable && <EditResultButton onClick={() => onEdit(r)} />}
      </div>
    ),
  },
  // Placed and settled are separate moments for anything that resolves late
  // (sports, lottery). One combined "Time" column could not show how long a
  // stake waited for its result.
  {
    key: 'created_at',
    label: 'Created',
    render: (r) => <span className="text-slate-400">{fmtDate(r.created_at)}</span>,
  },
  {
    key: 'settled_at',
    label: 'Settled',
    render: (r) => (
      <span className="text-slate-400">{r.settled_at ? fmtDate(r.settled_at) : '—'}</span>
    ),
  },
];

export default function AdminBetHistoryPage() {
  const [filters, setFilters] = useState({ gameType: '', status: '', userId: '', from: '', to: '' });
  const [applied, setApplied] = useState(filters);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  // Term the table escalated to the server because nothing on the loaded page
  // matched it. Empty means we are showing the plain, unsearched listing.
  const [serverQuery, setServerQuery] = useState('');
  const [searchingServer, setSearchingServer] = useState(false);
  // Round whose result is being set by hand, and a counter that refetches the
  // listing once one is saved (the session's totals and result move with it).
  const [editing, setEditing] = useState(null);
  const [reportRound, setReportRound] = useState(null);
  const [listVersion, setListVersion] = useState(0);
  // Player profile popup opened from the Player column.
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

  const canEditResults = useCanEditRoundResults();
  const detailColumns = useMemo(
    () => roundColumns(canEditResults ? setEditing : null, setReportRound),
    [canEditResults],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(page * PAGE_SIZE),
    });
    Object.entries(applied).forEach(([k, v]) => v && params.set(k, v));
    if (serverQuery) params.set('search', serverQuery);

    adminApi(`/api/v1/admin/bet-history?${params}`)
      .then((res) => active && setData(res))
      .catch((e) => active && toast.error(e.message))
      .finally(() => {
        if (!active) return;
        setLoading(false);
        setSearchingServer(false);
      });
    return () => {
      active = false;
    };
  }, [applied, page, serverQuery, listVersion]);

  // Called by the table only after its own on-page search comes up empty.
  const handleServerSearch = useCallback(
    (term) => {
      if (term === serverQuery) return;
      if (term) setSearchingServer(true);
      setPage(0);
      setServerQuery(term);
    },
    [serverQuery],
  );

  const openDetail = async (row) => {
    setDetailLoading(true);
    setDetail({ session: row, rounds: [] });
    try {
      const res = await adminApi(`/api/v1/admin/bet-history/${row.session_uid}/rounds`);
      setDetail(res);
    } catch (e) {
      toast.error(e.message);
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  // The save returns the session's refreshed drill-down, so the modal redraws
  // from it directly — unless it was closed while the save was in flight.
  const handleResultSaved = (res) => {
    setDetail((d) => (d ? res : d));
    setEditing(null);
    setListVersion((v) => v + 1);
  };

  const summary = data?.summary;
  const total = data?.total ?? 0;
  const pages = Math.ceil(total / PAGE_SIZE);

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
    {
      key: 'phone',
      label: 'Phone',
      render: (r) => <span className="whitespace-nowrap font-mono text-xs text-slate-300">{r.phone || '—'}</span>,
    },
    {
      key: 'wallet_balance',
      label: 'Current Balance',
      render: (r) => (r.wallet_balance == null ? '—' : inr(r.wallet_balance)),
    },
    {
      key: 'game_name',
      label: 'Game',
      render: (r) => (
        <div>
          <p className="whitespace-nowrap font-medium text-slate-200">{r.game_name || '—'}</p>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs">
            <span
              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                r.game_type === 'sports' || r.is_sports
                  ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                  : 'bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30'
              }`}
            >
              {r.game_type === 'sports' || r.is_sports ? 'Sports' : 'Casino'}
            </span>
            {r.category && (
              <span className="capitalize text-slate-500">
                {r.category.replace(/_/g, ' ')}
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'rounds',
      label: 'Rounds',
      render: (r) => (
        <span>
          {r.rounds}
          {r.pending_rounds > 0 && (
            <span className="ml-1 text-xs text-amber-400">({r.pending_rounds} open)</span>
          )}
        </span>
      ),
    },
    // Balance before → stake → balance after → result, so a row reads left to
    // right as the money actually moved during the session.
    {
      key: 'first_balance',
      label: 'Balance Before',
      render: (r) => (
        <span className="text-slate-400">
          {r.first_balance != null ? inr(r.first_balance) : '—'}
        </span>
      ),
    },
    { key: 'total_bet', label: 'Bet Amount', render: (r) => inr(r.total_bet) },
    {
      key: 'last_balance',
      label: 'Balance After',
      render: (r) => (
        <span className="text-slate-400">
          {r.last_balance != null ? inr(r.last_balance) : '—'}
        </span>
      ),
    },
    { key: 'result', label: 'Result', render: (r) => <ResultBadge record={r} /> },
    {
      key: 'created_at',
      label: 'Date',
      render: (r) => {
        const d = r.last_played_at || r.created_at;
        if (!d) return '—';
        const dt = new Date(d);
        return (
          <div className="whitespace-nowrap">
            <p className="text-slate-200">{fmtDateOnly(dt)}</p>
            <p className="text-xs text-slate-500">{fmtTime(dt)}</p>
          </div>
        );
      },
    },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <Button variant="secondary" size="sm" onClick={() => openDetail(r)}>
          Rounds
        </Button>
      ),
    },
  ];

  return (
    <AdminShell title="Bet History" subtitle="Play sessions across all players">
      {summary && (
        <div className="mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Sessions" value={total.toLocaleString('en-IN')} icon={Dices} />
          <StatCard label="Total staked" value={inr(summary.total_bet)} accent="sky" />
          <StatCard label="Total paid out" value={inr(summary.total_win)} accent="rose" />
          <StatCard
            label="Gross gaming revenue"
            value={inr(summary.gross_gaming_revenue)}
            accent="emerald"
            hint="Stakes minus payouts"
          />
        </div>
      )}

      <DataTable
        columns={columns}
        rows={data?.records ?? []}
        loading={loading}
        searchable
        searchKeys={['username', 'full_name', 'phone', 'user_id', 'game_name', 'session_uid']}
        searchPlaceholder="Search player, game or session…"
        onServerSearch={handleServerSearch}
        searchingServer={searchingServer}
        serverQuery={serverQuery}
        paginate={false}
        emptyIcon={Dices}
        emptyMessage="No bet history yet"
        emptyHint="Sessions appear here once players place their first bets."
        filterSubtitle="Filter sessions by game type, result, player and date"
        filterActive={!!(applied.gameType || applied.status || applied.userId || applied.from || applied.to)}
        onFilterApply={() => {
          setPage(0);
          setApplied(filters);
        }}
        onFilterClear={() => {
          const cleared = { gameType: '', status: '', userId: '', from: '', to: '' };
          setFilters(cleared);
          setApplied(cleared);
          setPage(0);
        }}
        filters={
          <>
            <Field label="Game Type">
              <Select
                value={filters.gameType}
                onChange={(e) => setFilters({ ...filters, gameType: e.target.value })}
              >
                <option value="">All</option>
                <option value="casino">Casino</option>
                <option value="sports">Sports</option>
              </Select>
            </Field>
            <Field label="Result">
              <Select
                value={filters.status}
                onChange={(e) => setFilters({ ...filters, status: e.target.value })}
              >
                <option value="">All</option>
                <option value="wait">Pending</option>
                <option value="profit">Won</option>
                <option value="loss">Lost</option>
              </Select>
            </Field>
            <Field label="User ID">
              <Input
                value={filters.userId}
                onChange={(e) => setFilters({ ...filters, userId: e.target.value })}
                placeholder="e.g. 42"
              />
            </Field>
            <Field label="From">
              <Input
                type="date"
                value={filters.from}
                onChange={(e) => setFilters({ ...filters, from: e.target.value })}
              />
            </Field>
            <Field label="To">
              <Input
                type="date"
                value={filters.to}
                onChange={(e) => setFilters({ ...filters, to: e.target.value })}
              />
            </Field>
          </>
        }
      />

      {total > 0 && (
        <div className="mt-4">
          <Pagination
            page={page}
            totalPages={pages}
            onPage={setPage}
            total={total}
            perPage={PAGE_SIZE}
            noun="session"
          />
        </div>
      )}

      <Modal
        open={!!detail}
        // Escape reaches every open modal; keep this one up while it is the
        // edit dialog on top of it being dismissed.
        onClose={() => !editing && !reportRound && setDetail(null)}
        title={`Rounds — ${detail?.session?.game_name ?? ''}`}
        size="2xl"
        panelClassName="h-[90vh] border-slate-800 bg-slate-900 shadow-black/60"
      >
        {detail?.session && (
          <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3 text-sm">
            <button
              type="button"
              onClick={() => openProfile(detail.session.user_id)}
              className="text-left transition hover:underline"
              title="View player profile"
            >
              <p className="text-xs uppercase tracking-wide text-slate-500">Player</p>
              <p className="font-semibold text-indigo-300">
                {detail.session.full_name || detail.session.username || '—'}
                {detail.session.full_name && detail.session.username && (
                  <span className="ml-1 font-normal text-slate-500">({detail.session.username})</span>
                )}
              </p>
            </button>
            {[
              ['User ID', detail.session.user_id ?? '—'],
              ['Phone', detail.session.phone || '—'],
              [
                'Current Balance',
                detail.session.wallet_balance == null ? '—' : inr(detail.session.wallet_balance),
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <p className="text-xs uppercase tracking-wide text-slate-500">{k}</p>
                <p className="font-medium text-slate-200">{v}</p>
              </div>
            ))}
          </div>
        )}
        <DataTable
          columns={detailColumns}
          rows={detail?.rounds ?? []}
          loading={detailLoading}
          searchable
          searchKeys={['game_name', 'bet_id', 'game_round']}
          searchPlaceholder="Search rounds…"
          noun="round"
          emptyIcon={Dices}
          emptyMessage="No rounds recorded for this session."
        />
      </Modal>

      <SportsBetDetailModal
        bet={settlementFromRound(reportRound)}
        onClose={() => setReportRound(null)}
      />

      <PlayerProfileModal
        open={!!profile}
        detail={profile}
        loading={profileLoading}
        onClose={() => setProfile(null)}
        onRefresh={refreshProfile}
      />

      {editing && (
        <RoundResultModal
          key={editing.id}
          round={editing}
          player={detail?.session}
          onClose={() => setEditing(null)}
          onSaved={handleResultSaved}
        />
      )}
    </AdminShell>
  );
}

function ResultBadge({ record }) {
  if (record.result === 'pending') {
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-400 ring-1 ring-amber-500/30">
        <Clock className="h-3 w-3" /> Pending
      </span>
    );
  }
  const up = record.profit_loss >= 0;
  return (
    <span className={`font-semibold ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
      {up ? '+' : '−'}
      {inr(Math.abs(record.profit_loss))}
    </span>
  );
}
