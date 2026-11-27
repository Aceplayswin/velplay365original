'use client';

import { useEffect, useMemo, useState } from 'react';
import { Download, Gamepad2, RefreshCw, Search, Users } from 'lucide-react';
import { useAffiliate } from '../../../context/AffiliateContext';
import { usePollingData } from '../../../hooks/usePollingData';
import { affiliateDownload } from '../../../services/affiliateApi';
import { DataState, CardSkeleton } from '../../../components/ui/DataState';
import { Pagination } from '../../../components/ui/Pagination';
import { Badge, Chip, Metric, Panel, PrimaryButton, SecondaryButton, inputClass } from '../../../components/plus/ui';
import { fmtDate, inr, num } from '../../../lib/format';
import { toast } from '../../../lib/toast';

const PAGE_SIZE = 25;
const PERIODS = [
  ['fresh', 'Since settlement'], ['today', 'Today'], ['yesterday', 'Yesterday'],
  ['7d', 'Last 7 days'], ['month', 'This month'], ['all', 'All time'],
];
const OUTCOMES = [['all', 'All'], ['player', 'Player wins'], ['house', 'Player losses'], ['pending', 'Pending']];
const OUTCOME = {
  house: { label: 'House won', tone: 'green' },
  player: { label: 'Player won', tone: 'red' },
  push: { label: 'Push', tone: 'slate' },
  pending: { label: 'Pending', tone: 'amber' },
};

/**
 * Round-by-round activity of referred players. Read-only; every number comes
 * from the settled game rounds the commission engine itself reads.
 */
