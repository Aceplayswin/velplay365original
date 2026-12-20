'use client';

// Affiliate columns shared by the affiliate list and a manager's detail page.

import { StatusBadge, fmtDate, inr } from '@/components/admin/AdminShell';

const TIER_COLORS = {
  Bronze:   'border-orange-500/30 bg-orange-500/15 text-orange-400',
  Silver:   'border-slate-400/30 bg-slate-400/15 text-slate-300',
  Gold:     'border-amber-500/30 bg-amber-500/15 text-amber-400',
  Platinum: 'border-violet-500/30 bg-violet-500/15 text-violet-400',
};

function formatCommission(r) {
  if (r.commission_type === 'revenue_share') return `${r.commission_rate}% Rev Share`;
  if (r.commission_type === 'cpa') return `${inr(r.cpa_amount)} CPA`;
  return `${r.commission_rate}% + ${inr(r.cpa_amount)} Hybrid`;
}

/** Stake minus winnings: green when players lost (house up), red when they won. */
export function WinLoss({ value }) {
  const n = Number(value ?? 0);
  const tone = n > 0 ? 'text-emerald-400' : n < 0 ? 'text-rose-400' : 'text-white';
  return <span className={`font-semibold ${tone}`}>{inr(n)}</span>;
}

export const AFFILIATE_COLUMNS = [
  {
    key: 'name',
    sticky: true, // pinned left while the table scrolls sideways
    label: 'Affiliate',
    render: (r) => (
      <div>
        <p className="font-medium text-white">{r.name}</p>
        <p className="text-xs text-slate-500">{r.company || 'Individual'}</p>
      </div>
    ),
  },
  {
    key: 'status',
    label: 'Status',
    render: (r) => <StatusBadge status={r.status} />,
    filter: 'select',
    filterOptions: [
      { value: 'approved', label: 'Approved' },
      { value: 'suspended', label: 'Suspended' },
    ],
  },
  {
    key: 'tier_label',
    label: 'Tier',
    render: (r) => (
      <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${TIER_COLORS[r.tier_label] || TIER_COLORS.Bronze}`}>
        {r.tier_label}
      </span>
    ),
    filter: 'select',
    filterOptions: [
      { value: 'Bronze', label: 'Bronze' },
      { value: 'Silver', label: 'Silver' },
      { value: 'Gold', label: 'Gold' },
      { value: 'Platinum', label: 'Platinum' },
    ],
  },
  {
    key: 'commission_type',
    label: 'Plan',
    render: (r) => <span className="text-slate-300">{formatCommission(r)}</span>,
    filter: 'select',
    filterOptions: [
      { value: 'revenue_share', label: 'Revenue Share' },
      { value: 'cpa', label: 'CPA' },
      { value: 'hybrid', label: 'Hybrid' },
    ],
  },
  {
    key: 'clicks',
    label: 'Clicks',
    render: (r) => <span className="font-semibold text-white">{r.clicks ?? 0}</span>,
  },
  {
    key: 'signups',
    label: 'Signups',
    render: (r) => <span className="font-semibold text-white">{r.signups ?? r.total_players ?? 0}</span>,
  },
  {
    key: 'ftds',
    label: 'FTDs',
    render: (r) => <span className="font-semibold text-white">{r.ftds ?? 0}</span>,
  },
  {
    key: 'conversion_rate',
    label: 'Conv.',
    render: (r) => (
      <span className="rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-xs font-bold text-emerald-400">
        {(r.conversion_rate ?? 0).toFixed(1)}%
      </span>
    ),
  },
  {
    key: 'total_deposits',
    label: 'Deposits',
    render: (r) => <span className="font-semibold text-white">{inr(r.total_deposits ?? 0)}</span>,
  },
  {
    // Money added to these players' wallets from Users > Adjust. Deductions are left out.
    key: 'total_bonus',
    label: 'Bonus',
    render: (r) => <span className="font-semibold text-white">{inr(r.total_bonus ?? 0)}</span>,
  },
  {
    key: 'total_withdrawals',
    label: 'Withdrawals',
    render: (r) => <span className="font-semibold text-white">{inr(r.total_withdrawals ?? 0)}</span>,
  },
  {
    key: 'total_stake',
    label: 'Stake',
    title: 'Total staked on settled bets by these players',
    render: (r) => <span className="font-semibold text-white">{inr(r.total_stake ?? 0)}</span>,
  },
  {
    key: 'total_win_loss',
    label: 'Win/Loss',
    title: 'Stake minus winnings on settled bets. Positive (green) means players lost, which is what revenue share is paid on.',
    render: (r) => <WinLoss value={r.total_win_loss} />,
  },
  {
    key: 'total_earnings',
    label: 'Commission',
    render: (r) => (
      <div>
        <p className="font-semibold text-emerald-400">{inr(r.total_earnings)}</p>
        {r.pending_earnings > 0 && (
          <p className="text-xs text-slate-500">{inr(r.pending_earnings)} pending</p>
        )}
      </div>
    ),
  },
  {
    key: 'joined_at',
    label: 'Joined',
    render: (r) => fmtDate(r.joined_at),
    filter: 'date',
  },
];
