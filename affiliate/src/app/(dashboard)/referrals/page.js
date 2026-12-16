'use client';

import { useEffect, useMemo, useState } from 'react';
import { Users, UserCheck, TrendingUp, DollarSign, Download, History, RefreshCw, Zap } from 'lucide-react';
import { useAffiliate } from '../../../context/AffiliateContext';
import { useAffiliateData } from '../../../hooks/useAffiliateData';
import { affiliateDownload } from '../../../services/affiliateApi';
import { toast } from '../../../lib/toast';
import { fmtDate } from '../../../lib/format';
import { Chip, SecondaryButton } from '../../../components/plus/ui';
import { CardSkeleton, DataState } from '../../../components/ui/DataState';
import { Pagination } from '../../../components/ui/Pagination';
import { inr, num } from '../../../lib/format';
import StatusFilter from './_components/StatusFilter';
import ReferralTable from './_components/ReferralTable';
import ReferralDetailPanel from './_components/ReferralDetailPanel';

const PAGE_SIZE = 25;

// Lifecycle tabs, backed by the /referrals/overview `stage` filter.
const STAGES = [
  ['all', 'All players'], ['signup', 'Signups'], ['ftd', 'Depositors'],
  ['qualifying', 'Qualifying'], ['qualified', 'Qualified'], ['expired', 'Expired'],
  ['active', 'Active bettors'],
];