export default function PlayerActivityPage() {
  const { features, refreshSeconds } = useAffiliate();
  const [period, setPeriod] = useState('all');
  const [outcome, setOutcome] = useState('all');
  const [player, setPlayer] = useState('');
  const [source, setSource] = useState('direct');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [page, setPage] = useState(0);
  const [live, setLive] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => { setApplied(search.trim()); setPage(0); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const filterQuery = useMemo(() => {
    const params = new URLSearchParams({ period, outcome, source });
    if (player) params.set('player', player);
    if (applied) params.set('q', applied);
    return params.toString();
  }, [period, outcome, source, player, applied]);

  const { data, loading, error, reload, updatedAt } = usePollingData(
    `/api/v1/affiliate/player-bets?${filterQuery}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
    live && page === 0 ? refreshSeconds : 0,
  );

  const change = (setter) => (value) => { setter(value); setPage(0); };
  const records = data?.records ?? [];
  const summary = data?.summary;

  const exportCsv = async () => {
    setBusy(true);
    try {
      await affiliateDownload(`/api/v1/affiliate/player-bets/export?${filterQuery}`,
        `player-activity-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      toast.error(err.message || 'Export failed');
    } finally {
      setBusy(false);
    }
  };

  if (features && features.player_bets === false && !data) {
    return (
      <Panel title="Player activity" icon={Gamepad2}>
        <p className="p-6 text-sm text-slate-500">Player activity is not available on your programme.</p>
      </Panel>
    );
  }

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-black tracking-tight text-slate-900 dark:text-slate-100 sm:text-2xl">
            Player Bets & Activity
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
            Round-by-round wagers, outcomes and house margin from the players you referred.
          </p>
        </div>
        <div className="flex gap-2">
          <SecondaryButton onClick={() => setLive((v) => !v)} title="Auto-refresh the first page">
            <span className={`h-2 w-2 rounded-full ${live ? 'animate-pulse bg-emerald-500' : 'bg-slate-300'}`} />
            {live ? 'Live' : 'Paused'}
          </SecondaryButton>
          <SecondaryButton onClick={reload}><RefreshCw className="h-3.5 w-3.5" /> Refresh</SecondaryButton>
          <PrimaryButton onClick={exportCsv} disabled={busy}>
            <Download className="h-3.5 w-3.5" /> {busy ? 'Exporting…' : 'Export CSV'}
          </PrimaryButton>
        </div>
      </div>

      {loading && !data ? <CardSkeleton count={4} /> : summary && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <Metric label="Turnover" value={inr(summary.turnover)} hint={`${num(summary.rounds)} settled rounds`} />
          <Metric label="Player winnings" value={inr(summary.player_wins)} hint="Paid out to players" tone="bad" />
          <Metric label="Gaming revenue" value={inr(summary.ggr)} hint="Turnover minus winnings" tone={summary.ggr >= 0 ? 'good' : 'bad'} />
          <Metric label="Players" value={num(summary.players)} hint="With settled rounds" icon={Users} />
          <Metric
            label="Est. revenue share"
            value={summary.estimated_revshare == null ? '—' : inr(summary.estimated_revshare)}
            hint={summary.estimated_revshare == null
              ? ({
                ngr: 'Paid on NGR (deposits − withdrawals − bonus − player winnings), not per round',
                net_deposit: 'Your deal is paid on net deposits',
              }[summary.basis] || 'Your deal is CPA only')
              : `${summary.rate}% of positive GGR, before settlement`}
            tone="brand"
          />
        </div>
      )}

      <Panel>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            <select value={player} onChange={(e) => change(setPlayer)(e.target.value)} className={`${inputClass} w-auto py-1.5 text-xs`}>
              <option value="">All referred players</option>
              {(data?.players ?? []).map((p) => (
                <option key={p.user_id} value={p.user_id}>{p.username || `P-${p.user_id}`}</option>
              ))}
            </select>
            <div className="flex flex-wrap gap-1">
              {PERIODS.map(([key, text]) => (
                <Chip key={key} active={period === key} onClick={() => change(setPeriod)(key)}>{text}</Chip>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap gap-1">
              {OUTCOMES.map(([key, text]) => (
                <Chip key={key} active={outcome === key} onClick={() => change(setOutcome)(key)}>{text}</Chip>
              ))}
            </div>
            {data?.sub_players_allowed && (
              <div className="flex gap-1">
                {[['direct', 'Direct'], ['sub', 'Sub-affiliates'], ['all', 'All sources']].map(([key, text]) => (
                  <Chip key={key} active={source === key} onClick={() => change(setSource)(key)}>{text}</Chip>
                ))}
              </div>
            )}
            <div className="relative ml-auto w-full sm:w-64">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search game, round, player…" className={`${inputClass} pl-8 py-1.5 text-xs`} />
            </div>
          </div>
          {player && (
            <div className="text-xs text-slate-500">
              Showing rounds for one player · <button type="button" className="font-semibold text-brand-600 hover:underline" onClick={() => change(setPlayer)('')}>Clear player filter</button>
            </div>
          )}
        </div>

        <DataState
          loading={loading && !data}
          error={error}
          onRetry={reload}
          empty={!records.length}
          emptyTitle="No rounds match these filters"
          emptyHint="Rounds appear here as your referred players play."
          emptyIcon={Gamepad2}
        >
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200/40 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:border-slate-800/60 dark:bg-slate-950/40 dark:text-slate-400">
                  <th className="p-4">Round</th>
                  <th className="p-4">Player</th>
                  <th className="p-4">Game & provider</th>
                  <th className="p-4 text-right">Bet</th>
                  <th className="p-4 text-right">Payout</th>
                  <th className="p-4 text-right">House margin</th>
                  <th className="p-4">Outcome</th>
                  <th className="p-4 text-right">Est. share</th>
                  <th className="p-4">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {records.map((r) => {
                  const o = OUTCOME[r.outcome] || OUTCOME.push;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                      <td className="p-4"><span className="block max-w-[170px] truncate font-mono text-[10px] text-slate-500" title={r.round_ref}>#{r.id} · {r.round_ref}</span></td>
                      <td className="p-4">
                        <button type="button" onClick={() => change(setPlayer)(String(r.user_id))} className="font-semibold text-slate-800 hover:text-brand-600 dark:text-slate-100">
                          {r.username}
                        </button>
                        <div className="text-[10px] text-slate-400">{r.source === 'sub' ? `via ${r.source_name}` : 'Direct'}</div>
                      </td>
                      <td className="p-4">
                        <div className="font-semibold text-slate-700 dark:text-slate-200">{r.game || '—'}</div>
                        <div className="text-[10px] text-slate-400">{r.provider || 'Standard'}</div>
                      </td>
                      <td className="p-4 text-right font-mono">{inr(r.bet)}</td>
                      <td className="p-4 text-right font-mono">{inr(r.win)}</td>
                      <td className={`p-4 text-right font-mono font-bold ${r.margin == null ? 'text-slate-400' : r.margin >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {r.margin == null ? '—' : `${r.margin >= 0 ? '+' : ''}${inr(r.margin)}`}
                      </td>
                      <td className="p-4"><Badge tone={o.tone}>{o.label}</Badge></td>
                      <td className="p-4 text-right font-mono text-violet-600 dark:text-violet-400">{r.est_share == null ? '—' : `+${inr(r.est_share)}`}</td>
                      <td className="p-4 whitespace-nowrap text-slate-500">{fmtDate(r.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination page={page} total={data?.total ?? 0} perPage={PAGE_SIZE} onPage={setPage} noun="round" />
        </DataState>
      </Panel>
      {updatedAt && live && page === 0 && (
        <p className="text-right text-[10px] text-slate-400">Auto-refreshing every {refreshSeconds}s</p>
      )}
    </div>
  );
}
