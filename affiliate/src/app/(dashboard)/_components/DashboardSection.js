'use client';

import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { num } from '../../../lib/format';

/**
 * Building blocks for the dashboard only.
 *
 * The rest of the portal uses the `glass` card from components/plus/ui, which
 * lifts and recolours its border on hover. None of the dashboard panels are
 * clickable as a whole, so here they sit on a plain surface that doesn't
 * pretend to be a button.
 */
export const surface =
  'rounded-2xl border border-slate-200/80 bg-white shadow-sm shadow-slate-200/50 dark:border-slate-800 dark:bg-slate-900 dark:shadow-none';

/** Hairline-divided grid: the gap shows the background through as 1px rules. */
export const dividedGrid = 'grid gap-px bg-slate-100 dark:bg-slate-800';

export function Section({
  title,
  description,
  icon: Icon,
  actions,
  children,
  className = '',
}) {
  return (
    <section className={`${surface} ${className}`}>
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pt-5">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-slate-900 dark:text-slate-100">
            {Icon && <Icon className="h-4 w-4 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden />}
            {title}
          </h2>
          {description && (
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-slate-500 dark:text-slate-400">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/** Two to four mutually exclusive views of the same panel. */
export function Segmented({ options, value, onChange, label }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
      {options.map(({ key, text }) => {
        const on = value === key;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(key)}
            className={`whitespace-nowrap rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
              on
                ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {text}
          </button>
        );
      })}
    </div>
  );
}

/** Period-over-period change. Up is good for every metric on this page. */
export function Delta({ pct }) {
  if (pct == null) return null;
  const value = Number(pct) || 0;
  if (value === 0) {
    return <span className="text-slate-500 dark:text-slate-400">No change</span>;
  }
  const up = value > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={`inline-flex items-center gap-0.5 font-semibold tabular-nums ${
        up ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
      }`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {up ? '+' : '−'}
      {Math.abs(value).toFixed(1)}%
      <span className="sr-only">{up ? ' increase' : ' decrease'}</span>
    </span>
  );
}

export function Skeleton({ className = '' }) {
  return <div className={`animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800 ${className}`} />;
}

// ── Dates ──────────────────────────────────────────────────────────────────
// Range bounds are calendar days ("2026-11-23"). `new Date('2026-11-23')` reads
// that as UTC midnight, which lands on the previous day west of Greenwich, so
// the parts are taken apart and built as a local date instead.

export function parseDay(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  return new Date(y || 1970, (m || 1) - 1, d || 1);
}

export function rangeDays(from, to) {
  return Math.max(1, Math.round((parseDay(to) - parseDay(from)) / 86_400_000) + 1);
}

function dayLabel(date, withYear) {
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
  });
}

/** "25 Oct – 23 Nov 2026", or a single day when both ends match. */
export function fmtRange(from, to) {
  const a = parseDay(from);
  const b = parseDay(to);
  if (from === to) return dayLabel(b, true);
  return `${dayLabel(a, a.getFullYear() !== b.getFullYear())} – ${dayLabel(b, true)}`;
}

/** "23 Nov" */
export function fmtDayShort(iso) {
  return dayLabel(parseDay(iso), false);
}

// ── Numbers ────────────────────────────────────────────────────────────────

// Two decimals so a midline like 1,250 reads 1.25K, not a rounded 1.3K.
const compactFormat = new Intl.NumberFormat('en-IN', {
  notation: 'compact',
  maximumFractionDigits: 2,
});

/** Axis-tick style: 950, 1.25K, 3.4L. */
export function compact(value, money = false) {
  const v = Number(value) || 0;
  const text = Math.abs(v) < 1000 ? num(v) : compactFormat.format(v);
  return money ? `₹${text}` : text;
}
