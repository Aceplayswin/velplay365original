'use client';

// The date range the affiliate-manager pages report on. It sits in the table's
// search row: preset buttons plus From / To, applied as soon as they change.
// Both ends default to today, or to "All time" (no dates) when allowAllTime.

import { useState } from 'react';
import { Button, Input } from '@/components/admin/AdminShell';

const toYmd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// YYYY-MM-DD in the browser's time zone, which is what <input type="date"> uses.
export const localToday = () => toYmd(new Date());

function shift(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return toYmd(new Date(y, m - 1, d + days));
}

// Each range includes today, so "Last 7 days" is today and the 6 days before.
const PRESETS = [
  ['Today', (t) => [t, t]],
  ['Yesterday', (t) => [shift(t, -1), shift(t, -1)]],
  ['Last 7 days', (t) => [shift(t, -6), t]],
  ['Last 30 days', (t) => [shift(t, -29), t]],
  ['Last 90 days', (t) => [shift(t, -89), t]],
  ['This month', (t) => [`${t.slice(0, 8)}01`, t]],
];

function fmtDay(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

export function rangeLabel({ from, to }) {
  if (!from && !to) return 'all time';
  if (from === to) return from === localToday() ? 'today' : fmtDay(from);
  return `${fmtDay(from)} – ${fmtDay(to)}`;
}

const ALL_TIME = ['All time', () => ['', '']];

function DateRangeBar({ range, onChange, allowAllTime }) {
  const today = localToday();
  const presets = allowAllTime ? [ALL_TIME, ...PRESETS] : PRESETS;
  const active = presets.find(([, make]) => {
    const [from, to] = make(today);
    return from === range.from && to === range.to;
  })?.[0];

  // Keep the range in order: moving one end past the other moves both.
  // From "All time", picking one end fills the other with today or the same day.
  const setFrom = (from) =>
    from && onChange({ from, to: !range.to ? today : from > range.to ? from : range.to });
  const setTo = (to) =>
    to && onChange({ from: !range.from || to < range.from ? to : range.from, to });

  return (
    <>
      {presets.map(([label, make]) => (
        <Button
          key={label}
          size="sm"
          variant={active === label ? 'primary' : 'secondary'}
          onClick={() => {
            const [from, to] = make(today);
            onChange({ from, to });
          }}
        >
          {label}
        </Button>
      ))}
      <div className="flex items-center gap-1.5">
        <Input
          type="date"
          aria-label="From date"
          className="w-40"
          value={range.from}
          max={today}
          onChange={(e) => setFrom(e.target.value)}
        />
        <span className="text-xs text-slate-500">to</span>
        <Input
          type="date"
          aria-label="To date"
          className="w-40"
          value={range.to}
          max={today}
          onChange={(e) => setTo(e.target.value)}
        />
      </div>
    </>
  );
}

/**
 * `range` is what the page fetches. Spread `tableProps` onto the DataTable, or
 * render `bar` yourself to keep the table's own filter drawer.
 * With `allowAllTime` an "All time" preset is offered and is the default; its
 * `query` is empty, so the API reports everything to date.
 */
export function useDateRange({ allowAllTime = false } = {}) {
  const [range, setRange] = useState(() =>
    allowAllTime ? { from: '', to: '' } : { from: localToday(), to: localToday() });
  const bar = <DateRangeBar range={range} onChange={setRange} allowAllTime={allowAllTime} />;
  return {
    range,
    bar,
    label: rangeLabel(range),
    query: range.from ? `from=${range.from}&to=${range.to}` : '',
    tableProps: {
      inlineFilters: true,
      filters: bar,
    },
  };
}
