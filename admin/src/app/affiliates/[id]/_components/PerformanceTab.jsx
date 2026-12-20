'use client';

// One affiliate's results over a date range, with clicks and registrations per
// day. The same report the affiliate manager panel shows for this affiliate.

import { CalendarDays, Loader2 } from 'lucide-react';
import {
  DateRangeInput,
  ErrorState,
  fmtDateOnly,
  inr,
  useAdminData,
} from '@/components/admin/AdminShell';

const PRESETS = [7, 30, 90];

export const DEFAULT_RANGE = { days: 30, from: '', to: '' };

// The report's days are plain dates and fmtDateOnly renders in IST, so anchor the
// date there. Parsed in the device's zone it can land on the neighbouring day.
const day = (iso) => fmtDateOnly(`${iso}T00:00:00+05:30`);
const num = (n) => Number(n || 0).toLocaleString('en-IN');

export default function PerformanceTab({ affiliateId, range, onRangeChange }) {
  const params = new URLSearchParams(
    range.days ? { days: range.days } : { from: range.from, to: range.to },
  );
  const path = `/api/v1/admin/affiliates/${affiliateId}/performance?${params}`;
  const { data, loading, error, reload } = useAdminData(path, [path]);

  const from = range.from || data?.from || '';
  const to = range.to || data?.to || '';

  const pickDate = (key, value) => {
    if (!value) return; // Clearing a date picker leaves the range as it was.
    onRangeChange({ days: null, from: from || value, to: to || value, [key]: value });
  };

  // Inclusive length of the range, for the summary on the right of the toolbar.
  const spanDays = from && to
    ? Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1
    : null;

  return (
    <div className="space-y-5">
      {/* One panel: range controls and the period summary on top, the
          figures for that period underneath. */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <div className="flex flex-col gap-2 p-2 sm:flex-row sm:flex-wrap sm:items-center">
          {/* Filter-bar standard: Period dropdown (last N days) + From / To. */}
          <select
            aria-label="Period"
            value={range.days ? String(range.days) : 'custom'}
            onChange={(e) => onRangeChange({ days: Number(e.target.value), from: '', to: '' })}
            className="h-[42px] w-full min-w-0 cursor-pointer rounded-lg border border-slate-700 bg-slate-950 px-3 text-base font-medium text-white transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:w-40 sm:flex-none sm:text-sm"
          >
            {PRESETS.map((days) => (
              <option key={days} value={String(days)}>Last {days} days</option>
            ))}
            {!range.days && <option value="custom" disabled>Custom range</option>}
          </select>
          <DateRangeInput
            from={from}
            to={to}
            fromMax={to || undefined}
            toMin={from || undefined}
            onFromChange={(e) => pickDate('from', e.target.value)}
            onToChange={(e) => pickDate('to', e.target.value)}
          />
          {spanDays > 0 && (
            <div className="hidden items-center gap-3 pr-2 sm:ml-auto sm:flex">
              {loading && data && <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />}
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                <CalendarDays className="h-4 w-4" />
              </span>
              <div className="text-right leading-tight">
                <p className="text-sm font-semibold text-white">
                  {num(spanDays)} {spanDays === 1 ? 'day' : 'days'}
                </p>
                <p className="text-xs text-slate-500">{day(from)} – {day(to)}</p>
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-slate-800">
          {error ? (
            <div className="p-3"><ErrorState message={error} onRetry={reload} /></div>
          ) : !data ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            </div>
          ) : (
            /* A single row on every screen; scrolls sideways on phones. */
            <div aria-busy={loading} className={`scrollbar-hide overflow-x-auto transition-opacity ${loading ? 'opacity-60' : ''}`}>
              <dl className="grid min-w-[44rem] grid-cols-7 divide-x divide-slate-800">
                {[
                  { label: 'Clicks', value: num(data.totals.clicks) },
                  { label: 'Registrations', value: num(data.totals.signups) },
                  { label: 'First deposits', value: num(data.totals.ftds) },
                  { label: 'Deposits', value: inr(data.totals.deposits) },
                  { label: 'Bonus', value: inr(data.totals.bonus) },
                  { label: 'Withdrawals', value: inr(data.totals.withdrawals) },
                  { label: 'Commission', value: inr(data.totals.commission), tone: 'text-emerald-400' },
                ].map((c) => (
                  <div key={c.label} className="min-w-0 px-3 py-3 sm:px-4">
                    <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">{c.label}</dt>
                    <dd className={`mt-1 truncate text-base font-bold tabular-nums leading-tight sm:text-lg ${c.tone || 'text-white'}`}>{c.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </div>

      {data && !error && (
        <section aria-busy={loading} className={`space-y-3 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="font-semibold text-white">Per day</h3>
            {/* The rest of the console reads in IST, so say that these days do not. */}
            <p className="text-xs text-slate-500">
              {day(data.from)} to {day(data.to)} · UTC days, matching the affiliate portal
            </p>
          </div>

          {/* Chart and daily table as two equal-height cards: side by side on
              wide screens, stacked otherwise. */}
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
            <DailyChart daily={data.daily} totals={data.totals} />
            <DailyTable daily={data.daily} totals={data.totals} />
          </div>
        </section>
      )}
    </div>
  );
}

const CARD = 'rounded-xl border border-slate-800 bg-slate-900';

const SERIES = [
  { key: 'clicks', label: 'Clicks', bar: 'bg-indigo-500', dot: 'bg-indigo-400' },
  { key: 'signups', label: 'Registrations', bar: 'bg-emerald-500', dot: 'bg-emerald-400' },
];

/** Clicks and registrations per day as paired bars, oldest on the left. */
function DailyChart({ daily, totals }) {
  const days = [...(daily || [])].sort((a, b) => (a.date < b.date ? -1 : 1));
  const peak = Math.max(0, ...days.flatMap((d) => [Number(d.clicks) || 0, Number(d.signups) || 0]));
  // Round the top of the scale up to a tidy number so the gridlines read well.
  const top = peak <= 4 ? 4 : (() => {
    const mag = 10 ** Math.floor(Math.log10(peak));
    return Math.ceil(peak / mag) * mag;
  })();
  const ticks = [top, (top * 3) / 4, top / 2, top / 4, 0];
  const empty = peak === 0;
  const labelEvery = Math.max(1, Math.ceil(days.length / 7));

  return (
    <div className={`flex h-[22rem] min-w-0 flex-col ${CARD} p-4 sm:p-5 xl:h-[28rem]`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-white">Clicks &amp; registrations</p>
          <p className="text-xs text-slate-500">Daily trend for the selected period</p>
        </div>
        <div className="flex gap-4">
          {SERIES.map((s) => (
            <div key={s.key} className="text-right">
              <p className="flex items-center justify-end gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <span className={`h-2 w-2 rounded-full ${s.dot}`} />{s.label}
              </p>
              <p className="text-lg font-bold tabular-nums text-white">{num(totals?.[s.key])}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4 flex min-h-0 flex-1 gap-2">
        {/* Y axis */}
        <div className="flex flex-col justify-between pb-6 text-right text-[10px] tabular-nums text-slate-600">
          {ticks.map((t) => <span key={t} className="leading-none">{num(Math.round(t))}</span>)}
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative flex-1">
            {/* Gridlines */}
            <div className="pointer-events-none absolute inset-0 flex flex-col justify-between">
              {ticks.map((t, i) => (
                <div key={t} className={`border-t ${i === ticks.length - 1 ? 'border-slate-700' : 'border-dashed border-slate-800'}`} />
              ))}
            </div>

            {/* Bars */}
            <div className="absolute inset-0 flex items-end gap-px sm:gap-0.5">
              {days.map((d) => (
                <div key={d.date} className="group relative flex h-full min-w-0 flex-1 items-end justify-center gap-px">
                  {SERIES.map((s) => {
                    const v = Number(d[s.key]) || 0;
                    return (
                      <div
                        key={s.key}
                        className={`w-full max-w-[14px] rounded-t-sm ${s.bar} opacity-80 transition-opacity group-hover:opacity-100`}
                        style={{ height: v ? `max(${(v / top) * 100}%, 2px)` : 0 }}
                      />
                    );
                  })}
                  {/* Hover card */}
                  <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs shadow-xl group-hover:block">
                    <p className="font-semibold text-white">{day(d.date)}</p>
                    {SERIES.map((s) => (
                      <p key={s.key} className="flex items-center gap-1.5 text-slate-400">
                        <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
                        {s.label} <span className="ml-auto pl-3 font-semibold tabular-nums text-white">{num(d[s.key])}</span>
                      </p>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {empty && (
              <div className="absolute inset-0 grid place-items-center">
                <p className="rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-400">
                  No clicks or registrations in this period
                </p>
              </div>
            )}
          </div>

          {/* X axis */}
          <div className="flex h-6 items-end gap-px sm:gap-0.5">
            {days.map((d, i) => (
              <div key={d.date} className="min-w-0 flex-1 overflow-visible text-center text-[10px] text-slate-600">
                {(i % labelEvery === 0 || (i === days.length - 1 && i % labelEvery >= labelEvery / 2)) && (
                  <span className="whitespace-nowrap">{day(d.date).replace(/\s\d{4}$/, '')}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Every day of the period in one scrolling list, totals pinned at the bottom. */
function DailyTable({ daily, totals }) {
  const rows = daily || [];
  const th = 'px-4 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500';
  return (
    <div className={`flex h-[22rem] min-w-0 flex-col overflow-hidden ${CARD} xl:h-[28rem]`}>
      <div className="flex items-start justify-between gap-3 px-4 pb-3 pt-4 sm:px-5">
        <div>
          <p className="text-sm font-semibold text-white">Daily breakdown</p>
          <p className="text-xs text-slate-500">Newest first</p>
        </div>
        <span className="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-slate-300">
          {num(rows.length)} {rows.length === 1 ? 'day' : 'days'}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-slate-800">
        <table className="w-full table-fixed text-sm">
          <colgroup><col className="w-[40%]" /><col className="w-[30%]" /><col className="w-[30%]" /></colgroup>
          <thead className="sticky top-0 z-10 bg-slate-900 shadow-[inset_0_-1px_0_#1e293b]">
            <tr>
              <th className={`${th} text-left`}>Date</th>
              <th className={`${th} text-right`}>Clicks</th>
              <th className={`${th} text-right`}>Registrations</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {rows.length === 0 ? (
              <tr><td colSpan={3} className="px-4 py-10 text-center text-sm text-slate-500">No days in this period</td></tr>
            ) : rows.map((d) => (
              <tr key={d.date} className="transition-colors hover:bg-slate-800/40">
                <td className="whitespace-nowrap px-4 py-2.5 text-slate-200">{day(d.date)}</td>
                <td className={`px-4 py-2.5 text-right tabular-nums ${Number(d.clicks) ? 'text-white' : 'text-slate-600'}`}>{num(d.clicks)}</td>
                <td className={`px-4 py-2.5 text-right tabular-nums ${Number(d.signups) ? 'text-emerald-400' : 'text-slate-600'}`}>{num(d.signups)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-[40%_30%_30%] border-t border-slate-700 bg-slate-950/40 text-sm font-semibold">
        <span className="px-4 py-3 text-[10px] uppercase tracking-wider text-slate-400">Total</span>
        <span className="px-4 py-3 text-right tabular-nums text-white">{num(totals?.clicks)}</span>
        <span className="px-4 py-3 text-right tabular-nums text-emerald-400">{num(totals?.signups)}</span>
      </div>
    </div>
  );
}
