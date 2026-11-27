'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Card, DataState, PageHeader, StatCard, StatusBadge, TierBadge, td, tdNum, th, thNum } from '../../../../components/ui';
import { useApi } from '../../../../hooks/useApi';
import { fmtDate, fmtDay, inr, label, num, pct, plan } from '../../../../lib/format';
import DateRangeBar, { rangeText, todayRange } from '../../../../components/DateRangeBar';
import Performance from './_components/Performance';

function BackLink() {
  return (
    <Link href="/affiliates" className="mb-4 inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-slate-900">
      <ArrowLeft className="h-4 w-4" />
      My affiliates
    </Link>
  );
}

function Details({ rows }) {
  return (
    <dl className="divide-y divide-slate-100">
      {rows.map(([name, value]) => (
        <div key={name} className="flex items-baseline justify-between gap-4 px-5 py-2.5">
          <dt className="shrink-0 text-slate-500">{name}</dt>
          <dd className="min-w-0 break-words text-right text-slate-900">{value || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function PlayersTable({ rows }) {
  if (!rows.length) {
    return <DataState empty emptyTitle="No players yet" emptyHint="Players who sign up through this affiliate will appear here." />;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-100">
            <th className={th}>Player</th>
            <th className={th}>Status</th>
            <th className={th}>First deposit</th>
            <th className={thNum}>Deposits</th>
            <th className={thNum}>Bonus</th>
            <th className={thNum}>Withdrawals</th>
            <th className={thNum}>Net revenue</th>
            <th className={thNum}>Commission</th>
            <th className={th}>Joined</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.id}>
              <td className={td}>{r.player_ref}</td>
              <td className={td}><StatusBadge status={r.status} /></td>
              <td className={`${td} whitespace-nowrap`}>
                {r.ftd_at ? `${inr(r.ftd_amount)} on ${fmtDay(r.ftd_at)}` : 'None yet'}
              </td>
              <td className={tdNum}>{inr(r.deposits)}</td>
              <td className={tdNum}>{inr(r.bonus)}</td>
              <td className={tdNum}>{inr(r.withdrawals)}</td>
              <td className={tdNum}>{inr(r.lifetime_ngr)}</td>
              <td className={tdNum}>{inr(r.lifetime_commission)}</td>
              <td className={`${td} whitespace-nowrap`}>{fmtDate(r.signed_up_at)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-200 font-semibold">
          <tr>
            <td className={td} colSpan={3}>Total ({rows.length})</td>
            <td className={tdNum}>{inr(rows.reduce((s, r) => s + (Number(r.deposits) || 0), 0))}</td>
            <td className={tdNum}>{inr(rows.reduce((s, r) => s + (Number(r.bonus) || 0), 0))}</td>
            <td className={tdNum}>{inr(rows.reduce((s, r) => s + (Number(r.withdrawals) || 0), 0))}</td>
            <td className={tdNum}>{inr(rows.reduce((s, r) => s + (Number(r.lifetime_ngr) || 0), 0))}</td>
            <td className={tdNum}>{inr(rows.reduce((s, r) => s + (Number(r.lifetime_commission) || 0), 0))}</td>
            <td className={td} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function CommissionTable({ rows }) {
  if (!rows.length) {
    return <DataState empty emptyTitle="No commission yet" emptyHint="Calculated commission will appear here." />;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-100">
            <th className={th}>Period</th>
            <th className={th}>Type</th>
            <th className={th}>Based on</th>
            <th className={th}>Status</th>
            <th className={thNum}>Rate</th>
            <th className={thNum}>Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((e) => (
            <tr key={e.id}>
              <td className={`${td} whitespace-nowrap`}>
                {fmtDay(e.period_start)}
                {e.period_end && e.period_end !== e.period_start ? ` to ${fmtDay(e.period_end)}` : ''}
              </td>
              <td className={`${td} whitespace-nowrap`}>{label(e.entry_type)}</td>
              <td className={`${td} whitespace-nowrap`}>{e.base_label}</td>
              <td className={td}><StatusBadge status={e.status} /></td>
              <td className={tdNum}>{pct(e.rate)}</td>
              <td className={tdNum}>{inr(e.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DepositsTable({ rows }) {
  if (!rows.length) {
    return <DataState empty emptyTitle="No deposits" emptyHint="Completed deposits by this affiliate's players appear here." />;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-100">
            <th className={th}>Player</th>
            <th className={th}>Requested</th>
            <th className={th}>Completed</th>
            <th className={thNum}>Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((d) => (
            <tr key={d.id}>
              <td className={td}>{d.player_ref}</td>
              <td className={`${td} whitespace-nowrap`}>{fmtDate(d.created_at)}</td>
              <td className={`${td} whitespace-nowrap`}>{fmtDate(d.completed_at)}</td>
              <td className={tdNum}>{inr(d.amount)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t border-slate-200 font-semibold">
          <tr>
            <td className={td} colSpan={3}>Total</td>
            <td className={tdNum}>{inr(rows.reduce((sum, d) => sum + (Number(d.amount) || 0), 0))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function PayoutsTable({ rows }) {
  if (!rows.length) {
    return <DataState empty emptyTitle="No payouts yet" emptyHint="Payout requests will appear here." />;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full">
        <thead>
          <tr className="border-b border-slate-100">
            <th className={th}>Requested</th>
            <th className={th}>Method</th>
            <th className={th}>Status</th>
            <th className={th}>Processed</th>
            <th className={thNum}>Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((p) => (
            <tr key={p.id}>
              <td className={`${td} whitespace-nowrap`}>{fmtDate(p.requested_at)}</td>
              <td className={td}>{p.method_label || '—'}</td>
              <td className={td}>
                <StatusBadge status={p.status} />
                {p.rejection_reason && <p className="mt-1 text-xs text-slate-500">{p.rejection_reason}</p>}
              </td>
              <td className={`${td} whitespace-nowrap`}>{fmtDate(p.processed_at)}</td>
              <td className={tdNum}>{inr(p.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TABS = [
  { key: 'performance', label: 'Performance' },
  { key: 'players', label: 'Players', Table: PlayersTable },
  { key: 'deposits', label: 'Deposits', Table: DepositsTable },
  { key: 'commission', label: 'Commission', Table: CommissionTable },
  { key: 'payouts', label: 'Payouts', Table: PayoutsTable },
];

/** One list tab, loaded for the page's date range. */
function ActivityTab({ affiliateId, tab, range }) {
  const params = range.from ? `?from=${range.from}&to=${range.to}` : '';
  const { data, loading, error, reload } = useApi(`/affiliates/${affiliateId}/${tab.key}${params}`);
  if (!data) return <DataState loading={loading} error={error} onRetry={reload} />;
  const rows = data.records;
  return (
    <div aria-busy={loading} className={`transition-opacity ${loading ? 'opacity-60' : ''}`}>
      <tab.Table rows={rows} />
      {rows.length >= data.limit && (
        <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          Showing the latest {data.limit}. Narrow the dates to see the rest.
        </p>
      )}
    </div>
  );
}

export default function AffiliateDetailPage() {
  const { id } = useParams();
  const { data, loading, error, status, reload } = useApi(`/affiliates/${id}`);
  const [tabKey, setTabKey] = useState('performance');
  // Every tab covers this range. Today by default.
  const [range, setRange] = useState(todayRange);

  if (!data) {
    return (
      <>
        <BackLink />
        <Card>
          {status === 404 ? (
            // The API answers the same for "not yours" and "does not exist".
            <DataState
              empty
              emptyTitle="Affiliate not available"
              emptyHint="This affiliate does not exist or is not assigned to you."
            />
          ) : (
            <DataState loading={loading} error={error} onRetry={reload} />
          )}
        </Card>
      </>
    );
  }

  const { stats } = data;
  const tab = TABS.find((t) => t.key === tabKey);

  return (
    <>
      <BackLink />
      <PageHeader title={data.name} subtitle={data.company_name || 'Individual partner'}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-slate-500">{data.code}</span>
          <TierBadge tier={data.tier_label} />
          <StatusBadge status={data.status} />
        </div>
      </PageHeader>

      <div className="grid grid-cols-2 gap-3 md:gap-4 xl:grid-cols-5">
        <StatCard label="Player signups" value={num(stats.signups)} hint={`${num(stats.clicks)} clicks`} />
        <StatCard label="First deposits" value={num(stats.ftds)} hint={`${pct(stats.conversion_rate)} of clicks`} />
        <StatCard label="Player deposits" value={inr(stats.total_deposits)} hint={`Net revenue ${inr(stats.total_ngr)}`} />
        <StatCard label="Bonus" value={inr(stats.total_bonus)} />
        <StatCard
          label="Commission earned"
          value={inr(stats.total_earnings)}
          hint={`${inr(stats.pending_earnings)} pending, ${inr(stats.approved_earnings)} approved, ${inr(stats.paid_earnings)} paid`}
        />
      </div>

      <Card className="mt-5">
        <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-slate-100 px-3 pt-3">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={t.key === tabKey}
              onClick={() => setTabKey(t.key)}
              className={`whitespace-nowrap border-b-2 px-3 pb-3 font-medium transition-colors ${
                t.key === tabKey
                  ? 'border-brand-500 text-slate-900'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
          <DateRangeBar range={range} onChange={setRange} />
        </div>
        <p className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500">
          Showing {rangeText(range)}
        </p>
        {tabKey === 'performance' ? (
          <Performance affiliateId={id} joinedAt={data.joined_at} range={range} />
        ) : (
          <ActivityTab key={tab.key} affiliateId={id} tab={tab} range={range} />
        )}
      </Card>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <Card title="Contact and account">
          <Details
            rows={[
              ['Email', data.email],
              ['Phone', data.phone],
              ['KYC', label(data.kyc_status)],
              ['Onboarding', data.onboarding_complete ? 'Complete' : 'Not finished'],
              ['Sponsor', data.parent && (
                <Link href={`/affiliates/${data.parent.id}`} className="hover:underline">{data.parent.name}</Link>
              )],
              ['Joined', fmtDate(data.joined_at)],
              ['Last sign-in', fmtDate(data.last_login_at)],
            ]}
          />
        </Card>
        <Card title="Deal terms">
          <Details
            rows={[
              ['Plan', plan(data)],
              ['Sub-affiliate override', pct(data.override_rate)],
              ['Payout threshold', inr(data.payout_threshold)],
              ['Settlement', label(data.settlement_cycle)],
              ['Minimum deposit to qualify', inr(data.min_deposit)],
              ['Reach it within (deposits)', num(data.min_redeposits)],
              ['Qualification period', `${num(data.qualification_period_days)} days`],
            ]}
          />
        </Card>
      </div>
    </>
  );
}