export default function ReferralsPage() {
  // The header date picker filters players by signup date.
  const { range } = useAffiliate();
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  // Search is debounced into `applied` so typing does not fire a request per
  // keystroke — the filtering is server-side now, not a client array scan.
  const [applied, setApplied] = useState('');
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState(null);
  const [stage, setStage] = useState('all');
  const [source, setSource] = useState('direct');
  const [cycle, setCycle] = useState('all');
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setApplied(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // A new date range is a new result set; stay on page 1.
  useEffect(() => {
    setPage(0);
  }, [range.from, range.to]);

  const query = useMemo(() => {
    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(page * PAGE_SIZE),
      status: statusFilter,
      stage,
      source,
      cycle,
      from: range.from,
      to: range.to,
    });
    if (applied) params.set('q', applied);
    return params.toString();
  }, [statusFilter, applied, page, stage, source, cycle, range.from, range.to]);

  // The enriched list: the original fields plus money, source, qualification
  // and lifecycle. /referrals itself is unchanged for API partners.
  const { data, loading, error, reload } = useAffiliateData(
    `/api/v1/affiliate/referrals/overview?${query}`,
    [query],
  );

  const players = data?.records ?? [];
  const summary = data?.summary;
  const total = data?.total ?? 0;

  // Counts and totals describe the whole account, not the visible page, so the
  // cards do not change meaning when you paginate or filter.
  const counts = summary?.status_counts ?? { all: 0, active: 0, dormant: 0, blocked: 0 };
  const stageCounts = summary?.stage_counts ?? {};
  const isCycle = cycle === 'current';

  const summaryCards = [
    {
      label: 'Total Players',
      value: num(summary?.players ?? 0),
      icon: Users,
      accent: 'text-brand-600 dark:text-brand-400',
    },
    {
      label: 'Active Players',
      value: num(counts.active),
      icon: UserCheck,
      accent: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'FTD Rate',
      value: `${summary?.ftd_rate ?? 0}%`,
      icon: TrendingUp,
      accent: 'text-sky-600 dark:text-sky-400',
    },
    {
      label: isCycle ? 'Cycle Commission (est.)' : 'Total Commission',
      value: inr(summary?.commission ?? 0),
      icon: DollarSign,
      accent: 'text-violet-600 dark:text-violet-400',
    },
  ];

  // The players' own money while they are yours: completed deposits and
  // withdrawals, settled stakes and winnings. Never bonuses or adjustments.
  const moneyCards = [
    ['Total deposits', summary?.deposits, 'text-emerald-600 dark:text-emerald-400'],
    ['Total withdrawals', summary?.withdrawals, 'text-rose-600 dark:text-rose-400'],
    ['Total stakes', summary?.stakes, 'text-slate-900 dark:text-slate-100'],
    ['Total winnings', summary?.wins, 'text-amber-600 dark:text-amber-400'],
  ];

  const resetPage = (setter) => (value) => {
    setter(value);
    setPage(0);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams({
        status: statusFilter, stage, source, cycle, from: range.from, to: range.to,
      });
      if (applied) params.set('q', applied);
      await affiliateDownload(`/api/v1/affiliate/referrals/export?${params.toString()}`,
        `referrals-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      toast.error(err.message || 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const handleStatusChange = (next) => {
    setStatusFilter(next);
    setPage(0);
  };

  return (
    <>
      <div className="space-y-6 animate-fade-up">

        {/* Header */}
        <div>
          <h1 className="text-xl sm:text-2xl font-black font-display tracking-tight text-slate-900 dark:text-slate-100">
            My Referrals
          </h1>

          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Your referred players: when they signed up, what they deposited, withdrew, staked
            and won while yours, and the commission they earned you.
          </p>
        </div>

        {/* Settlement watermark + cycle toggle */}
        {data?.cycle && (
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-slate-100 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs">
              <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-cyan-300">
                <Zap className="h-3.5 w-3.5" /> Settlement watermark
              </div>
              <p className="mt-1 text-slate-300">
                {data.cycle.last_settled_at
                  ? `Last settlement completed ${fmtDate(data.cycle.last_settled_at)} (posted through ${data.cycle.settled_through}). `
                  : 'No settlement has run yet. '}
                {`The current cycle counts activity from ${fmtDate(data.cycle.started_at)}.`}
              </p>
            </div>
            <div className="flex shrink-0 rounded-xl bg-white/5 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => resetPage(setCycle)('current')}
                className={`flex items-center gap-1 rounded-lg px-3 py-1.5 ${isCycle ? 'bg-cyan-400 text-black' : 'text-slate-300 hover:text-white'}`}
              >
                <Zap className="h-3.5 w-3.5" /> Current cycle
              </button>
              <button
                type="button"
                onClick={() => resetPage(setCycle)('all')}
                className={`flex items-center gap-1 rounded-lg px-3 py-1.5 ${!isCycle ? 'bg-white text-black' : 'text-slate-300 hover:text-white'}`}
              >
                <History className="h-3.5 w-3.5" /> All-time history
              </button>
            </div>
          </div>
        )}

        {/* Summary stat cards */}
        {loading && !data ? (
          <CardSkeleton count={4} />
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {summaryCards.map(({ label, value, icon: Icon, accent }) => (
              <div
                key={label}
                className="glass rounded-2xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-800/80 shadow-sm dark:shadow-none p-4 transition-colors duration-300 hover:scale-[1.01]"
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <Icon className={`w-4 h-4 ${accent}`} />
                  <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                    {label}
                  </span>
                </div>
                <span className="text-xl font-black font-display text-slate-900 dark:text-slate-100">
                  {value}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Player money for the selected window */}
        {summary && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {moneyCards.map(([text, value, tone]) => (
              <div key={text} className="glass rounded-2xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-800/80 p-4">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">{text}</span>
                <span className={`mt-1 block font-display text-lg font-black ${tone}`}>{inr(value ?? 0)}</span>
                <span className="text-[10px] text-slate-400">{isCycle ? 'Current cycle' : 'Since they became yours'}</span>
              </div>
            ))}
          </div>
        )}

        {/* Status filter */}
        <StatusFilter current={statusFilter} onChange={handleStatusChange} counts={counts} />

        {/* Lifecycle and source filters */}
        <div className="flex flex-wrap items-center gap-2">
          {STAGES.filter(([key]) => key !== 'expired' || data?.qualification_required).map(([key, text]) => (
            <Chip key={key} active={stage === key} onClick={() => resetPage(setStage)(key)} count={stageCounts[key]}>
              {text}
            </Chip>
          ))}
          {data?.features?.sub_affiliate_players && (
            <div className="ml-auto flex gap-1">
              {[['direct', 'Direct only'], ['sub', 'Sub-affiliates'], ['all', 'All sources']].map(([key, text]) => (
                <Chip key={key} active={source === key} onClick={() => resetPage(setSource)(key)}>{text}</Chip>
              ))}
            </div>
          )}
        </div>

        {/* Table */}
        <DataState
          loading={loading}
          error={error}
          onRetry={reload}
          empty={!players.length}
          emptyTitle={applied || statusFilter !== 'all' || stage !== 'all'
            ? 'No players match these filters'
            : 'No referred players yet'}
          emptyHint={applied || statusFilter !== 'all' || stage !== 'all'
            ? 'Try clearing the search or switching the status filter.'
            : 'Share a tracking link — players who sign up through it appear here.'}
          emptyIcon={Users}
        >
          <ReferralTable
            players={players}
            search={search}
            onSearchChange={setSearch}
            cycleMode={isCycle}
            onSelect={(player) => {
              // The detail panel reads /referrals/<id>, which covers direct players.
              if (player.source?.type !== 'sub') setSelectedId(player.id);
            }}
            toolbar={(
              <div className="flex gap-2">
                <SecondaryButton onClick={reload}><RefreshCw className="h-3.5 w-3.5" /> Refresh</SecondaryButton>
                <SecondaryButton onClick={handleExport} disabled={exporting}>
                  <Download className="h-3.5 w-3.5" /> {exporting ? 'Exporting…' : 'Export CSV'}
                </SecondaryButton>
              </div>
            )}
          />

          <Pagination
            page={page}
            total={total}
            perPage={PAGE_SIZE}
            onPage={setPage}
            noun="player"
          />
        </DataState>
      </div>

      {/* Detail panel */}
      {selectedId && (
        <ReferralDetailPanel referralId={selectedId} onClose={() => setSelectedId(null)} />
      )}
    </>
  );
}
