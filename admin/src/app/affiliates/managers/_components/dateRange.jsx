'use client';

// The date range the affiliate-manager pages report on. It sits in the table's
// search row: a Period dropdown plus From / To, applied as soon as they change.
// Both ends default to today, or to "All time" (no dates) when allowAllTime.

import { useState } from 'react';
import { DateRangeInput } from '@/components/admin/AdminShell';
import { PeriodSelect } from '@/components/admin/DetailUI';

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
  // Filter-bar standard: one Period dropdown (no row of preset buttons) +
  // From / To, both 42px tall.
  const options = presets.map(([label, make]) => {
    const [from, to] = make(today);
    return { label, from, to };
  });

  // Keep the range in order: moving one end past the other moves both.
  // From "All time", picking one end fills the other with today or the same day.
  const setFrom = (from) =>
    from && onChange({ from, to: !range.to ? today : from > range.to ? from : range.to });
  const setTo = (to) =>
    to && onChange({ from: !range.from || to < range.from ? to : range.from, to });

  return (
    <>
      <PeriodSelect options={options} from={range.from} to={range.to} onChange={onChange} />
      <DateRangeInput
        from={range.from}
        to={range.to}
        max={today}
        onFromChange={(e) => setFrom(e.target.value)}
        onToChange={(e) => setTo(e.target.value)}
      />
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
