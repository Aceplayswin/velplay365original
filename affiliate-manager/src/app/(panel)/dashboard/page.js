'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card, DataState, PageHeader, StatCard, StatusBadge, TierBadge, td, tdNum, th, thNum } from '../../../components/ui';
import DateRangeBar, { rangeText, todayRange } from '../../../components/DateRangeBar';
import { useManager } from '../../../context/ManagerContext';
import { useApi } from '../../../hooks/useApi';
import { fmtDate, inr, num, pct } from '../../../lib/format';
import AffiliateList from '../affiliates/_components/AffiliateList';

const sectionTitle = 'mb-2 mt-5 text-sm font-semibold text-slate-700';

export default function DashboardPage() {
  const { me } = useManager();
  // The activity cards and the affiliates list cover this range. Today by default.
  const [range, setRange] = useState(todayRange);
  const { data, loading, error, reload } = useApi(
    range.from ? `/dashboard?from=${range.from}&to=${range.to}` : '/dashboard',
  );
  const total = data?.affiliates.total ?? 0;
  // "All time" sends no dates, so the lifetime figures fill the activity cards.
  const period = data?.in_range ?? (data && {
    clicks: data.players.clicks,
    signups: data.players.signups,
    ftds: data.players.ftds,
    conversion_rate: data.players.clicks ? (data.players.ftds / data.players.clicks) * 100 : 0,
    deposits: data.players.total_deposits,
    bonus: data.players.total_bonus,
    withdrawals: data.players.total_withdrawals,
    affiliate_commission: data.affiliate_commission.total,
    manager_commission: data.manager_commission.amount,
  });

  const subtitle = data
    ? `Totals across the ${num(total)} affiliate${total === 1 ? '' : 's'} assigned to you`
    : 'Totals across the affiliates assigned to you';

  return (
    <>
      <PageHeader title={me ? `Welcome, ${me.name}` : 'Dashboard'} subtitle={subtitle} />

      {!data || total === 0 ? (
        <Card>
          <DataState
            loading={loading}
            error={error}
            onRetry={reload}
            empty
            emptyTitle="No affiliates assigned yet"
            emptyHint="Your administrator has not assigned any affiliates to you. They will appear here once they do."
          />
        </Card>
      ) : (
        <>
          <Card>
            <div className="flex flex-wrap items-center gap-3 p-4">
              <DateRangeBar range={range} onChange={setRange} />
            </div>
          </Card>

          <h2 className={sectionTitle}>Activity for {rangeText(range)}</h2>
          <div
            aria-busy={loading}
            className={`grid grid-cols-2 gap-3 transition-opacity md:gap-4 lg:grid-cols-4 ${loading ? 'opacity-60' : ''}`}
          >
            <StatCard
              label="Clicks"
              value={num(period?.clicks)}
              hint={`${num(data.players.clicks)} all time`}
            />
            <StatCard
              label="Player signups"
              value={num(period?.signups)}
              hint={`${num(data.players.signups)} all time`}
            />
            <StatCard
              label="First deposits"
              value={num(period?.ftds)}
              hint={`${pct(period?.conversion_rate)} of clicks`}
            />
            <StatCard
              label="Player deposits"
              value={inr(period?.deposits)}
              hint={`${inr(data.players.total_deposits)} all time`}
            />
            <StatCard
              label="Bonus"
              value={inr(period?.bonus)}
              hint={`${inr(data.players.total_bonus)} all time`}
            />
            <StatCard
              label="Withdrawals"
              value={inr(period?.withdrawals)}
              hint={`${inr(data.players.total_withdrawals)} all time`}
            />
            <StatCard
              label="Affiliate commission"
              value={inr(period?.affiliate_commission)}
              hint={`${inr(data.affiliate_commission.total)} all time across assigned affiliates`}
            />
            <StatCard
              label="My manager commission"
              value={inr(period?.manager_commission)}
              hint={data.manager_commission.model === 'none'
                ? 'Not enabled'
                : `${pct(data.manager_commission.rate)} of affiliate commission`}
            />
          </div>

          <h2 className={sectionTitle}>Right now</h2>
          <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
            <StatCard
              label="Assigned affiliates"
              value={num(data.affiliates.total)}
              hint={`${num(data.affiliates.active)} approved, ${num(data.affiliates.suspended)} suspended`}
            />
            <StatCard label="Affiliate commission pending" value={inr(data.affiliate_commission.pending)} hint="Owed to assigned affiliates" />
            <StatCard label="Affiliate commission approved" value={inr(data.affiliate_commission.approved)} hint="Owed to assigned affiliates" />
            <StatCard label="Affiliate commission paid" value={inr(data.affiliate_commission.paid)} hint="Paid to assigned affiliates" />
          </div>

          <div className="mt-5">
            <AffiliateList range={range} title="Your affiliates" subtitle="Each affiliate's figures for the dates above" />
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-2">
            <Card title="Top affiliates" subtitle="By lifetime commission">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-slate-100">
                      <th className={th}>Affiliate</th>
                      <th className={th}>Tier</th>
                      <th className={th}>Status</th>
                      <th className={thNum}>Commission</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.top_affiliates.map((a) => (
                      <tr key={a.id}>
                        <td className={td}>
                          <Link href={`/affiliates/${a.id}`} className="font-medium text-slate-900 hover:underline">
                            {a.name}
                          </Link>
                          <p className="font-mono text-xs text-slate-500">{a.code}</p>
                        </td>
                        <td className={td}><TierBadge tier={a.tier_label} /></td>
                        <td className={td}><StatusBadge status={a.status} /></td>
                        <td className={tdNum}>{inr(a.total_earnings)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card title="Latest signups" subtitle="Players who joined through your affiliates">
              {data.recent_signups.length === 0 ? (
                <DataState
                  empty
                  emptyTitle="No signups yet"
                  emptyHint="Players who join through your affiliates will appear here."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr className="border-b border-slate-100">
                        <th className={th}>Player</th>
                        <th className={th}>Affiliate</th>
                        <th className={th}>Joined</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {data.recent_signups.map((r) => (
                        <tr key={r.id}>
                          <td className={td}>{r.player_ref}</td>
                          <td className={td}>
                            <Link href={`/affiliates/${r.affiliate_id}`} className="hover:underline">
                              {r.affiliate_name}
                            </Link>
                          </td>
                          <td className={`${td} whitespace-nowrap`}>{fmtDate(r.signed_up_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
