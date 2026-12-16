'use client';

import { Fragment, useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronRight, Download, X } from 'lucide-react';
import { useAffiliate } from '../../../context/AffiliateContext';
import { useAffiliateData } from '../../../hooks/useAffiliateData';
import { affiliateDownload } from '../../../services/affiliateApi';
import { CardSkeleton, DataState } from '../../../components/ui/DataState';
import { Badge, Metric, Panel, SecondaryButton, inputClass } from '../../../components/plus/ui';
import { fmtDate, fmtDateShort, fmtTime, inr, num } from '../../../lib/format';
import { toast } from '../../../lib/toast';
import { fmtRange, parseDay } from '../_components/DashboardSection';

const STATUS_TONES = {
  completed: 'green',
  pending: 'amber',
  processing: 'amber',
  failed: 'red',
  rejected: 'red',
  cancelled: 'slate',
};

function plural(n, word) {
  return `${num(n)} ${word}${Number(n) === 1 ? '' : 's'}`;
}

/** "Tue, 8 Dec 2026" for a plain YYYY-MM-DD day. */
function longDay(iso) {
  return parseDay(iso).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
}

/** Completed amount and count, with any money still in progress underneath. */
function MoneyCell({ group, tone }) {
  return (
    <td className="p-4 text-right">
      <span className={`font-semibold tabular-nums ${group.completed.count ? tone : 'text-slate-400'}`}>
        {inr(group.completed.amount)}
      </span>
      <span className="block text-[10px] text-slate-400">
        {plural(group.completed.count, 'completed')}
        {group.in_progress.count > 0 && ` · ${inr(group.in_progress.amount)} in progress`}
      </span>
    </td>
  );
}

function when(t) {
  if (!t.completed_at) return '';
  // Completed on a later day than requested: say which day.
  const sameDay = fmtDateShort(t.completed_at) === fmtDateShort(t.requested_at);
  return `Completed ${sameDay ? fmtTime(t.completed_at) : fmtDate(t.completed_at)}`;
}

