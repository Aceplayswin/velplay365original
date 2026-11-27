'use client';

// One affiliate's results over a date range, with clicks and registrations per
// day. The same report the affiliate manager panel shows for this affiliate.

import { Loader2 } from 'lucide-react';
import {
  Button,
  DataTable,
  ErrorState,
  Input,
  StatCard,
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="mr-auto font-semibold text-white">Results for the period</h3>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((days) => (
            <Button
              key={days}
              type="button"
              variant={range.days === days ? 'primary' : 'secondary'}
              aria-pressed={range.days === days}
              onClick={() => onRangeChange({ days, from: '', to: '' })}
            >
              Last {days} days
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-40">
            <Input
              type="date"
              aria-label="From date"
              value={from}
              max={to || undefined}
              onChange={(e) => pickDate('from', e.target.value)}
            />
          </div>
          <span className="text-sm text-slate-500">to</span>
          <div className="w-40">
            <Input
              type="date"
              aria-label="To date"
              value={to}
              min={from || undefined}
              onChange={(e) => pickDate('to', e.target.value)}
            />
          </div>
        </div>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !data ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
        </div>
      ) : (
        <div aria-busy={loading} className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            <StatCard label="Clicks" value={num(data.totals.clicks)} />
            <StatCard label="Registrations" value={num(data.totals.signups)} />
            <StatCard
              label="First deposits"
              value={num(data.totals.ftds)}
              hint={`${data.totals.conversion_rate.toFixed(1)}% of clicks`}
            />
            <StatCard label="Deposits" value={inr(data.totals.deposits)} />
            <StatCard label="Bonus" value={inr(data.totals.bonus)} />
            <StatCard label="Withdrawals" value={inr(data.totals.withdrawals)} />
            <StatCard label="Commission" value={inr(data.totals.commission)} />
          </div>

          {/* Three narrow columns: capped so the numbers sit near their dates
              instead of being spread across the full page width. */}
          <div className="max-w-3xl">
            <h3 className="font-semibold text-white">Per day</h3>
            {/* The rest of the console reads in IST, so say that these days do not. */}
            <p className="mb-3 text-xs text-slate-500">
              {day(data.from)} to {day(data.to)} (UTC days, matching the affiliate portal)
            </p>
            <DataTable
              serialNumber={false}
              noun="day"
              pageSize={15}
              rows={data.daily}
              columns={[
                {
                  key: 'date',
                  label: 'Date',
                  render: (d) => <span className="whitespace-nowrap">{day(d.date)}</span>,
                },
                {
                  key: 'clicks',
                  label: 'Clicks',
                  align: 'right',
                  render: (d) => num(d.clicks),
                  footer: () => num(data.totals.clicks),
                },
                {
                  key: 'signups',
                  label: 'Registrations',
                  align: 'right',
                  render: (d) => num(d.signups),
                  footer: () => num(data.totals.signups),
                },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
