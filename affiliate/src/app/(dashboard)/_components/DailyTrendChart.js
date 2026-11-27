'use client';

import { useState } from 'react';
import { BarChart3 } from 'lucide-react';
import { useAffiliate } from '../../../context/AffiliateContext';
import { useAffiliateData } from '../../../hooks/useAffiliateData';
import { DataState } from '../../../components/ui/DataState';
import { inr, num } from '../../../lib/format';
import { Section, Segmented, Skeleton, compact, parseDay } from './DashboardSection';

/**
 * Daily series for the selected range, one metric at a time.
 *
 * The conversion funnel that used to sit beside this repeated the clicks,
 * signups and first deposits from the performance row; those tiles now carry
 * the conversion rates themselves. The "Live" badge is gone too — this is the
 * selected date range, not a live feed.
 */
const METRICS = [
  {
    key: 'commission', text: 'Commission', noun: 'commission', money: true,
    emptyHint: 'Bars appear once your referred players generate commission.',
  },
  {
    key: 'clicks', text: 'Clicks', noun: 'clicks',
    emptyHint: 'Share your referral link to start getting clicks.',
  },
  {
    key: 'signups', text: 'Signups', noun: 'signups',
    emptyHint: 'Signups appear when visitors register through your links.',
  },
  {
    key: 'ftds', text: 'First deposits', noun: 'first deposits',
    emptyHint: 'These appear when referred players make their first deposit.',
  },
];

const PLOT_HEIGHT = 'h-[200px]';
const MAX_AXIS_LABELS = 7;

// Ceiling steps, finest first. Counts skip 1.5 and 2.5 so the midline
// (half the ceiling) stays a whole number.
const MONEY_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
const COUNT_STEPS = [1, 2, 3, 4, 5, 6, 8, 10];

/** The smallest round ceiling above the peak, so bars use the plot height. */
function niceCeil(peak, integer) {
  if (!(peak > 0)) return integer ? 2 : 100;
  // Small counts: an even ceiling keeps the midline a whole number.
  if (integer && peak < 10) return Math.max(2, Math.ceil(peak / 2) * 2);
  const exp = 10 ** Math.floor(Math.log10(peak));
  const f = peak / exp;
  const step = (integer ? COUNT_STEPS : MONEY_STEPS).find((s) => f <= s) ?? 10;
  return step * exp;
}

function axisDate(iso, dense) {
  const d = parseDay(iso);
  return dense
    ? d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
    : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric' });
}

function fullDate(iso) {
  return parseDay(iso).toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
}