/** One player's transactions on one day, with their total when there are several. */
function PlayerTransactions({ player, filtered, onPick }) {
  const many = player.transactions.length > 1;
  const dep = player.deposits;
  const wd = player.withdrawals;
  const inProgress = dep.in_progress.amount + wd.in_progress.amount;
  const td = 'px-4 py-2.5';
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200/70 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 dark:border-slate-800">
        {filtered ? (
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{player.username}</span>
        ) : (
          <button
            type="button"
            onClick={() => onPick(String(player.id))}
            className="rounded text-sm font-bold text-slate-900 hover:text-brand-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-slate-100"
            title="Show only this player"
          >
            {player.username}
          </button>
        )}
        <span className="text-[11px] text-slate-400">{plural(player.transactions.length, 'transaction')}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-xs">
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {player.transactions.map((t, i) => (
              <tr key={`${t.requested_at}-${i}`}>
                <td className={`${td} w-28 tabular-nums text-slate-500`}>{fmtTime(t.requested_at)}</td>
                <td className={`${td} font-medium text-slate-700 dark:text-slate-200`}>
                  {t.type === 'deposit' ? 'Deposit' : 'Withdrawal'}
                </td>
                <td className={`${td} text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100`}>{inr(t.amount)}</td>
                <td className={td}><Badge tone={STATUS_TONES[t.status] || 'slate'}>{t.status_label}</Badge></td>
                <td className={`${td} text-slate-400`}>{when(t)}</td>
              </tr>
            ))}
            {many && (
              <tr className="bg-slate-50/80 dark:bg-slate-950/40">
                <td className={`${td} font-bold text-slate-700 dark:text-slate-200`} colSpan={2}>Total completed</td>
                <td className={`${td} text-right font-bold tabular-nums text-slate-900 dark:text-slate-100`} colSpan={3}>
                  Deposits {inr(dep.completed.amount)}
                  <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
                  Withdrawals {inr(wd.completed.amount)}
                  {inProgress > 0 && (
                    <span className="ml-2 font-medium text-amber-600 dark:text-amber-400">({inr(inProgress)} in progress)</span>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A day opened in the list: fetched when opened, player by player. */
function DayDetail({ date, player, onPick }) {
  const params = new URLSearchParams({ date });
  if (player) params.set('player', player);
  const { data, loading, error, reload } = useAffiliateData(
    `/api/v1/affiliate/transactions/day?${params.toString()}`,
    [date, player],
  );
  const players = data?.players ?? [];
  return (
    <DataState
      loading={loading}
      error={error}
      onRetry={reload}
      empty={!players.length}
      emptyTitle="No transactions on this day"
      skeleton={<div className="h-24 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />}
    >
      <div className="space-y-3">
        {players.map((p) => (
          <PlayerTransactions key={p.id ?? p.username} player={p} filtered={Boolean(player)} onPick={onPick} />
        ))}
        {data?.truncated && (
          <p className="text-[11px] text-slate-500">Only the first 5,000 transactions of this day are shown.</p>
        )}
      </div>
    </DataState>
  );
}

/** One row per day with transactions; open a day to see each player's. */
function DayList({ days, player, onPick }) {
  const [open, setOpen] = useState(() => new Set(days.length === 1 ? [days[0].date] : []));
  const toggle = (date) => setOpen((prev) => {
    const next = new Set(prev);
    if (next.has(date)) next.delete(date); else next.add(date);
    return next;
  });
  const th = 'p-4 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400';

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left text-xs">
        <thead className="border-b border-slate-200/40 bg-slate-50 dark:border-slate-800/60 dark:bg-slate-950/40">
          <tr>
            <th scope="col" className={th}>Day</th>
            <th scope="col" className={`${th} text-right`}>Players</th>
            <th scope="col" className={`${th} text-right`}>Deposits</th>
            <th scope="col" className={`${th} text-right`}>Withdrawals</th>
            <th scope="col" className={`${th} text-right`}>Unsuccessful</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {days.map((d) => {
            const isOpen = open.has(d.date);
            const failed = d.deposits.unsuccessful.count + d.withdrawals.unsuccessful.count;
            const Icon = isOpen ? ChevronDown : ChevronRight;
            return (
              <Fragment key={d.date}>
                <tr
                  onClick={() => toggle(d.date)}
                  className={`cursor-pointer transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/40 ${isOpen ? 'bg-slate-50/60 dark:bg-slate-800/30' : ''}`}
                >
                  <td className="p-4">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={(e) => { e.stopPropagation(); toggle(d.date); }}
                      className="flex items-center gap-2 rounded font-bold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-slate-100"
                    >
                      <Icon className="h-4 w-4 text-slate-400" aria-hidden />
                      {longDay(d.date)}
                    </button>
                    <span className="ml-6 block text-[10px] text-slate-400">{plural(d.transactions, 'transaction')}</span>
                  </td>
                  <td className="p-4 text-right font-semibold tabular-nums text-slate-700 dark:text-slate-300">{num(d.players)}</td>
                  <MoneyCell group={d.deposits} tone="text-emerald-600 dark:text-emerald-400" />
                  <MoneyCell group={d.withdrawals} tone="text-rose-600 dark:text-rose-400" />
                  <td className={`p-4 text-right tabular-nums ${failed ? 'font-semibold text-slate-700 dark:text-slate-300' : 'text-slate-400'}`}>{num(failed)}</td>
                </tr>
                {isOpen && (
                  <tr className="bg-slate-50/50 dark:bg-slate-950/30">
                    <td colSpan={5} className="px-4 pb-4 pt-1">
                      <DayDetail date={d.date} player={player} onPick={onPick} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Deposits and withdrawals of the affiliate's own players, day by day, for
 * the dates picked in the header. Each transaction sits on the day it was
 * requested. Totals count completed money only; what is still pending is shown
 * beside it, and failed requests are counted but never added up. Downloads
 * appear only when the admin allows them for this affiliate.
 */
export default function TransactionsPage() {
  const { range } = useAffiliate();
  const [player, setPlayer] = useState('');
  const [busy, setBusy] = useState('');

  const query = useMemo(() => {
    const params = new URLSearchParams({ from: range.from, to: range.to });
    if (player) params.set('player', player);
    return params.toString();
  }, [range.from, range.to, player]);

  const { data, loading, error, reload } = useAffiliateData(
    `/api/v1/affiliate/transactions?${query}`,
    [query],
  );

  // The hook keeps the last answer while the next loads; after an error it is
  // not this range's, so its figures are not shown.
  const totals = error ? null : data?.totals;
  const days = data?.days ?? [];
  const shown = data ? `${data.range.from}|${data.range.to}|${data.player?.id ?? ''}` : '';
  // The chosen player stays in the list even with nothing in this range.
  const options = useMemo(() => {
    const list = data?.players ?? [];
    const chosen = data?.player;
    return chosen && !list.some((p) => p.id === chosen.id) ? [chosen, ...list] : list;
  }, [data]);

  const download = async (view) => {
    setBusy(view);
    try {
      const params = new URLSearchParams(query);
      params.set('view', view);
      await affiliateDownload(
        `/api/v1/affiliate/transactions/export?${params.toString()}`,
        `transactions${view === 'daily' ? '-daily' : ''}-${range.from}-to-${range.to}.csv`,
      );
    } catch (err) {
      toast.error(err.message || 'Export failed');
    } finally {
      setBusy('');
    }
  };

  const failed = totals
    ? totals.deposits.unsuccessful.count + totals.withdrawals.unsuccessful.count
    : 0;
  const pendingHint = (group, word) => {
    const done = plural(group.completed.count, `completed ${word}`);
    return group.in_progress.count ? `${done} · ${inr(group.in_progress.amount)} in progress` : done;
  };

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-black tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
            Transactions
          </h1>
          <p className="mt-1 max-w-2xl text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
            Deposits and withdrawals of your players for{' '}
            <span className="font-semibold text-slate-700 dark:text-slate-200">{fmtRange(range.from, range.to)}</span>
            {' '}(change the dates at the top). Each one is listed on the day it was requested.
          </p>
        </div>
        {data?.can_export && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <SecondaryButton onClick={() => download('transactions')} disabled={Boolean(busy)}>
              <Download className="h-3.5 w-3.5" /> {busy === 'transactions' ? 'Exporting…' : 'Transactions CSV'}
            </SecondaryButton>
            <SecondaryButton onClick={() => download('daily')} disabled={Boolean(busy)}>
              <Download className="h-3.5 w-3.5" /> {busy === 'daily' ? 'Exporting…' : 'Daily totals CSV'}
            </SecondaryButton>
          </div>
        )}
      </div>

      {loading && !data ? (
        <CardSkeleton count={4} />
      ) : totals && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Metric label="Deposits" value={inr(totals.deposits.completed.amount)} tone="good"
            hint={pendingHint(totals.deposits, 'deposit')} />
          <Metric label="Withdrawals" value={inr(totals.withdrawals.completed.amount)} tone="bad"
            hint={pendingHint(totals.withdrawals, 'withdrawal')} />
          <Metric label="Players" value={num(totals.players)}
            hint={`${plural(totals.transactions, 'transaction')} in these dates`} />
          <Metric label="Unsuccessful" value={num(failed)}
            hint="Failed, rejected or cancelled; never in the totals" />
        </div>
      )}

      <Panel
        title="By day"
        icon={ArrowLeftRight}
        subtitle="Open a day to see each player's transactions."
        actions={(
          <div className="flex items-center gap-2">
            <label htmlFor="tx-player" className="text-xs font-medium text-slate-500 dark:text-slate-400">Player</label>
            <select
              id="tx-player"
              value={player}
              onChange={(e) => setPlayer(e.target.value)}
              className={`${inputClass} w-auto min-w-[180px] py-1.5 text-xs`}
            >
              <option value="">All players</option>
              {options.map((p) => (
                <option key={p.id} value={String(p.id)}>{p.username}</option>
              ))}
            </select>
            {player && (
              <button
                type="button"
                onClick={() => setPlayer('')}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-brand-600 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" /> Clear
              </button>
            )}
          </div>
        )}
      >
        <DataState
          loading={loading && !data}
          error={error}
          onRetry={reload}
          empty={!days.length}
          emptyTitle={player ? 'No transactions for this player in these dates' : 'No transactions in these dates'}
          emptyHint="Deposits and withdrawals your players request appear here."
          emptyIcon={ArrowLeftRight}
        >
          <DayList key={shown} days={days} player={player} onPick={setPlayer} />
        </DataState>
      </Panel>
    </div>
  );
}
