'use client';

// The assigned affiliates, searchable and paged, with each row's figures for
// `range`. Pass `onRangeChange` to put the date bar in the search row; leave it
// out when the page has its own bar.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';
import { Card, DataState, Pagination, StatusBadge, TierBadge, td, tdNum, th, thNum } from '../../../../components/ui';
import DateRangeBar, { rangeText } from '../../../../components/DateRangeBar';
import { useApi } from '../../../../hooks/useApi';
import { fmtDay, inr, num, pct, plan } from '../../../../lib/format';

const PER_PAGE = 25;

const WIN_LOSS_HINT =
  'Stake minus winnings on settled bets. Positive (green) means players lost, which is what revenue share is paid on.';

function WinLoss({ value }) {
  const n = Number(value ?? 0);
  const tone = n > 0 ? 'text-emerald-600' : n < 0 ? 'text-rose-600' : '';
  return <span className={`font-medium ${tone}`}>{inr(n)}</span>;
}

export default function AffiliateList({ range, onRangeChange, title, subtitle }) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);

  // Search once typing pauses, not on every key.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // A new range starts again from the first page.
  useEffect(() => setPage(0), [range.from, range.to]);

  const path = useMemo(() => {
    const params = new URLSearchParams({ limit: PER_PAGE, offset: page * PER_PAGE });
    // No dates for "All time": the rows then carry lifetime figures.
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    if (query) params.set('q', query);
    return `/affiliates?${params}`;
  }, [query, range.from, range.to, page]);

  const { data, loading, error, reload } = useApi(path);
  const rows = data?.records ?? [];
  const filtered = Boolean(query);

  return (
    <Card title={title} subtitle={subtitle}>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
        <div className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, email, company or code"
            aria-label="Search affiliates"
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 placeholder-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
          />
        </div>
        {onRangeChange && <DateRangeBar range={range} onChange={onRangeChange} />}
      </div>
      <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500">
        Figures for {rangeText(range)}
      </p>

      <DataState
        loading={loading && !data}
        error={error}
        onRetry={reload}
        empty={rows.length === 0}
        emptyTitle={filtered ? 'No affiliates match that search' : 'No affiliates assigned yet'}
        emptyHint={
          filtered
            ? 'Try a different search.'
            : 'Share your link with new affiliates, or ask your administrator to assign some. They appear here once approved.'
        }
      >
        <div aria-busy={loading} className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <table className="w-full">
            <thead>
              <tr className="border-b border-slate-100">
                <th className={th}>Affiliate</th>
                <th className={th}>Status</th>
                <th className={th}>Tier</th>
                <th className={th}>Plan</th>
                <th className={thNum}>Clicks</th>
                <th className={thNum}>Signups</th>
                <th className={thNum}>First deposits</th>
                <th className={thNum}>Deposits</th>
                <th className={thNum}>Bonus</th>
                <th className={thNum}>Withdrawals</th>
                <th className={thNum} title="Total staked on settled bets">Stake</th>
                <th className={thNum} title={WIN_LOSS_HINT}>Win/Loss</th>
                <th className={thNum}>Commission</th>
                <th className={th}>Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr
                  key={r.id}
                  className="cursor-pointer hover:bg-slate-50"
                  onClick={(e) => {
                    // The name is a real link, which navigates by itself.
                    if (!e.target.closest('a')) router.push(`/affiliates/${r.id}`);
                  }}
                >
                  <td className={td}>
                    <Link href={`/affiliates/${r.id}`} className="font-medium text-slate-900 hover:underline">
                      {r.name}
                    </Link>
                    <p className="whitespace-nowrap text-xs text-slate-500">
                      <span className="font-mono">{r.code}</span>
                      {r.company ? ` · ${r.company}` : ''}
                    </p>
                  </td>
                  <td className={td}><StatusBadge status={r.status} /></td>
                  <td className={td}><TierBadge tier={r.tier_label} /></td>
                  <td className={`${td} whitespace-nowrap`}>{plan(r)}</td>
                  <td className={tdNum}>{num(r.clicks)}</td>
                  <td className={tdNum}>{num(r.signups)}</td>
                  <td className={tdNum}>
                    {num(r.ftds)}
                    <p className="text-xs text-slate-500">{pct(r.conversion_rate)} of clicks</p>
                  </td>
                  <td className={tdNum}>{inr(r.total_deposits)}</td>
                  <td className={tdNum}>{inr(r.total_bonus)}</td>
                  <td className={tdNum}>{inr(r.total_withdrawals)}</td>
                  <td className={tdNum}>{inr(r.total_stake)}</td>
                  <td className={tdNum}><WinLoss value={r.total_win_loss} /></td>
                  <td className={tdNum}>
                    {inr(r.total_earnings)}
                    {r.pending_earnings > 0 && (
                      <p className="text-xs text-slate-500">{inr(r.pending_earnings)} pending</p>
                    )}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>{fmtDay(r.joined_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination page={page} total={data?.total ?? 0} perPage={PER_PAGE} onPage={setPage} noun="affiliate" />
      </DataState>
    </Card>
  );
}
