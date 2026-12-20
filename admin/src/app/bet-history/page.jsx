'use client';

// Admin bet history — every player's game sessions, with a round-by-round
// drill-down. A session still awaiting the provider's result reads Pending
// rather than being reported as a loss. A round's result can be set by hand
// from the drill-down; the player's wallet moves by the difference.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, Coins, Dices, HandCoins, Receipt, TrendingDown, TrendingUp } from 'lucide-react';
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
  DateRangeInput,
  Input,
  Modal,
  Select,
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

/** Phone layout for one round in the detail modal (same data as roundColumns). */
const roundCard = (onEdit, onOpen) => (r) => {
  const pending = r.result === 'pending';
  const win = r.profit_loss >= 0;
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <button
          type="button"
          onClick={() => onOpen(r)}
          title="View round details"
          className="flex min-w-0 items-center gap-1.5 text-left font-mono text-[11px] text-indigo-300"
        >
          <Receipt className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{r.bet_id || r.serial_number || r.game_round || '—'}</span>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          {pending ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-400 ring-1 ring-amber-500/30">
              <Clock className="h-3 w-3" /> Pending
            </span>
          ) : (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold tabular-nums ring-1 ${
                win
                  ? 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/30'
                  : 'bg-rose-500/10 text-rose-400 ring-rose-500/30'
              }`}
            >
              {win ? '+' : '−'}
              {inr(Math.abs(r.profit_loss))}
            </span>
          )}
          {onEdit && r.editable && <EditResultButton onClick={() => onEdit(r)} />}
        </div>
      </div>

      <p className="mt-1.5 truncate text-xs">
        <span className="font-medium text-slate-200">{r.game_name || '—'}</span>
        {r.provider && <span className="text-slate-500"> · {r.provider}</span>}
        {r.category && <span className="capitalize text-slate-500"> · {r.category.replace(/_/g, ' ')}</span>}
      </p>

      <dl className="mt-2.5 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 text-center">
        {[
          ['Before', r.balance_before == null ? '—' : inr(r.balance_before), 'text-slate-400'],
          ['Bet', inr(r.bet_amount), 'text-white'],
          ['After', r.balance_after == null ? '—' : inr(r.balance_after), 'text-slate-400'],
        ].map(([label, value, tone]) => (
          <div key={label} className="min-w-0 bg-slate-950 px-1.5 py-1.5">
            <dt className="text-[9px] uppercase tracking-wider text-slate-500">{label}</dt>
            <dd className={`truncate text-xs font-semibold tabular-nums ${tone}`}>{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-slate-500">
        <span className="truncate">Placed {fmtDate(r.created_at)}</span>
        <span className="shrink-0">{r.settled_at ? `Settled ${fmtTime(new Date(r.settled_at))}` : 'Not settled'}</span>
      </div>
    </>
  );
};

/* ------------------------------ summary cards ----------------------------- */

const pct = (n) => `${n.toFixed(1)}%`;
const round2 = (n) => Math.round(n * 100) / 100;

// Per-card colour set: icon tile, faded background icon, bar fill.
const TONES = {
  indigo: { tile: 'bg-indigo-500/10 text-indigo-400 ring-indigo-500/20', ghost: 'text-indigo-500', bar: 'bg-indigo-400', text: 'text-indigo-300' },
  sky: { tile: 'bg-sky-500/10 text-sky-400 ring-sky-500/20', ghost: 'text-sky-500', bar: 'bg-sky-400', text: 'text-sky-300' },
  rose: { tile: 'bg-rose-500/10 text-rose-400 ring-rose-500/20', ghost: 'text-rose-500', bar: 'bg-rose-400', text: 'text-rose-300' },
  emerald: { tile: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/20', ghost: 'text-emerald-500', bar: 'bg-emerald-400', text: 'text-emerald-400' },
};

/* Card illustrations: flat SVG art in the card's colour (currentColor), drawn
   with layered opacities. Purely decorative — the figures carry the data. */

function DiceArt() {
  const pip = (cx, cy) => <circle cx={cx} cy={cy} r="4" fill="currentColor" fillOpacity="0.85" />;
  return (
    <svg viewBox="0 0 120 120" fill="none">
      <circle cx="96" cy="22" r="3" fill="currentColor" fillOpacity="0.5" />
      <circle cx="18" cy="96" r="2" fill="currentColor" fillOpacity="0.4" />
      <path d="M14 30l4 4m0-4l-4 4" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2" strokeLinecap="round" />
      <g transform="rotate(-14 52 52)">
        <rect x="24" y="24" width="56" height="56" rx="13" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeOpacity="0.55" strokeWidth="2.5" />
        {pip(38, 38)}{pip(66, 38)}{pip(52, 52)}{pip(38, 66)}{pip(66, 66)}
      </g>
      <g transform="rotate(18 86 84)">
        <rect x="66" y="64" width="40" height="40" rx="10" fill="currentColor" fillOpacity="0.22" stroke="currentColor" strokeOpacity="0.6" strokeWidth="2.5" />
        {pip(76, 74)}{pip(96, 94)}
      </g>
      <path d="M8 58c6-10 14-14 22-14" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 5" />
    </svg>
  );
}

function CoinStackArt() {
  const coin = (x, y, w, key) => (
    <g key={key}>
      <path d={`M${x} ${y}v7a${w / 2} 7 0 0 0 ${w} 0v-7`} fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeOpacity="0.6" strokeWidth="2" />
      <ellipse cx={x + w / 2} cy={y} rx={w / 2} ry="7" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeOpacity="0.7" strokeWidth="2" />
    </g>
  );
  return (
    <svg viewBox="0 0 120 120" fill="none">
      {[0, 1, 2, 3, 4].map((i) => coin(22, 98 - i * 11, 50, `a${i}`))}
      {[0, 1, 2].map((i) => coin(70, 104 - i * 11, 38, `b${i}`))}
      <text x="47" y="56" textAnchor="middle" fontSize="11" fontWeight="700" fill="currentColor" fillOpacity="0.9">₹</text>
      <circle cx="98" cy="30" r="13" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeOpacity="0.6" strokeWidth="2" />
      <text x="98" y="35" textAnchor="middle" fontSize="13" fontWeight="700" fill="currentColor" fillOpacity="0.9">₹</text>
      <path d="M98 50v10m-5-5l5 5 5-5" stroke="currentColor" strokeOpacity="0.5" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PayoutArt() {
  const coin = (cx, cy, r, o) => (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="currentColor" fillOpacity={o * 0.25} stroke="currentColor" strokeOpacity={o} strokeWidth="2" />
      <text x={cx} y={cy + r * 0.38} textAnchor="middle" fontSize={r * 1.05} fontWeight="700" fill="currentColor" fillOpacity={o}>₹</text>
    </g>
  );
  return (
    <svg viewBox="0 0 120 120" fill="none">
      {/* tilted wallet */}
      <g transform="rotate(-18 46 40)">
        <rect x="14" y="22" width="62" height="40" rx="8" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeOpacity="0.6" strokeWidth="2.5" />
        <rect x="52" y="34" width="24" height="16" rx="5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeOpacity="0.6" strokeWidth="2" />
        <circle cx="60" cy="42" r="2.5" fill="currentColor" fillOpacity="0.9" />
      </g>
      {/* coins falling out */}
      {coin(78, 62, 9, 0.85)}
      {coin(92, 84, 8, 0.65)}
      {coin(74, 100, 7, 0.45)}
      <path d="M64 58c6 10 4 22 0 32" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 5" />
      <path d="M104 62c4 8 3 16 0 24" stroke="currentColor" strokeOpacity="0.3" strokeWidth="2" strokeLinecap="round" strokeDasharray="2 5" />
    </svg>
  );
}

function RevenueArt({ up }) {
  const heights = up ? [26, 40, 34, 56, 72] : [72, 56, 62, 40, 26];
  const tops = heights.map((h) => 104 - h);
  const pts = heights.map((h, i) => `${22 + i * 19},${104 - h - 10}`).join(' ');
  const last = [98, tops[4] - 10];
  return (
    <svg viewBox="0 0 120 120" fill="none">
      <path d="M10 104h104" stroke="currentColor" strokeOpacity="0.4" strokeWidth="2" strokeLinecap="round" />
      {heights.map((h, i) => (
        <rect key={i} x={15 + i * 19} y={104 - h} width="14" height={h} rx="3" fill="currentColor" fillOpacity={0.12 + i * 0.07} stroke="currentColor" strokeOpacity="0.5" strokeWidth="1.5" />
      ))}
      <polyline points={pts} stroke="currentColor" strokeOpacity="0.9" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="4.5" fill="currentColor" />
      <circle cx={last[0]} cy={last[1]} r="9" stroke="currentColor" strokeOpacity="0.4" strokeWidth="2" />
      <path
        d={up ? 'M100 18l12-2-2 12M112 16L96 32' : 'M100 34l12 2-2-12M112 36L96 20'}
        stroke="currentColor"
        strokeOpacity="0.7"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * One summary card. Every card has the same anatomy so the row reads as a set:
 * icon tile + label + figure, a thin bar, and a one-line caption. A large faded
 * copy of the icon and a faint wave sit behind the content as decoration.
 */
function SummaryCard({ icon: Icon, tone, label, value, bar, caption, art }) {
  const t = TONES[tone];
  return (
    <div className="group relative min-w-0 overflow-hidden rounded-xl border border-slate-800 bg-slate-900 p-3 transition hover:border-slate-700 sm:p-4">
      {/* Background graphics (decorative) */}
      <svg aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full opacity-[0.06] ${t.ghost}`}>
        <defs>
          <pattern id={`dots-${tone}`} width="14" height="14" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.2" fill="currentColor" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#dots-${tone})`} />
      </svg>
      <div
        aria-hidden
        className={`pointer-events-none absolute -right-3 -top-3 h-20 w-20 opacity-30 sm:-right-2 sm:opacity-40 transition duration-300 group-hover:-translate-y-0.5 group-hover:opacity-60 sm:h-32 sm:w-32 [&>svg]:h-full [&>svg]:w-full ${t.ghost}`}
      >
        {art}
      </div>

      <div className="relative">
        <div className="flex items-center gap-3">
          {/* Phones drop the icon tile; the illustration carries the theme. */}
          <span className={`hidden h-10 w-10 shrink-0 place-items-center rounded-lg ring-1 ring-inset sm:grid ${t.tile}`}>
            <Icon className="h-5 w-5" />
          </span>
          <div className="min-w-0 sm:pr-20">
            <p className="truncate pr-8 text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:pr-0">{label}</p>
            <p className="truncate font-display text-[15px] font-bold tabular-nums text-white sm:text-xl">{value}</p>
          </div>
        </div>
        {/* Bar + caption are desktop-only: the row is pinned to the top of the
            screen, and on phones it has to stay short. */}
        <div className="mt-3.5 hidden sm:block">{bar}</div>
        <p className="mt-1.5 hidden truncate text-[11px] text-slate-400 sm:block">{caption}</p>
      </div>
    </div>
  );
}

