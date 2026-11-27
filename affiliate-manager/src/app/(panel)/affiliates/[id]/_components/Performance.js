'use client';

// One affiliate's results over a date range, with clicks and registrations per day.

import { useMemo } from 'react';
import { DataState, StatCard, td, tdNum, th, thNum } from '../../../../../components/ui';
import { useApi } from '../../../../../hooks/useApi';
import { fmtDay, inr, num, pct } from '../../../../../lib/format';

// A date with no time parses as UTC, which is the day before anywhere west of it.
const day = (iso) => fmtDay(`${iso}T00:00:00`);

// YYYY-MM-DD in local time, the format the API and date inputs take.
const isoDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** `range` comes from the page's date bar; empty ends mean all time. */
export default function Performance({ affiliateId, joinedAt, range }) {
  const path = useMemo(() => {
    const params = new URLSearchParams();
    if (range.from) {
      params.set('from', range.from);
      params.set('to', range.to);
    } else {
      // All time: from the day they joined, so the per-day table starts there.
      const joined = joinedAt ? new Date(joinedAt) : null;
      if (joined && !Number.isNaN(joined.getTime())) {
        params.set('from', isoDay(joined));
        params.set('to', isoDay(new Date()));
      } else {
        params.set('days', 366);
      }
    }
    return `/affiliates/${affiliateId}/performance?${params}`;
  }, [affiliateId, joinedAt, range.from, range.to]);

  const { data, loading, error, reload } = useApi(path);

  return (
    <>
      {!data ? (
        <DataState loading={loading} error={error} onRetry={reload} />
      ) : (
        <div aria-busy={loading} className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="grid grid-cols-2 gap-3 border-b border-slate-100 p-4 md:grid-cols-4">
            <StatCard label="Clicks" value={num(data.totals.clicks)} />
            <StatCard label="Registrations" value={num(data.totals.signups)} />
            <StatCard
              label="First deposits"
              value={num(data.totals.ftds)}
              hint={`${pct(data.totals.conversion_rate)} of clicks`}
            />
            <StatCard label="Deposits" value={inr(data.totals.deposits)} />
            <StatCard label="Bonus" value={inr(data.totals.bonus)} />
            <StatCard label="Withdrawals" value={inr(data.totals.withdrawals)} />
            <StatCard label="Commission" value={inr(data.totals.commission)} />
          </div>

          <h3 className="px-5 pt-4 font-semibold text-slate-900">Per day</h3>
          <p className="px-5 pb-2 text-xs text-slate-500">
            {day(data.from)} to {day(data.to)}
          </p>
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-slate-100">
                  <th className={th}>Date</th>
                  <th className={thNum}>Clicks</th>
                  <th className={thNum}>Registrations</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.daily.map((d) => (
                  <tr key={d.date} className="hover:bg-slate-50">
                    <td className={`${td} whitespace-nowrap`}>{day(d.date)}</td>
                    <td className={tdNum}>{num(d.clicks)}</td>
                    <td className={tdNum}>{num(d.signups)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0 border-t border-slate-200 bg-white font-semibold">
                <tr>
                  <td className={td}>Total</td>
                  <td className={tdNum}>{num(data.totals.clicks)}</td>
                  <td className={tdNum}>{num(data.totals.signups)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
