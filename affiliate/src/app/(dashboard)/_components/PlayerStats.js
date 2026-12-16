'use client';

import NextLink from 'next/link';
import { ArrowDownToLine, ArrowUpFromLine, BadgeDollarSign, UserPlus, Users } from 'lucide-react';
import { useAffiliate } from '../../../context/AffiliateContext';
import { usePollingData } from '../../../hooks/usePollingData';
import { DataState } from '../../../components/ui/DataState';
import { inr, num } from '../../../lib/format';
import { Section, Skeleton, dividedGrid, fmtRange } from './DashboardSection';

function plural(n, word) {
  return `${num(n)} ${word}${Number(n) === 1 ? '' : 's'}`;
}

/**
 * Who the affiliate has, and what those players did today. Not tied to the
 * header's date range: two figures are all-time and three are about today, and
 * each label says which. Only players attributed to this affiliate count; a
 * sub-affiliate's players are theirs.
 */
export default function PlayerStats() {
  const { refreshSeconds } = useAffiliate();
  const { data, loading, error, reload } = usePollingData(
    '/api/v1/affiliate/dashboard/players',
    refreshSeconds,
  );
  const overall = data?.overall;
  const today = data?.today;

  const ftdShare = overall?.players
    ? Math.round((overall.ftds / overall.players) * 1000) / 10
    : null;

  const cells = [
    {
      key: 'players',
      label: 'Total players',
      icon: Users,
      value: overall && num(overall.players),
      note: 'Attributed to you',
    },
    {
      key: 'ftds',
      label: 'Total FTD',
      icon: BadgeDollarSign,
      value: overall && num(overall.ftds),
      note: ftdShare == null ? 'First-time depositors' : `${ftdShare}% of your players`,
    },
    {
      key: 'signups',
      label: "Today's signups",
      icon: UserPlus,
      value: today && num(today.signups),
      note: 'Registered today',
    },
    {
      key: 'deposits',
      label: "Today's deposits",
      icon: ArrowDownToLine,
      value: today && inr(today.deposits),
      note: today && plural(today.deposit_count, 'deposit'),
    },
    {
      key: 'withdrawals',
      label: "Today's withdrawals",
      icon: ArrowUpFromLine,
      value: today && inr(today.withdrawals),
      note: today && plural(today.withdrawal_count, 'withdrawal'),
    },
  ];

  return (
    <Section
      title="Your players"
      icon={Users}
      description={
        data?.date ? (
          <>
            Players attributed to you. Today is{' '}
            <span className="font-medium text-slate-700 dark:text-slate-200">{fmtRange(data.date, data.date)}</span>;
            deposits and withdrawals count once completed.
          </>
        ) : 'Players attributed to you.'
      }
      actions={
        <NextLink
          href="/referrals"
          className="rounded text-[13px] font-medium text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-400"
        >
          View players
        </NextLink>
      }
      className="overflow-hidden"
    >
      {error && !data ? (
        <div className="p-5">
          <DataState error={error} onRetry={reload} />
        </div>
      ) : (
        <div
          className={`${dividedGrid} mt-4 grid-cols-2 border-t border-slate-100 lg:grid-cols-5 dark:border-slate-800`}
          aria-busy={loading}
        >
          {cells.map((cell, i) => {
            const Icon = cell.icon;
            const last = i === cells.length - 1;
            return (
              <div
                key={cell.key}
                className={`flex flex-col gap-1 bg-white px-5 py-4 dark:bg-slate-900 ${last ? 'col-span-2 lg:col-span-1' : ''}`}
              >
                <span className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {cell.label}
                </span>
                {!data ? (
                  <>
                    <Skeleton className="my-1 h-7 w-20" />
                    <Skeleton className="h-4 w-24" />
                  </>
                ) : (
                  <>
                    <span className="font-display text-[26px] font-bold leading-tight tabular-nums text-slate-900 dark:text-white">
                      {cell.value}
                    </span>
                    <span className="text-[12px] text-slate-500 dark:text-slate-400">{cell.note}</span>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}