function Meter({ value, color }) {
  const w = Math.max(0, Math.min(100, value));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
      <div className={`h-full rounded-full ${color}`} style={{ width: `${w}%` }} />
    </div>
  );
}

/**
 * Bet History headline figures, all derived from the summary the page already
 * loads: average stake per session, the payout ratio (paid ÷ staked) and the
 * house margin (GGR ÷ staked).
 */
function BetSummary({ sessions, staked, paid, ggr }) {
  const payout = staked > 0 ? (paid / staked) * 100 : 0;
  const kept = staked > 0 ? Math.max(0, 100 - payout) : 0;
  const margin = staked > 0 ? (ggr / staked) * 100 : 0;
  const avg = sessions > 0 ? round2(staked / sessions) : 0;
  const up = ggr >= 0;

  return (
    // Pinned under AdminShell's sticky header (h 3.5rem phones / 4rem sm+) so
    // the figures stay on screen while the list scrolls. The negative margins
    // + matching padding stretch its background to <main>'s edges, so rows
    // never show beside it. `sticky` (unlike `fixed`) is not affected by
    // <main>'s fade-in transform.
    <div className="sticky top-14 z-20 -mx-3 mb-3 border-b border-slate-800/80 bg-slate-950/95 px-3 py-2 backdrop-blur sm:top-16 sm:-mx-5 sm:mb-5 sm:px-5 sm:py-3 lg:-mx-6 lg:px-6">
    <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
      <SummaryCard
        icon={Dices}
        tone="indigo"
        art={<DiceArt />}
        label="Sessions"
        value={sessions.toLocaleString('en-IN')}
        bar={<Meter value={sessions > 0 ? 100 : 0} color={TONES.indigo.bar} />}
        caption={
          <>
            Avg <span className={`font-semibold ${TONES.indigo.text}`}>{inr(avg)}</span>
            <span className="hidden sm:inline"> staked</span> / session
          </>
        }
      />
      <SummaryCard
        icon={Coins}
        tone="sky"
        art={<CoinStackArt />}
        label="Total staked"
        value={inr(staked)}
        bar={
          <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-slate-800">
            <div className="h-full rounded-l-full bg-rose-400" style={{ width: `${Math.min(100, payout)}%` }} />
            <div className="h-full rounded-r-full bg-emerald-400" style={{ width: `${kept}%` }} />
          </div>
        }
        caption={
          <>
            <span className="font-semibold text-rose-300">{pct(Math.min(100, payout))}</span> paid ·{' '}
            <span className="font-semibold text-emerald-400">{pct(kept)}</span> kept
          </>
        }
      />
      <SummaryCard
        icon={HandCoins}
        tone="rose"
        art={<PayoutArt />}
        label="Total paid out"
        value={inr(paid)}
        bar={<Meter value={payout} color={TONES.rose.bar} />}
        caption={
          <>
            <span className={`font-semibold ${TONES.rose.text}`}>{pct(payout)}</span> returned
            <span className="hidden sm:inline"> of stakes</span>
          </>
        }
      />
      <SummaryCard
        icon={up ? TrendingUp : TrendingDown}
        tone={up ? 'emerald' : 'rose'}
        art={<RevenueArt up={up} />}
        label="Gross gaming revenue"
        value={inr(ggr)}
        bar={<Meter value={Math.abs(margin)} color={up ? TONES.emerald.bar : TONES.rose.bar} />}
        caption={
          <>
            <span className={`font-semibold ${up ? TONES.emerald.text : TONES.rose.text}`}>{pct(margin)}</span> margin
            <span className="hidden sm:inline"> · stakes minus payouts</span>
          </>
        }
      />
    </div>
    </div>
  );
}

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
  const detailCard = useMemo(
    () => roundCard(canEditResults ? setEditing : null, setReportRound),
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
      sticky: true, // pinned left while the table scrolls sideways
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
        <BetSummary
          sessions={total}
          staked={Number(summary.total_bet) || 0}
          paid={Number(summary.total_win) || 0}
          ggr={Number(summary.gross_gaming_revenue) || 0}
        />
      )}

      <DataTable
        stickyHeader
        // Shorter scroll area: the summary cards are pinned above the table,
        // so the table's own fixed headings must still fit below them.
        scrollHeight="max-h-[calc(100dvh-26rem)] min-h-[16rem] xl:max-h-[calc(100dvh-21rem)]"
        columns={columns}
        rows={data?.records ?? []}
        loading={loading}
        mobileCard={(r) => {
          const sports = r.game_type === 'sports' || r.is_sports;
          const when = r.last_played_at || r.created_at;
          return (
            <>
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => openProfile(r.user_id)}
                  className="min-w-0 text-left"
                >
                  <p className="truncate text-sm font-semibold text-indigo-300">{r.full_name || '—'}</p>
                  <p className="truncate text-[11px] text-slate-500">
                    {r.username || '—'}
                    {r.phone ? <span className="font-mono"> · {r.phone}</span> : null}
                  </p>
                </button>
                <div className="shrink-0">
                  <ResultBadge record={r} />
                </div>
              </div>

              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${
                      sports
                        ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                        : 'bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30'
                    }`}
                  >
                    {sports ? 'Sports' : 'Casino'}
                  </span>
                  <span className="truncate text-xs font-medium text-slate-200">{r.game_name || '—'}</span>
                </div>
                {when && (
                  <span className="shrink-0 text-[10px] text-slate-500">
                    {fmtDateOnly(new Date(when))} · {fmtTime(new Date(when))}
                  </span>
                )}
              </div>

              {/* Money moved in the session, left to right. */}
              <dl className="mt-2.5 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 text-center">
                {[
                  ['Before', r.first_balance != null ? inr(r.first_balance) : '—', 'text-slate-400'],
                  ['Bet', inr(r.total_bet), 'text-white'],
                  ['After', r.last_balance != null ? inr(r.last_balance) : '—', 'text-slate-400'],
                ].map(([label, value, tone]) => (
                  <div key={label} className="min-w-0 bg-slate-950 px-1.5 py-1.5">
                    <dt className="text-[9px] uppercase tracking-wider text-slate-500">{label}</dt>
                    <dd className={`truncate text-xs font-semibold tabular-nums ${tone}`}>{value}</dd>
                  </div>
                ))}
              </dl>

              <div className="mt-2.5 flex items-center justify-between gap-2">
                <p className="truncate text-[11px] text-slate-400">
                  <span className="font-semibold text-slate-200">{r.rounds}</span> rounds
                  {r.pending_rounds > 0 && <span className="text-amber-400"> · {r.pending_rounds} open</span>}
                  <span className="text-slate-600"> · </span>
                  Bal {r.wallet_balance == null ? '—' : inr(r.wallet_balance)}
                </p>
                <Button variant="secondary" size="sm" onClick={() => openDetail(r)}>
                  Rounds
                </Button>
              </div>
            </>
          );
        }}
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
        // Inline filters in the toolbar row with the joined Apply / ✕ control,
        // like /transactions (no drawer).
        inlineFilters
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
            <Select
              aria-label="Game type"
              value={filters.gameType}
              onChange={(e) => setFilters({ ...filters, gameType: e.target.value })}
              className="sm:w-40 sm:flex-none"
            >
              <option value="">All games</option>
              <option value="casino">Casino</option>
              <option value="sports">Sports</option>
            </Select>
            <Select
              aria-label="Result"
              value={filters.status}
              onChange={(e) => setFilters({ ...filters, status: e.target.value })}
              className="sm:w-40 sm:flex-none"
            >
              <option value="">All results</option>
              <option value="wait">Pending</option>
              <option value="profit">Won</option>
              <option value="loss">Lost</option>
            </Select>
            <Input
              aria-label="User ID"
              inputMode="numeric"
              value={filters.userId}
              onChange={(e) => setFilters({ ...filters, userId: e.target.value })}
              placeholder="User ID"
              className="sm:w-28 sm:flex-none"
            />
            <DateRangeInput
              label="Date"
              from={filters.from}
              to={filters.to}
              onFromChange={(e) => setFilters({ ...filters, from: e.target.value })}
              onToChange={(e) => setFilters({ ...filters, to: e.target.value })}
              fromMax={filters.to || undefined}
              toMin={filters.from || undefined}
            />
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
          <div className="mb-3 grid grid-cols-3 gap-x-3 gap-y-2 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2.5 text-sm sm:flex sm:flex-wrap sm:items-center sm:gap-x-6 sm:px-4 sm:py-3">
            <button
              type="button"
              onClick={() => openProfile(detail.session.user_id)}
              className="col-span-3 min-w-0 text-left transition hover:underline"
              title="View player profile"
            >
              <p className="text-[10px] uppercase tracking-wide text-slate-500 sm:text-xs">Player</p>
              <p className="truncate font-semibold text-indigo-300">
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
                'Balance',
                detail.session.wallet_balance == null ? '—' : inr(detail.session.wallet_balance),
              ],
            ].map(([k, v]) => (
              <div key={k} className="min-w-0">
                <p className="truncate text-[10px] uppercase tracking-wide text-slate-500 sm:text-xs">{k}</p>
                <p className="truncate text-[13px] font-medium tabular-nums text-slate-200 sm:text-sm">{v}</p>
              </div>
            ))}
          </div>
        )}
        <DataTable
          columns={detailColumns}
          rows={detail?.rounds ?? []}
          loading={detailLoading}
          mobileCard={detailCard}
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
