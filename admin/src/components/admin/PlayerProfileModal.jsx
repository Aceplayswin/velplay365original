'use client';

/**
 * The player profile popup opened from the Users list.
 *
 * Account details stay on screen. Games, bonuses, cashier rows and sports
 * bets each sit on a tab under that block, so those tables are not stacked.
 * Every section still renders when empty — an operator reads the absence of
 * rows as information.
 */

import { useEffect, useState } from 'react';
import {
  Calendar,
  Circle,
  CircleDollarSign,
  FileText,
  Handshake,
  Hash,
  Info,
  KeyRound,
  List,
  LogOut,
  Pencil,
  Receipt,
  ShieldCheck,
  Snowflake,
  Target,
  UserRound,
  Users,
  TrendingDown,
  TrendingUp,
  Trophy,
  Wallet,
} from 'lucide-react';
import {
  Modal,
  StatusBadge,
  TxReference,
  Pagination,
  CashierAmount,
  CashierCategoryBadge,
  LedgerTypeCell,
  inr,
  fmtDate,
} from './AdminShell';
import { EditResultButton, RoundResultModal, useCanEditRoundResults } from './RoundResultModal';
import { PlayerAffiliatePanel, useAssignmentAccess } from './AffiliateAssignment';

const dash = (v) =>
  v === null || v === undefined || v === '' ? '—' : v;

const yesNo = (v) => (v ? 'Yes' : 'No');

/** Exchange bets carry a back/lay side. Aggregator sportsbook slips often don't. */
const sideLabel = (side) => (side === 'lay' ? 'Lay' : side === 'back' ? 'Back' : null);

/** "21-10-2026 01:51:06 pm", pinned to IST like the rest of the console. */
const reportDate = (s) => {
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  const period = get('dayPeriod').toLowerCase();
  return `${get('day')}-${get('month')}-${get('year')} ${get('hour')}:${get('minute')}:${get('second')}${
    period ? ` ${period}` : ''
  }`;
};

const reportMoney = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

/** Player-facing result. Open/pending stakes have no settlement yet, even when
 *  the stored profit is still zero. */
const betOutcome = (bet) => {
  const status = String(bet.status || '').toLowerCase();
  if (status === 'won' || status === 'lost' || status === 'void' || status === 'cancelled') {
    return status;
  }
  if (status === 'pending' || status === 'open' || bet.profit_loss == null) return 'pending';
  if (Number(bet.profit_loss) > 0) return 'won';
  if (Number(bet.profit_loss) < 0) return 'lost';
  return 'settled';
};

/** Sports rows: a stake still waiting on its match. */
const sportPending = (r) =>
  r.status === 'pending' ||
  r.round?.result === 'pending' ||
  r.round?.settle_status === 'pending';

/** Sports rows: the player's P/L on a settled bet, else null. */
const sportPl = (r) => {
  if (sportPending(r)) return null;
  let pl = r.profit_loss ?? r.round?.profit_loss;
  if (pl == null && r.win_amount != null && (r.bet_amount != null || r.stake != null)) {
    pl = r.win_amount - (r.bet_amount ?? r.stake);
  }
  if (pl == null) {
    if (r.status === 'won') {
      pl = r.stake ?? r.bet_amount ?? 0;
    } else if (r.status === 'lost') {
      pl = -(r.stake ?? r.bet_amount ?? 0);
    }
  }
  return pl ?? null;
};

/** Sports rows read one bet each, like the Transactions tab: Before − Bet =
 *  After, then After plus the payout (Before + P/L) once the result is in.
 *  Other bets settled in between are left out, so every row adds up. */
const sportBalances = (r) => {
  const before = r.balance_before ?? r.round?.balance_before;
  if (before == null) return { after: null, afterResult: null };
  const bet = r.bet_amount ?? r.stake ?? r.round?.bet_amount ?? 0;
  const pl = sportPl(r);
  const paise = (n) => Math.round(n * 100) / 100;
  return {
    after: paise(before - bet),
    afterResult: pl == null ? null : paise(before + pl),
  };
};

/** Cashier rows cover more than deposits/withdrawals — an admin adjustment or a
 *  refund shows up in the same tables, so each row names its own type. */
const TX_TYPE_LABELS = {
  deposit: 'Deposit',
  withdrawal: 'Withdrawal',
  adjustment: 'Adjustment',
  refund: 'Refund',
};

const txTypeLabel = (t) => TX_TYPE_LABELS[t] ?? dash(t);

/** One "Label ......... value" line in the User Details grid.
 *  `lines` lets a long value wrap instead of cutting off on one line. */
function DetailRow({ label, value, lines = 1 }) {
  return (
    <div
      className={`flex justify-between gap-3 border-b border-slate-800/70 py-2 last:border-0 ${
        lines > 1 ? 'items-start' : 'items-center'
      }`}
    >
      <span className="min-w-0 text-xs text-slate-500">{label}</span>
      <span
        className={
          lines > 1
            ? 'line-clamp-2 min-w-0 max-w-[68%] text-right text-sm font-medium leading-snug text-slate-200'
            : 'min-w-0 truncate text-right text-[13px] font-medium tabular-nums text-slate-200'
        }
      >
        {dash(value)}
      </span>
    </div>
  );
}

