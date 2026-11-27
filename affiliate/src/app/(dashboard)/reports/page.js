'use client';

import { useMemo, useState } from 'react';
import { Download, BarChart3, CalendarDays, Globe2, Link2, Users } from 'lucide-react';
import { useAffiliateData } from '../../../hooks/useAffiliateData';
import { affiliateDownload } from '../../../services/affiliateApi';
import { inr, num, fmtDateShort } from '../../../lib/format';
import { toast } from '../../../lib/toast';


// quick helper for the preset buttons
function preset(days) {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - days);
  return [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)];
}

// Range bounds are plain `YYYY-MM-DD` days with no time of day to show, so
// this stays date-only — it is a boundary label, not an event timestamp.
function isoDay(offset = 0) {
  const d = new Date();
  d.setDate(d.getDate() - offset);
  return d.toISOString().slice(0, 10);
}

function formatDate(value) {
  if (!value) return 'All time';
  return fmtDateShort(value);
}

// check if a date sits inside the selected range
function inDateRange(value, from, to) {
  if (!value) return true;
  const date = new Date(value);
  if (from && date < new Date(from)) return false;
  if (to && date > new Date(to)) return false;
  return true;
}

export default function ReportsPage() {
  const [range, setRange] = useState({ from: '', to: '' });
  const [breakdown, setBreakdown] = useState('link');
  const [busy, setBusy] = useState(false);

  // The API's breakdown keys. The UI kept its own camelCase name for one of
  // them, so map at the boundary rather than renaming every call site.
  const apiBreakdown = breakdown === 'subAffiliate' ? 'sub_affiliate' : breakdown;

  const query = useMemo(() => {
    const params = new URLSearchParams({ breakdown: apiBreakdown });
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    // "All time" means all time. Without a start date the API falls back to
    // the last 30 days. The daily timeline is capped server-side at 92 days.
    if (!range.from && !range.to && apiBreakdown !== 'day') params.set('from', '2000-01-01');
    return params.toString();
  }, [apiBreakdown, range.from, range.to]);

  // /reports/insights returns the same rows as /reports plus GGR, the CPA and
  // revenue-share split, conversion, and a day-by-day breakdown.
  const { data, loading, error, reload } = useAffiliateData(
    `/api/v1/affiliate/reports/insights?${query}`,
    [query],
  );

  const records = data?.records ?? [];

  const summary = useMemo(() => {
    const totals = data?.summary ?? { clicks: 0, signups: 0, ftds: 0, commission: 0 };
    const titles = {
      link: 'Link performance',
      subAffiliate: 'Sub-affiliate network',
      country: 'Country performance',
      day: 'Daily timeline',
    };
    return {
      primary: titles[breakdown],
      totalA: totals.clicks,
      // A real aggregate from the server. The previous client-side version read
      // a `signups` field that did not exist on referral rows, so this column
      // and its card were always zero.
      totalB: totals.signups,
      totalC: totals.ftds,
      totalD: totals.commission,
      ggr: totals.ggr ?? 0,
      cpa: totals.cpa ?? 0,
      revshare: totals.revshare ?? 0,
      conversion: totals.conversion_pct ?? 0,
    };
  }, [data, breakdown]);

  const rows = useMemo(
    () =>
      records.map((item) => ({
        label: item.label,
        sub: item.sub_label,
        primary: item.clicks,
        secondary: item.signups,
        tertiary: item.ftds,
        extra: inr(item.commission),
        ggr: item.ggr ?? 0,
        cpa: item.cpa ?? 0,
        revshare: item.revshare ?? 0,
        conversion: item.conversion_pct ?? 0,
      })),
    [records],
  );

  /**
   * Export the same breakdown the table is showing.
   *
   * Generated server-side so the file matches the figures exactly, and fetched
   * as a blob because the endpoint needs the Authorization header.
   */
  const handleExport = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await affiliateDownload(
        `/api/v1/affiliate/reports/insights/export?${query}`,
        `affiliate-report-${apiBreakdown}-${stamp}.csv`,
      );
    } catch (err) {
      toast.error(err.message || 'Could not export this report.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-up">

      {/* page header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-black font-display tracking-tight text-slate-900 dark:text-slate-100">
            Reports
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Export performance breakdowns by link, sub-affiliate, country, or day.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExport}
          disabled={busy}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm shadow-sm transition-all ${
            busy
              ? 'bg-slate-200 text-slate-500 cursor-not-allowed'
              : 'bg-gradient-to-r from-brand-400 to-brand-600 text-black hover:shadow-md hover:brightness-105'
          }`}
        >
          <Download className="w-4 h-4" />
          {busy ? 'Exporting…' : 'Download CSV'}
        </button>
      </div>


      {/* filters */}
      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">

        {/* date range card */}
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-[0.24em] text-slate-500 dark:text-slate-400">
            Date range
          </h2>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">
              From
              <input
                type="date"
                value={range.from}
                onChange={(event) => setRange({ ...range, from: event.target.value })}
                className="mt-2 w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
            </label>

            <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400">
              To
              <input
                type="date"
                value={range.to}
                onChange={(event) => setRange({ ...range, to: event.target.value })}
                className="mt-2 w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
            </label>
          </div>

          {/* quick presets */}
          <div className="mt-4 flex flex-wrap gap-2">
            {[
              ['Today', 'today'],
              ['Yesterday', 'yesterday'],
              ['This month', 'month'],
            ].map(([label, key]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (key === 'today') setRange({ from: isoDay(0), to: isoDay(0) });
                  else if (key === 'yesterday') setRange({ from: isoDay(1), to: isoDay(1) });
                  else setRange({ from: `${isoDay(0).slice(0, 8)}01`, to: isoDay(0) });
                }}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950/70 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-900 transition-all"
              >
                {label}
              </button>
            ))}
            {[
              ['Last 7 days', 7],
              ['Last 30 days', 30],
              ['Last 90 days', 90],
            ].map(([label, days]) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  const [from, to] = preset(days);
                  setRange({ from, to });
                }}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950/70 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-900 transition-all"
              >
                {label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setRange({ from: '', to: '' })}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent px-3 py-2 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-950/70 transition-all"
            >
              All time
            </button>
          </div>

          <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
            {range.from || range.to
              ? `${formatDate(range.from)} → ${formatDate(range.to)}`
              : breakdown === 'day'
                ? 'The daily timeline covers the last 30 days. Pick dates for up to 92 days.'
                : 'Showing all available history for the selected breakdown.'}
          </p>
        </div>


        {/* breakdown picker */}
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 p-5 shadow-sm">
          <h2 className="text-sm font-semibold uppercase tracking-[0.24em] text-slate-500 dark:text-slate-400">
            Breakdown
          </h2>

          <div className="mt-4 grid gap-2">
            {[
              { id: 'link', label: 'By link', icon: Link2 },
              { id: 'subAffiliate', label: 'By sub-affiliate', icon: Users },
              { id: 'country', label: 'By country', icon: Globe2 },
              { id: 'day', label: 'By day', icon: CalendarDays },
            ].map((option) => {
              const active = breakdown === option.id;

              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => setBreakdown(option.id)}
                  className={`flex items-center gap-3 rounded-2xl border px-4 py-3 text-left text-sm font-semibold transition-all ${
                    active
                      ? 'border-brand-500 bg-brand-500/10 text-brand-700 dark:text-brand-300'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <option.icon className="w-4 h-4" />
                  <div>
                    <div>{option.label}</div>
                    <p className="text-xs font-normal text-slate-500 dark:text-slate-400">
                      {option.id === 'link' && 'Track campaign performance by each link.'}
                      {option.id === 'subAffiliate' && 'Compare sub-affiliates across your network.'}
                      {option.id === 'country' && 'See geography-based conversions and earnings.'}
                      {option.id === 'day' && 'A day-by-day timeline of traffic, revenue and commission.'}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>


      {/* summary cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500 dark:text-slate-400">
            {summary.primary}
          </p>
          <p className="mt-3 text-3xl font-black font-display text-slate-900 dark:text-slate-100">
            {breakdown === 'country'
              ? `${summary.totalA} regions`
              : num(summary.totalA)}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {breakdown === 'country'
              ? 'Active regions in the selected time window.'
              : 'Total performance volume.'}
          </p>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500 dark:text-slate-400">
            Signups
          </p>
          <p className="mt-3 text-3xl font-black font-display text-slate-900 dark:text-slate-100">
            {num(summary.totalB)}
          </p>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500 dark:text-slate-400">
            FTDs
          </p>
          <p className="mt-3 text-3xl font-black font-display text-slate-900 dark:text-slate-100">
            {num(summary.totalC)}
          </p>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500 dark:text-slate-400">
            Commission
          </p>
          <p className="mt-3 text-3xl font-black font-display text-slate-900 dark:text-slate-100">
            {inr(summary.totalD)}
          </p>
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            CPA {inr(summary.cpa)} · Rev share {inr(summary.revshare)}
          </p>
        </div>

        <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 p-5 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500 dark:text-slate-400">
            Click to FTD
          </p>
          <p className="mt-3 text-3xl font-black font-display text-slate-900 dark:text-slate-100">
            {summary.conversion}%
          </p>
        </div>
      </div>


      {/* main table */}
      <div className="rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/80 p-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-black font-display text-slate-900 dark:text-slate-100">
              {breakdown === 'link'
                ? 'Link performance'
                : breakdown === 'subAffiliate'
                ? 'Sub-affiliate network'
                : breakdown === 'day'
                ? 'Daily timeline'
                : 'Country breakdown'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {breakdown === 'link'
                ? 'Detailed metrics for each affiliate tracking link.'
                : breakdown === 'subAffiliate'
                ? 'Network performance of your downstream sub-affiliates.'
                : breakdown === 'day'
                ? 'Traffic, gaming revenue and commission for each day.'
                : 'Conversion distribution across countries.'}
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 dark:bg-slate-950/80 px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
            <BarChart3 className="w-4 h-4" />
            {data?.range ? `${formatDate(data.range.from)} → ${formatDate(data.range.to)}` : 'Live data'}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/40 border-b border-slate-200/40 dark:border-slate-800/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px]">
                <th className="p-4">{breakdown === 'country' ? 'Country' : breakdown === 'day' ? 'Day' : 'Name'}</th>
                <th className="p-4">Clicks</th>
                <th className="p-4">Signups</th>
                <th className="p-4">FTDs</th>
                <th className="p-4">Click to FTD</th>
                <th className="p-4">GGR</th>
                <th className="p-4">CPA</th>
                <th className="p-4">Rev share</th>
                <th className="p-4">Commission</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.length > 0 ? (
                rows.map((row) => (
                  <tr
                    key={`${row.label}-${row.sub}`}
                    className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="p-4 font-semibold text-slate-900 dark:text-slate-100">
                      {row.label}
                      {row.sub && (
                        <span className="mt-0.5 block font-mono text-[10px] font-normal text-slate-400">
                          {row.sub}
                        </span>
                      )}
                    </td>
                    <td className="p-4 text-slate-600 dark:text-slate-300">
                      {num(row.primary)}
                    </td>
                    <td className="p-4 text-slate-600 dark:text-slate-300">
                      {num(row.secondary)}
                    </td>
                    <td className="p-4 text-slate-600 dark:text-slate-300">
                      {num(row.tertiary)}
                    </td>
                    <td className="p-4 text-slate-600 dark:text-slate-300">
                      {row.conversion}%
                    </td>
                    <td className={`p-4 font-semibold ${row.ggr >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {inr(row.ggr)}
                    </td>
                    <td className="p-4 text-slate-600 dark:text-slate-300">
                      {inr(row.cpa)}
                    </td>
                    <td className="p-4 text-slate-600 dark:text-slate-300">
                      {inr(row.revshare)}
                    </td>
                    <td className="p-4 font-semibold text-slate-900 dark:text-slate-100">
                      {row.extra}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td
                    colSpan={9}
                    className="p-8 text-center text-sm text-slate-400 dark:text-slate-500"
                  >
                    {loading
                      ? 'Loading…'
                      : error
                        ? error
                        : 'No data in the selected date range.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

    </div>
  );
}