function BarPlot({ points, money, fmt, noun }) {
  const [active, setActive] = useState(null);
  const n = points.length;
  const peak = Math.max(0, ...points.map((p) => Number(p.value) || 0));
  const top = niceCeil(peak, !money);
  const ticks = [top, top / 2, 0];
  const every = Math.max(1, Math.ceil(n / MAX_AXIS_LABELS));
  const dense = n > 7;
  const point = active != null ? points[active] : null;
  const pointHeight = point ? ((Number(point.value) || 0) / top) * 100 : 0;

  const onKeyDown = (e) => {
    const moves = { ArrowRight: 1, ArrowLeft: -1 };
    if (e.key in moves) {
      e.preventDefault();
      setActive((i) => {
        const start = i ?? (moves[e.key] > 0 ? -1 : n);
        return Math.min(n - 1, Math.max(0, start + moves[e.key]));
      });
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(n - 1);
    } else if (e.key === 'Escape') {
      setActive(null);
    }
  };

  return (
    <div className="flex gap-3">
      {/* Y-axis ticks */}
      <div className={`relative w-11 shrink-0 ${PLOT_HEIGHT}`} aria-hidden>
        {ticks.map((t) => (
          <span
            key={t}
            className="absolute right-0 -translate-y-1/2 text-[11px] tabular-nums text-slate-400 dark:text-slate-500"
            style={{ top: `${(1 - t / top) * 100}%` }}
          >
            {compact(t, money)}
          </span>
        ))}
      </div>

      <div className="min-w-0 flex-1">
        <div
          tabIndex={0}
          role="group"
          aria-label={`Daily ${noun}. Use the left and right arrow keys to read each day.`}
          onKeyDown={onKeyDown}
          onMouseLeave={() => setActive(null)}
          onBlur={() => setActive(null)}
          className={`relative ${PLOT_HEIGHT} rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-4 dark:focus-visible:ring-offset-slate-900`}
        >
          {/* Gridlines; the baseline is one step stronger. */}
          {ticks.map((t) => (
            <div
              key={t}
              aria-hidden
              className={`absolute inset-x-0 border-t ${
                t === 0 ? 'border-slate-200 dark:border-slate-700' : 'border-slate-100 dark:border-slate-800'
              }`}
              style={{ top: `${(1 - t / top) * 100}%` }}
            />
          ))}

          {/* Columns: the full-height column is the hover target, not the bar. */}
          <div className="absolute inset-0 flex items-end gap-[2px]">
            {points.map((p, i) => {
              const h = ((Number(p.value) || 0) / top) * 100;
              const on = active === i;
              return (
                <div
                  key={p.date}
                  onMouseEnter={() => setActive(i)}
                  className={`flex h-full min-w-0 flex-1 items-end justify-center rounded-t ${
                    on ? 'bg-slate-100/80 dark:bg-slate-800/60' : ''
                  }`}
                >
                  {h > 0 && (
                    <div
                      className={`w-full max-w-[24px] rounded-t-[4px] transition-colors ${
                        on ? 'bg-brand-600' : 'bg-brand-500'
                      }`}
                      style={{ height: `${Math.max(h, 1)}%` }}
                    />
                  )}
                </div>
              );
            })}
          </div>

          {point && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-slate-900 px-2.5 py-1.5 text-center shadow-lg dark:bg-slate-700"
              style={{
                left: `clamp(56px, ${((active + 0.5) / n) * 100}%, calc(100% - 56px))`,
                top: `calc(${100 - Math.min(pointHeight, 100)}% - 8px)`,
              }}
            >
              <div className="text-[13px] font-semibold text-white">{fmt(point.value)}</div>
              <div className="text-[11px] text-slate-300">{fullDate(point.date)}</div>
            </div>
          )}

          <div aria-live="polite" className="sr-only">
            {point ? `${fullDate(point.date)}: ${fmt(point.value)}` : ''}
          </div>
        </div>

        {/* X-axis: a handful of evenly spaced dates, never one per bar. */}
        <div className="mt-2 flex h-4 gap-[2px]" aria-hidden>
          {points.map((p, i) => (
            <div key={p.date} className="relative min-w-0 flex-1">
              {i % every === 0 && (
                <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] text-slate-400 dark:text-slate-500">
                  {axisDate(p.date, dense)}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function DailyTrendChart() {
  const { range, rangeQuery } = useAffiliate();
  const [metricKey, setMetricKey] = useState('commission');
  const { data, loading, error, reload } = useAffiliateData(
    `/api/v1/affiliate/dashboard/chart?${rangeQuery}&metric=${metricKey}`,
    [range.from, range.to, metricKey],
  );

  // Format by the metric the data was fetched for, so the previous frame that
  // stays on screen while the next metric loads keeps its own units.
  const shown = METRICS.find((m) => m.key === (data?.metric || metricKey)) || METRICS[0];
  const points = data?.points ?? [];
  const total = points.reduce((sum, p) => sum + (Number(p.value) || 0), 0);
  const fmt = (v) => (shown.money ? inr(v) : num(v));
  const stale = loading && Boolean(data);

  return (
    <Section
      title="Daily trend"
      icon={BarChart3}
      actions={
        <Segmented
          label="Chart metric"
          options={METRICS}
          value={metricKey}
          onChange={setMetricKey}
        />
      }
      className="h-full"
    >
      <div className={`px-5 pb-5 pt-3 transition-opacity ${stale ? 'opacity-60' : ''}`} aria-busy={loading}>
        {data && (
          <p className="mb-5 flex flex-wrap items-baseline gap-x-2">
            <span className="font-display text-[22px] font-bold text-slate-900 dark:text-white">{fmt(total)}</span>
            <span className="text-[13px] text-slate-500 dark:text-slate-400">{shown.noun} in this period</span>
          </p>
        )}
        <DataState
          loading={loading && !data}
          error={error}
          onRetry={reload}
          empty={total === 0}
          emptyTitle={`No ${shown.noun} in this period`}
          emptyHint={shown.emptyHint}
          emptyIcon={BarChart3}
          skeleton={<Skeleton className="h-[230px] w-full" />}
        >
          <BarPlot points={points} money={Boolean(shown.money)} fmt={fmt} noun={shown.noun} />
        </DataState>
      </div>
    </Section>
  );
}