const PROFILE_TABS = [
  { id: 'games', label: 'Games', icon: Trophy, count: (d) => d.game_stats_real?.length ?? 0 },
  { id: 'bonuses', label: 'Bonuses', icon: CircleDollarSign, count: (d) => d.received_bonuses?.length ?? 0 },
  { id: 'deposits', label: 'Deposits', icon: TrendingUp, count: (d) => d.deposits?.length ?? 0 },
  { id: 'withdrawals', label: 'Withdrawals', icon: TrendingDown, count: (d) => d.withdrawals?.length ?? 0 },
  { id: 'transactions', label: 'Transactions', icon: List, count: (d) => d.transaction_history?.length ?? 0 },
  { id: 'sports', label: 'Sports', icon: Target, count: (d) => d.sports_bets?.length ?? 0 },
];

// Shown only to roles that can view player affiliate assignment, and never
// in the Demo section, which has no affiliates.
const AFFILIATE_TAB = { id: 'affiliate', label: 'Affiliate', icon: Handshake };

function ProfileTabs({ tab, onChange, detail, tabs = PROFILE_TABS }) {
  return (
    <div className="-mx-4 border-b border-slate-800 px-4 pb-3 sm:mx-0 sm:px-0">
      <div
        className="scrollbar-hide flex gap-2 overflow-x-auto sm:flex-wrap sm:overflow-visible"
        role="tablist"
        aria-label="Player sections"
      >
        {tabs.map((item) => {
          const active = tab === item.id;
          const count = item.count?.(detail);
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(item.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? 'border-indigo-400 bg-indigo-500/15 text-indigo-200'
                  : 'border-slate-700 bg-slate-950/50 text-slate-400 hover:border-slate-600 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
              {count != null && (
                <span
                  className={`grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                    count > 0 ? 'bg-emerald-500 text-white' : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Panel({ title, children }) {
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 sm:p-4">
      <h4 className="mb-3 font-display text-sm font-bold text-white">{title}</h4>
      {children}
    </section>
  );
}

/**
 * A read-only table panel. `columns` is [{ label, render }]; `rows` is the data.
 * Scrolls horizontally on its own so a wide table never widens the modal.
 * Rows are paged client-side (the payload already carries them all) so no
 * panel grows into one long list; `noun` names them in the pager's label.
 */
function PanelTable({ title, columns, rows, noun, pageSize = 10 }) {
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(pageSize);
  const total = rows?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(page, totalPages - 1);
  const visible = rows?.slice(safePage * perPage, safePage * perPage + perPage);

  return (
    <Panel title={title}>
      {/* Phones: one card per row. The first column is the card's heading;
          the rest become label/value pairs in two columns. */}
      <div className="space-y-2 md:hidden">
        {visible?.length ? (
          visible.map((r, i) => {
            const [head, ...rest] = columns;
            return (
              <div key={r.id ?? i} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {head.label}
                  </span>
                  <span className="min-w-0 truncate text-sm font-semibold text-white">{head.render(r)}</span>
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-slate-800 pt-2">
                  {rest.map((c) => (
                    <div key={c.label} className="min-w-0">
                      <dt className="truncate text-[10px] uppercase tracking-wide text-slate-500">{c.label}</dt>
                      <dd className="min-w-0 break-words text-xs font-medium tabular-nums text-slate-200">
                        {c.render(r)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })
        ) : (
          <p className="rounded-lg border border-dashed border-slate-800 px-3 py-6 text-center text-sm text-slate-500">
            No records found
          </p>
        )}
      </div>

      <div className="hidden overflow-x-auto rounded-lg border border-slate-800 md:block">
        <table className="w-full min-w-max text-left text-sm">
          <thead>
            <tr className="border-b border-slate-800 bg-slate-950/60">
              {columns.map((c) => (
                <th
                  key={c.label}
                  className="whitespace-nowrap px-3 py-2.5 text-xs font-semibold text-slate-300"
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible?.length ? (
              visible.map((r, i) => (
                <tr
                  key={r.id ?? i}
                  className="border-b border-slate-800/60 last:border-0 hover:bg-slate-800/30"
                >
                  {columns.map((c) => (
                    <td
                      key={c.label}
                      className="whitespace-nowrap px-3 py-2.5 text-slate-300"
                    >
                      {c.render(r)}
                    </td>
                  ))}
                </tr>
              ))
            ) : (
              <tr>
                <td
                  colSpan={columns.length}
                  className="px-3 py-4 text-sm text-slate-500"
                >
                  No records found
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-3">
        <Pagination
          page={safePage}
          totalPages={totalPages}
          onPage={setPage}
          total={total}
          perPage={perPage}
          onPerPage={(n) => {
            setPerPage(n);
            setPage(0);
          }}
          noun={noun}
        />
      </div>
    </Panel>
  );
}

/** One labelled line in the settlement report. The icon sits on the left, the
 *  label stays put, and the value wraps on the right. */
function ReportRow({ icon: Icon, label, children, iconClass = 'text-slate-500', valueClass = 'text-slate-200' }) {
  return (
    <div className="flex items-start gap-2.5 py-[7px]">
      <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${iconClass}`} />
      <span className="shrink-0 pt-px text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </span>
      <span className={`ml-auto min-w-0 max-w-[62%] text-right text-xs font-medium leading-snug ${valueClass}`}>
        {children ?? '—'}
      </span>
    </div>
  );
}

function ReportSection({ title, icon: Icon, boxed, children, footer }) {
  return (
    <section
      className={`flex h-full flex-col ${
        boxed ? 'rounded-xl border border-slate-800 bg-slate-950/60 p-4' : 'px-1 py-4 lg:px-2'
      }`}
    >
      <h4 className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-slate-100">
        <span className="grid h-5 w-5 place-items-center rounded-full bg-indigo-500/15 text-indigo-300 ring-1 ring-indigo-500/30">
          <Icon className="h-3 w-3" />
        </span>
        {title}
      </h4>
      <div className="divide-y divide-slate-800">{children}</div>
      {footer && <div className="mt-auto pt-5">{footer}</div>}
    </section>
  );
}

/** The match/market context behind one sports stake — opened from the ID
 *  column of Player Bet History (Sports). Laid out as the three-column
 *  transaction and settlement report. Everything shown here already rides
 *  along on the row the table has in hand, so it's a pure client-side view. */
export function SportsBetDetailModal({ bet, onClose }) {
  const outcome = bet ? betOutcome(bet) : 'pending';
  const pending = outcome === 'pending';
  const stake = Number(bet?.stake || 0);
  const profit = bet?.profit_loss == null ? null : Number(bet.profit_loss);
  // What came back to the wallet. Aggregator rounds store that as win_amount;
  const payout = pending
    ? null
    : bet?.round && bet.round.win_amount != null && bet.round.settle_status !== 'pending'
      ? Number(bet.round.win_amount)
      : profit == null
        ? null
        : stake + profit;
  const amountLost = payout == null ? null : Math.max(0, stake - payout);
  const product = bet?.round?.game_name || bet?.sport || 'Sports';
  const provider = bet?.round?.provider || 'Exchange';
  const side = bet ? sideLabel(bet.side) : null;
  const placed = bet ? reportDate(bet.placed_at ?? bet.created_at) : null;
  const settled = bet && !pending ? reportDate(bet.settled_at) : null;
  const matchDetails = bet
    ? [bet.league, bet.event_name].filter(Boolean).join(' — ') +
      (bet.sport ? `${bet.league || bet.event_name ? ' ' : ''}(${bet.sport})` : '')
    : '';
  const parsedRuns =
    bet?.runs ??
    bet?.line ??
    bet?.round?.runs ??
    bet?.round?.line ??
    (typeof bet?.selection_name === 'string' && /^runs:\s*(.+)$/i.test(bet.selection_name.trim())
      ? bet.selection_name.trim().replace(/^runs:\s*/i, '')
      : null);
  const hasRuns = parsedRuns != null && parsedRuns !== '';
  const runsVal = parsedRuns;
  const statusText =
    outcome === 'won'
      ? 'WON'
      : outcome === 'lost'
        ? 'LOSS'
        : outcome === 'pending'
          ? 'PENDING'
          : outcome.toUpperCase();
  const statusClass =
    outcome === 'won'
      ? 'font-bold tracking-wide text-emerald-400'
      : outcome === 'lost'
        ? 'font-bold tracking-wide text-rose-500'
        : outcome === 'pending'
          ? 'font-bold tracking-wide text-amber-400'
          : 'font-bold tracking-wide text-slate-300';
  const net =
    pending || profit == null
      ? null
      : profit > 0
        ? 'profit'
        : profit < 0
          ? 'loss'
          : 'flat';

  return (
    <Modal
      open={!!bet}
      onClose={onClose}
      size="xl"
      title={`Round Details (${product})`}
      titleClassName="max-w-[15rem] truncate font-display text-sm font-bold uppercase tracking-wide text-white sm:max-w-xs"
      kicker="Transaction & Settlement Report"
      leading={
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
          <Wallet className="h-4 w-4" />
        </span>
      }
    >
      {bet && (
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-3">
          <ReportSection title="Round Details" icon={Info} boxed>
            <ReportRow icon={Circle} label="Provider">
              {dash(provider)}
            </ReportRow>
            <ReportRow icon={Hash} label="Round ID" valueClass="break-all font-mono text-[11px] text-slate-300">
              {dash(bet.event_key || bet.round?.game_round || bet.round?.serial_number)}
            </ReportRow>
            <ReportRow icon={Circle} label="Game Type">
              {dash(bet.sport || bet.round?.category || 'Sports')}
            </ReportRow>
            <ReportRow icon={Circle} label="Match Details">
              {matchDetails || '—'}
            </ReportRow>
            <ReportRow icon={Circle} label="Status" valueClass={statusClass}>
              {statusText}
            </ReportRow>
            <ReportRow icon={Hash} label="Bets Transaction ID" valueClass="break-all font-mono text-[11px] text-slate-300">
              {dash(bet.id)}
            </ReportRow>
            <ReportRow icon={Circle} label="Bets Playmode">
              —
            </ReportRow>
            <ReportRow icon={Circle} label="Bets Channel">
              —
            </ReportRow>
          </ReportSection>

          <ReportSection title="Bet Details" icon={Info} boxed>
            {bet.bet_id && (
              <ReportRow icon={Hash} label="Bet ID" valueClass="break-all font-mono text-[11px] text-slate-300">
                {bet.bet_id}
              </ReportRow>
            )}
            {hasRuns ? (
              <>
                <ReportRow icon={Hash} label="Runs:" valueClass="text-indigo-300">
                  {runsVal}
                </ReportRow>
                {bet.selection_name &&
                  bet.selection_name !== product &&
                  !/^runs:\s*/i.test(bet.selection_name) && (
                    <ReportRow icon={List} label="Choice / Selection" valueClass="text-indigo-300">
                      {bet.selection_name}
                    </ReportRow>
                  )}
              </>
            ) : (
              <ReportRow icon={Hash} label="Choice / Selection" valueClass="text-indigo-300">
                {dash(bet.selection_name)}
              </ReportRow>
            )}
            <ReportRow icon={List} label="Bet Type">
              {dash(side)}
            </ReportRow>
            <ReportRow icon={CircleDollarSign} label="Stake">
              {reportMoney(stake)}
            </ReportRow>
            <ReportRow icon={Trophy} label="Payout">
              {payout == null ? '—' : reportMoney(payout)}
            </ReportRow>
            <ReportRow icon={Target} label="Odds" valueClass="text-indigo-300">
              {dash(bet.odds)}
            </ReportRow>
            <ReportRow icon={Calendar} label="Bet Placed At">
              {dash(placed)}
            </ReportRow>
            <ReportRow icon={Calendar} label="Settled At">
              {dash(settled)}
            </ReportRow>
            <ReportRow icon={FileText} label="Description">
              {dash(bet.market_name || product)}
            </ReportRow>
          </ReportSection>

          <ReportSection
            title="Results"
            icon={Trophy}
            boxed
            footer={
              net === 'loss' ? (
                <div className="rounded-lg bg-rose-500/15 px-4 py-3 text-center text-sm font-bold tracking-wide text-rose-400 ring-1 ring-rose-500/30">
                  NET LOSS: −{reportMoney(Math.abs(profit))}
                </div>
              ) : net === 'profit' ? (
                <div className="rounded-lg bg-emerald-500/15 px-4 py-3 text-center text-sm font-bold tracking-wide text-emerald-400 ring-1 ring-emerald-500/30">
                  NET PROFIT: +{reportMoney(profit)}
                </div>
              ) : net === 'flat' ? (
                <div className="rounded-lg bg-slate-800 px-4 py-3 text-center text-sm font-bold tracking-wide text-slate-300 ring-1 ring-slate-700">
                  NET: {reportMoney(0)}
                </div>
              ) : (
                <div className="rounded-lg bg-amber-500/15 px-4 py-3 text-center text-sm font-bold tracking-wide text-amber-400 ring-1 ring-amber-500/30">
                  PENDING
                </div>
              )
            }
          >
            <ReportRow icon={Hash} label="Outcome Number">
              —
            </ReportRow>
            <ReportRow icon={Circle} label="Outcome Type">
              {dash(bet.winner)}
            </ReportRow>
            <ReportRow icon={Circle} label="Outcome Color">
              —
            </ReportRow>
            <ReportRow icon={Hash} label="Total Wager" iconClass="text-indigo-400">
              {reportMoney(stake)}
            </ReportRow>
            <ReportRow icon={TrendingUp} label="Amount Received" iconClass="text-emerald-400">
              {payout == null ? '—' : reportMoney(payout)}
            </ReportRow>
            <ReportRow icon={TrendingDown} label="Amount Lost" iconClass="text-rose-400">
              {amountLost == null ? '—' : reportMoney(amountLost)}
            </ReportRow>
          </ReportSection>
        </div>
      )}
    </Modal>
  );
}

const plTone = (n) =>
  Number(n) > 0 ? 'text-emerald-400' : Number(n) < 0 ? 'text-rose-400' : 'text-white';

/** Identity, headline figures and account actions at the top of the profile. */
function ProfileHeader({ d }) {
  const display = d.full_name || d.username || '?';
  const total = (d.main_balance || 0) + (d.bonus_balance || 0);
  const stats = [
    ['Deposits', inr(d.deposit_amount), 'text-white'],
    ['Withdrawals', inr(d.withdraw_amount), 'text-white'],
    ['Net profit', inr(d.net_profit), plTone(d.net_profit)],
    ['Total plays', Number(d.total_plays ?? 0).toLocaleString('en-IN'), 'text-white'],
  ];
  return (
    <section className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-indigo-600 font-display text-lg font-bold uppercase text-white">
            {display.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="truncate font-display text-base font-bold text-white sm:text-lg">{display}</h4>
              <StatusBadge status={d.account_status} />
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
              <span className="font-medium text-slate-300">@{d.username}</span>
              <span className="text-slate-600">·</span>
              <span className="font-mono">#{d.id}</span>
              {d.phone && (
                <>
                  <span className="text-slate-600">·</span>
                  <span className="font-mono">{d.phone}</span>
                </>
              )}
              {d.country_code && (
                <span className="rounded bg-slate-800 px-1.5 py-px text-[10px] font-semibold text-slate-300">
                  {d.country_code}
                </span>
              )}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">Joined {fmtDate(d.created_at)}</p>
          </div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-2.5 sm:min-w-[11rem] sm:text-right">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Total balance</p>
          <p className="font-display text-xl font-bold tabular-nums text-white">{inr(total)}</p>
          <p className="text-[11px] text-slate-500">Real {inr(d.main_balance)}</p>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-px border-t border-slate-800 bg-slate-800 sm:grid-cols-4">
        {stats.map(([label, value, tone]) => (
          <div key={label} className="min-w-0 bg-slate-900 px-4 py-2.5">
            <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
            <dd className={`truncate text-sm font-bold tabular-nums ${tone}`}>{value}</dd>
          </div>
        ))}
      </dl>

    </section>
  );
}

/** Account actions, pinned in the modal footer so they stay in reach while the
 *  profile scrolls. Icon-over-label tiles on phones, a button row from sm up. */
function ProfileActions({ d, onEdit, onResetPassword, onDuplicateAccounts, onKickOut, onFreeze }) {
  const frozen = d.account_status === 'suspended';
  const actions = [
    { label: 'Edit user', short: 'Edit', icon: Pencil, onClick: onEdit, tone: 'border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-500' },
    { label: 'Reset password', short: 'Password', icon: KeyRound, onClick: onResetPassword, tone: 'border-slate-700 text-slate-200 hover:border-slate-600 hover:bg-slate-800' },
    { label: 'Duplicates', short: 'Duplicates', icon: Users, onClick: onDuplicateAccounts, tone: 'border-slate-700 text-slate-200 hover:border-slate-600 hover:bg-slate-800' },
    { label: 'Kick out', short: 'Kick out', icon: LogOut, onClick: onKickOut, tone: 'border-amber-500/40 text-amber-300 hover:bg-amber-500/10' },
    frozen
      ? { label: 'Unfreeze account', short: 'Unfreeze', icon: ShieldCheck, onClick: onFreeze, tone: 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10' }
      : { label: 'Freeze account', short: 'Freeze', icon: Snowflake, onClick: onFreeze, tone: 'border-rose-500/40 text-rose-300 hover:bg-rose-500/10' },
  ];
  return (
    <div className="grid w-full grid-cols-5 gap-1.5 sm:flex sm:w-auto sm:flex-wrap sm:justify-end sm:gap-2">
      {actions.map(({ label, short, icon: Icon, onClick, tone }) => (
        <button
          key={label}
          type="button"
          title={label}
          onClick={() => onClick?.(d)}
          className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-[10px] font-semibold leading-none transition sm:flex-row sm:gap-1.5 sm:px-3 sm:text-sm ${tone}`}
        >
          <Icon className="h-4 w-4 shrink-0" />
          <span className="max-w-full truncate sm:hidden">{short}</span>
          <span className="hidden sm:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}

// User Details, grouped into three columns of near-equal height:
// account identity · money · activity. Each row is [label, value].
function detailColumns(d) {
  return [
    {
      key: 'account',
      title: 'Account',
      icon: UserRound,
      rows: [
        ['Id', d.id],
        ['Username', d.username],
        ['Full Name', d.full_name],
        ['Phone No', d.phone],
        ['Country', d.country_code],
        ['Signup Date', fmtDate(d.created_at)],
        ['Signup IP', d.signup_ip],
        ['Status', <StatusBadge status={d.account_status} />],
      ],
    },
    {
      key: 'balances',
      title: 'Wallets',
      icon: Wallet,
      rows: [
        ['Balance', inr((d.main_balance || 0) + (d.bonus_balance || 0))],
        ['Real Balance', inr(d.main_balance)],
        ['Sports Bonus Balance', inr(d.sports_bonus_balance)],
        ['Casino Bonus Balance', inr(d.bonus_balance)],
        ['Exchange Bonus Amount', inr(d.exposure_balance)],
        ['Wagering Balance', inr(d.wagering_balance)],
        ['Deposit Amount', inr(d.deposit_amount)],
        ['Withdraw Amount', inr(d.withdraw_amount)],
      ],
    },
    {
      key: 'activity',
      title: 'Activity & referrals',
      icon: Users,
      rows: [
        ['Gross Profit', inr(d.gross_profit)],
        ['Net Profit', inr(d.net_profit)],
        ['Total Plays', d.total_plays],
        ['Games Played With Real Money', d.games_played_with_real_money],
        ['Visits', d.visits],
        ['Last Logged IP', d.last_logged_ip],
        ['Affiliate User', d.affiliate_id ? `Yes (#${d.affiliate_id})` : 'No'],
        // Referral trail: who brought this player in, their own code, and how
        // many players they have referred.
        ['Referral Code', d.referral_code || '—'],
        [
          'Referred By',
          d.referred_by
            ? `${d.referred_by_username || 'Unknown'} (#${d.referred_by})`
            : '—',
        ],
        ['Players Referred', d.referred_count ?? 0],
      ],
    },
  ];
}

export default function PlayerProfileModal({
  open,
  detail,
  loading,
  onClose,
  onEdit,
  onResetPassword,
  onDuplicateAccounts,
  onKickOut,
  onFreeze,
  // Called after something changed inside the profile (a round result set by
  // hand moves the wallet and the ledger), so the page can re-read it.
  onRefresh,
}) {
  const d = detail || {};
  const [selectedBet, setSelectedBet] = useState(null);
  const [editingRound, setEditingRound] = useState(null);
  const [tab, setTab] = useState('games');
  const canEditResults = useCanEditRoundResults();
  const affiliateAccess = useAssignmentAccess();
  const tabs = affiliateAccess.canView ? [...PROFILE_TABS, AFFILIATE_TAB] : PROFILE_TABS;
  const [assigning, setAssigning] = useState(false);

  // A different player opens on Games. Account details stay on screen either way.
  useEffect(() => {
    setTab('games');
  }, [d.id]);

  return (
    <Modal
      open={open}
      // Escape reaches every open modal; keep the profile up while it is a
      // dialog stacked on top of it being dismissed.
      onClose={() => !selectedBet && !editingRound && !assigning && onClose?.()}
      title="User Details"
      subtitle={d.username ? `@${d.username} · #${d.id}` : undefined}
      size="2xl"
      footer={
        !loading && d.username ? (
          <ProfileActions
            d={d}
            onEdit={onEdit}
            onResetPassword={onResetPassword}
            onDuplicateAccounts={onDuplicateAccounts}
            onKickOut={onKickOut}
            onFreeze={onFreeze}
          />
        ) : null
      }
    >
      {loading || !d.username ? (
        <div className="space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-800/60" />
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {/* ---------------- User Details — always on screen ---------------- */}
          <ProfileHeader d={d} />

          {/* Three themed groups of near-equal height. Defining them as data
              keeps the groups balanced when fields are added or removed. */}
          <div className="grid gap-3 md:grid-cols-3">
            {detailColumns(d).map(({ key, title, icon: Icon, rows }) => (
              <section key={key} className="rounded-xl border border-slate-800 bg-slate-900/60 px-4 pb-2 pt-3">
                <h4 className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <Icon className="h-3.5 w-3.5 text-indigo-400" />
                  {title}
                </h4>
                {rows.map(([label, value]) => (
                  <DetailRow key={label} label={label} value={value} />
                ))}
              </section>
            ))}
          </div>

          <ProfileTabs tab={tab} onChange={setTab} detail={d} tabs={tabs} />

          {/* ---------------- Affiliate assignment ---------------- */}
          {tab === 'affiliate' && affiliateAccess.canView && (
            <Panel title="Affiliate">
              <PlayerAffiliatePanel
                userId={d.id}
                canEdit={affiliateAccess.canEdit}
                // The Affiliate User row above and the list behind read the
                // player again, so they show the new affiliate.
                onChanged={() => onRefresh?.()}
                onEditingChange={setAssigning}
                compact
              />
            </Panel>
          )}

          {/* ---------------- Game statistics ---------------- */}
          {tab === 'games' && (
          <PanelTable
            title="Game Statistics Since Forever (Real Money)"
            rows={d.game_stats_real}
            noun="game"
            columns={[
              {
                label: 'Game Id',
                render: (r) => (
                  <span className="font-mono text-xs">{dash(r.game_id)}</span>
                ),
              },
              { label: 'Provider', render: (r) => dash(r.provider ?? r.game_name) },
              { label: 'Plays', render: (r) => r.plays },
              { label: 'Bet', render: (r) => inr(r.bet) },
              { label: 'Amount', render: (r) => inr(r.amount) },
              {
                label: 'Result',
                render: (r) => {
                  const value = Number(r.result ?? 0);
                  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
                  return (
                    <span
                      className={
                        value > 0
                          ? 'text-emerald-400'
                          : value < 0
                            ? 'text-rose-400'
                            : undefined
                      }
                    >
                      {sign}
                      {inr(Math.abs(value))}
                    </span>
                  );
                },
              },
            ]}
          />
          )}

          {/* ---------------- Bonuses ---------------- */}
          {tab === 'bonuses' && (
          <PanelTable
            title="Received Bonuses"
            rows={d.received_bonuses}
            noun="bonus"
            columns={[
              { label: 'ID', render: (r) => r.id },
              { label: 'Requested', render: (r) => fmtDate(r.requested_at) },
              { label: 'Expried', render: (r) => fmtDate(r.expires_at) },
              { label: 'Bonus Code', render: (r) => dash(r.bonus_code) },
              { label: 'Bonus', render: (r) => dash(r.bonus_name) },
              { label: 'Amount', render: (r) => inr(r.amount) },
              { label: 'Auto Reddem', render: (r) => yesNo(r.auto_redeem) },
              { label: 'State', render: (r) => <StatusBadge status={r.state} /> },
              { label: 'Comments', render: (r) => dash(r.comments) },
            ]}
          />
          )}

          {/* ---------------- Cashier ---------------- */}
          {tab === 'deposits' && (
          <PanelTable
            title="Deposits"
            rows={d.deposits}
            noun="deposit"
            columns={[
              { label: 'ID', render: (r) => r.id },
              // Regular deposit or one of the four manual adjustments, like
              // the Deposits page; a refund keeps its type.
              {
                label: 'Type',
                render: (r) =>
                  r.cashier_category ? <CashierCategoryBadge row={r} /> : txTypeLabel(r.type),
              },
              { label: 'Modified', render: (r) => fmtDate(r.updated_at) },
              { label: 'Created', render: (r) => fmtDate(r.created_at) },
              { label: 'Web', render: (r) => dash(d.country_code) },
              {
                label: 'Payment Method(ID)',
                // A manual adjustment has no payment method; its Type says what it is.
                render: (r) => dash(r.adjustment_category ? null : r.payment_method),
              },
              { label: 'Country', render: () => dash(d.country_code) },
              { label: 'Amount', render: (r) => <CashierAmount row={r} /> },
              { label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { label: 'Adjusted by', render: (r) => dash(r.adjusted_by) },
              // Adjustment note, or why a deposit was rejected — same text the
              // Deposits queue shows in its Reason column.
              {
                label: 'Reason',
                render: (r) => (
                  <span className="text-xs text-slate-300">{dash(r.description)}</span>
                ),
              },
            ]}
          />
          )}

          {tab === 'withdrawals' && (
          <PanelTable
            title="Withdraws"
            rows={d.withdrawals}
            noun="withdrawal"
            columns={[
              { label: 'ID', render: (r) => r.id },
              { label: 'Type', render: (r) => txTypeLabel(r.type) },
              { label: 'Created', render: (r) => fmtDate(r.created_at) },
              { label: 'Modified', render: (r) => fmtDate(r.updated_at) },
              { label: 'Web', render: () => dash(d.country_code) },
              {
                label: 'Method',
                render: (r) => dash(r.payment_method ?? r.provider_name),
              },
              { label: 'Amount', render: (r) => inr(r.amount) },
              { label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              {
                label: 'Reason',
                render: (r) => (
                  <span className="text-xs text-slate-300">{dash(r.description)}</span>
                ),
              },
            ]}
          />
          )}

          {tab === 'transactions' && (
          <PanelTable
            title="Player Transaction History"
            rows={d.transaction_history}
            noun="transaction"
            columns={[
              { label: 'ID', render: (r) => r.id },
              {
                label: 'Bet Id',
                // The sportsbook's bet id, else the reference_number — opens
                // the same transaction detail modal used on Bet History /
                // Transactions.
                render: (r) => <TxReference reference={r.round_id} betId={r.bet_id} />,
              },
              { label: 'Provider', render: (r) => dash(r.provider) },
              { label: 'Game Name', render: (r) => dash(r.game_name) },
              {
                label: 'Type',
                // A manual adjustment names its wallet: Real Money or Bonus Money.
                render: (r) => <LedgerTypeCell row={r} />,
              },
              {
                label: 'Balance Before',
                render: (r) =>
                  r.balance_before == null ? '—' : inr(r.balance_before),
              },
              {
                label: 'Bet Amount',
                render: (r) => inr(r.bet_amount != null ? r.bet_amount : r.amount),
              },
              {
                label: 'Balance After',
                // Wallet balance after this credit/debit — for a bet, after its
                // stake was taken. Not the movement size (Amount).
                render: (r) =>
                  r.wallet_balance == null ? '—' : inr(r.wallet_balance),
              },
              {
                label: 'Result',
                render: (r) => {
                  const note = String(r.description || '').trim().toLowerCase();
                  if (r.type !== 'bet_settlement' && note !== 'win' && note !== 'loss') {
                    return '—';
                  }
                  if (r.pending) {
                    return <span className="text-xs text-slate-400">Pending</span>;
                  }
                  let pl = r.profit_loss;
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
                  }
                  if (pl == null) return '—';
                  const isWin = pl >= 0;
                  return (
                    <div className="flex flex-col items-start leading-tight">
                      <span className={isWin ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'}>
                        {isWin ? '+' : '−'}{inr(Math.abs(pl))}
                      </span>
                      <span className="text-xs text-slate-500">
                        {isWin ? 'Win' : 'Loss'}
                      </span>
                    </div>
                  );
                },
              },
              {
                label: 'Balance After Result',
                // Balance After plus the bet's payout — one row per bet, the
                // payout's own ledger row is folded into it.
                render: (r) =>
                  r.balance_after_result == null ? '—' : inr(r.balance_after_result),
              },
              { label: 'Description', render: (r) => dash(r.description) },
              { label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { label: 'Created', render: (r) => fmtDate(r.created_at) },
              {
                label: 'Settled',
                render: (r) => (r.settled_at ? fmtDate(r.settled_at) : '—'),
              },
            ]}
          />
          )}

          {/* ---------------- Sportsbook ---------------- */}
          {tab === 'sports' && (
          <PanelTable
            title="Player Bet History (Sports)"
            rows={d.sports_bets}
            noun="bet"
            columns={[
              {
                label: 'ID',
                // Opens the selection, result and P/L behind this stake — see
                // SportsBetDetailModal above.
                render: (r) => (
                  <button
                    type="button"
                    onClick={() => setSelectedBet(r)}
                    title="View bet detail"
                    className="inline-flex max-w-[180px] items-center gap-1 truncate font-mono text-xs text-indigo-300 transition hover:text-indigo-200 hover:underline"
                  >
                    <Receipt className="h-3 w-3 shrink-0" />
                    <span className="truncate">{dash(r.id)}</span>
                  </button>
                ),
              },
              {
                // The sportsbook's own id for the bet.
                label: 'Bet ID',
                render: (r) => (
                  <span className="font-mono text-xs">{dash(r.bet_id)}</span>
                ),
              },
              {
                label: 'Match ID',
                render: (r) => (
                  <span className="font-mono text-xs">{dash(r.event_key)}</span>
                ),
              },
              { label: 'Sports Type', render: (r) => dash(r.sport) },
              { label: 'League Name', render: (r) => dash(r.league) },
              { label: 'Home Name', render: (r) => dash(r.home) },
              { label: 'Away Name', render: (r) => dash(r.away) },
              { label: 'Odds', render: (r) => dash(r.odds) },
              {
                label: 'Balance Before',
                render: (r) => {
                  const b = r.balance_before ?? r.round?.balance_before;
                  return b == null ? '—' : inr(b);
                },
              },
              {
                label: 'Bet Amount',
                render: (r) => inr(r.bet_amount ?? r.stake ?? r.round?.bet_amount ?? 0),
              },
              {
                label: 'Balance After',
                // After the stake was taken: Balance Before − Bet Amount.
                render: (r) => {
                  const { after } = sportBalances(r);
                  return after == null ? '—' : inr(after);
                },
              },
              {
                label: 'Result',
                render: (r) => {
                  if (sportPending(r)) {
                    return <span className="text-amber-400">Pending</span>;
                  }
                  const pl = sportPl(r);
                  if (pl == null) return '—';
                  const isWin = pl >= 0;
                  return (
                    <div className="flex flex-col items-start leading-tight">
                      <span
                        className={
                          isWin ? 'font-semibold text-emerald-400' : 'font-semibold text-rose-400'
                        }
                      >
                        {isWin ? '+' : '−'}{inr(Math.abs(pl))}
                      </span>
                      <span className="text-xs text-slate-500">
                        {isWin ? 'Win' : 'Loss'}
                      </span>
                    </div>
                  );
                },
              },
              {
                label: 'Balance After Result',
                // Balance After plus the bet's payout; blank while pending.
                render: (r) => {
                  const { afterResult } = sportBalances(r);
                  return afterResult == null ? '—' : inr(afterResult);
                },
              },
              {
                label: 'Status',
                // The bet's own outcome (pending until the match settles), not
                // the callback log's "settled", which only means the stake was
                // taken. Aggregator rounds can be settled by hand from here;
                // exchange bets settle with their market.
                render: (r) => (
                  <span className="inline-flex items-center gap-1.5">
                    <StatusBadge status={r.status} />
                    {canEditResults && r.round?.editable && (
                      <EditResultButton onClick={() => setEditingRound(r.round)} />
                    )}
                  </span>
                ),
              },
              {
                // Placement time when the aggregator sent one, otherwise when
                // the stake was recorded. fmtDate pins the instant to IST.
                label: 'Bet Placed At',
                render: (r) => {
                  const placed = fmtDate(r.placed_at);
                  return placed !== '—' ? placed : fmtDate(r.created_at);
                },
              },
              {
                // Blank while the bet is still open.
                label: 'Settled At',
                render: (r) => (r.status === 'pending' ? '—' : fmtDate(r.settled_at)),
              },
              {
                label: 'Remark',
                // What each aggregator callback did to the wallet, e.g.
                // "bet=100.0 win=0 bal=997.20" — stake first, then payout.
                render: (r) => (
                  <span className="font-mono text-xs">{dash(r.remark)}</span>
                ),
              },
            ]}
          />
          )}

          <SportsBetDetailModal bet={selectedBet} onClose={() => setSelectedBet(null)} />

          {editingRound && (
            <RoundResultModal
              key={editingRound.id}
              round={editingRound}
              player={d}
              onClose={() => setEditingRound(null)}
              onSaved={() => {
                setEditingRound(null);
                onRefresh?.();
              }}
            />
          )}
        </div>
      )}
    </Modal>
  );
}
