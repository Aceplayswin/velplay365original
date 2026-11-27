'use client';

import NextLink from 'next/link';
import {
  Activity,
  BadgeDollarSign,
  MousePointerClick,
  TrendingUp,
  UserPlus,
} from 'lucide-react';
import { useAffiliate } from '../../../context/AffiliateContext';
import { DataState } from '../../../components/ui/DataState';
import { inr, num } from '../../../lib/format';
import {
  Delta,
  Section,
  Skeleton,
  dividedGrid,
  fmtRange,
  rangeDays,
} from './DashboardSection';

/**
 * In funnel order, then the money it produced. "Pending payout" used to sit
 * here too, but it was the same ledger rows as "Available to withdraw" under a
 * name that suggested the opposite, so it now lives only in the earnings strip.
 *
 * Active players is the one figure the server does not scope to the selected
 * range (it is always the last 30 days), so it says so instead of showing a
 * period-over-period change that could never move.
 */
const METRICS = [
  { key: 'clicks', label: 'Clicks', icon: MousePointerClick },
  { key: 'signups', label: 'Signups', icon: UserPlus, rateOf: 'clicks', rateText: 'of clicks' },
  { key: 'ftds', label: 'First deposits', icon: BadgeDollarSign, rateOf: 'signups', rateText: 'of signups' },
  { key: 'commission', label: 'Commission earned', icon: TrendingUp, money: true },
  { key: 'active_players', label: 'Active players', icon: Activity, fixedNote: 'Played in the last 30 days' },
];

function rate(stats, metric) {
  if (!metric.rateOf) return null;
  const base = Number(stats?.[metric.rateOf] || 0);
  const part = Number(stats?.[metric.key] || 0);
  // First deposits in a range can come from signups before it, so a ratio over
  // 100% is possible and meaningless — leave it out rather than print it.
  if (!base || part > base) return null;
  const value = (part / base) * 100;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}% ${metric.rateText}`;
}

export default function PerformanceSummary({ data, loading, error, reload }) {
  const { range, presets } = useAffiliate();
  const days = rangeDays(range.from, range.to);
  const preset = presets.find((p) => p.key === range.preset)?.label;
  const stats = data?.stats;
  const trends = data?.trends ?? {};
  const stale = loading && Boolean(data);

  return (
    <Section
      title="Performance"
      description={
        <>
          {preset ? `${preset}, ` : ''}
          <span className="font-medium text-slate-700 dark:text-slate-200">{fmtRange(range.from, range.to)}</span>.
          {' '}Changes compare with the previous {days === 1 ? 'day' : `${days} days`}.
        </>
      }
      actions={
        <NextLink
          href="/reports"
          className="rounded text-[13px] font-medium text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:text-brand-400"
        >
          Open reports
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
          className={`${dividedGrid} mt-4 grid-cols-2 border-t border-slate-100 transition-opacity lg:grid-cols-5 dark:border-slate-800 ${
            stale ? 'opacity-60' : ''
          }`}
          aria-busy={loading}
        >
          {METRICS.map((metric, i) => {
            const Icon = metric.icon;
            const value = stats?.[metric.key] ?? 0;
            const rateLine = stats ? rate(stats, metric) : null;
            const last = i === METRICS.length - 1;
            return (
              <div
                key={metric.key}
                className={`flex flex-col gap-1 bg-white px-5 py-4 dark:bg-slate-900 ${last ? 'col-span-2 lg:col-span-1' : ''}`}
              >
                <span className="flex items-center gap-1.5 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                  <Icon className="h-3.5 w-3.5" aria-hidden />
                  {metric.label}
                </span>
                {!stats ? (
                  <>
                    <Skeleton className="my-1 h-7 w-20" />
                    <Skeleton className="h-4 w-24" />
                  </>
                ) : (
                  <>
                    <span className="font-display text-[26px] font-bold leading-tight text-slate-900 dark:text-white">
                      {metric.money ? inr(value) : num(value)}
                    </span>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
                      {metric.fixedNote
                        ? <span className="text-slate-500 dark:text-slate-400">{metric.fixedNote}</span>
                        : <Delta pct={trends[metric.key]?.delta_pct} />}
                      {rateLine && <span className="text-slate-500 dark:text-slate-400">{rateLine}</span>}
                    </div>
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
