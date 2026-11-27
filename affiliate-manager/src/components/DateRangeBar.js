'use client';

// Preset buttons plus From / To. Every change applies straight away. Ranges
// include today, so "Last 7 days" is today and the 6 days before.

import { fmtDay } from '../lib/format';

const fieldClasses =
  'rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-700 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30';

// YYYY-MM-DD in local time, the format the API and date inputs take.
const toYmd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const localToday = () => toYmd(new Date());

export const todayRange = () => ({ from: localToday(), to: localToday() });

// A date with no time parses as UTC, which is the day before anywhere west of it.
const day = (ymd) => fmtDay(`${ymd}T00:00:00`);

/** "09 Nov 2026", or "01 Nov 2026 to 09 Nov 2026". */
export function rangeText({ from, to }) {
  if (!from && !to) return 'all time';
  return from === to ? day(from) : `${day(from)} to ${day(to)}`;
}

function shift(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return toYmd(new Date(y, m - 1, d + days));
}

// Empty ends mean "All time": the API then reports everything to date.
const PRESETS = [
  ['All time', () => ['', '']],
  ['Today', (t) => [t, t]],
  ['Yesterday', (t) => [shift(t, -1), shift(t, -1)]],
  ['Last 7 days', (t) => [shift(t, -6), t]],
  ['Last 30 days', (t) => [shift(t, -29), t]],
  ['Last 90 days', (t) => [shift(t, -89), t]],
  ['This month', (t) => [`${t.slice(0, 8)}01`, t]],
];

export default function DateRangeBar({ range, onChange }) {
  const today = localToday();
  const active = PRESETS.find(([, make]) => {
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
      <div className="flex flex-wrap gap-2">
        {PRESETS.map(([label, make]) => (
          <button
            key={label}
            type="button"
            aria-pressed={active === label}
            onClick={() => {
              const [from, to] = make(today);
              onChange({ from, to });
            }}
            className={`rounded-lg border px-3 py-2 font-medium transition-colors ${
              active === label
                ? 'border-brand-500 bg-brand-100 text-slate-900'
                : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="date"
          aria-label="From date"
          value={range.from}
          max={today}
          onChange={(e) => setFrom(e.target.value)}
          className={fieldClasses}
        />
        <span className="text-slate-500">to</span>
        <input
          type="date"
          aria-label="To date"
          value={range.to}
          max={today}
          onChange={(e) => setTo(e.target.value)}
          className={fieldClasses}
        />
      </div>
    </>
  );
}
