'use client';

import { FileText, ShieldCheck } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Badge } from './ui';
import { fmtDateShort, inr, label } from '../../lib/format';

const CYCLE_LABELS = { weekly: 'Weekly', monthly: 'Monthly', on_demand: 'On demand' };

/**
 * Every commercial term the affiliate is on, in one place. All numbers come
 * from /affiliate/overview, which reads the same values the commission engine
 * uses — nothing here is a marketing figure.
 */
export default function DealDetailsModal({ overview, onClose }) {
  const deal = overview?.deal;
  const tier = overview?.tier;
  if (!deal) return null;

  const rows = [
    ['Commission model', deal.commission_type_label],
    deal.commission_type !== 'cpa' && ['Revenue share', `${deal.revshare_rate}%`],
    deal.commission_type !== 'cpa' && ['Calculated on', deal.basis_label],
    deal.commission_type !== 'cpa' && deal.basis === 'ngr' && deal.ngr_costs
      && ['Provider fees', `${deal.ngr_costs.provider_fee_default_rate}% of game provider GGR${deal.ngr_costs.provider_fee_varies ? ' (varies by provider)' : ''}`],
    deal.commission_type !== 'cpa' && deal.basis === 'ngr' && deal.ngr_costs
      && ['Payment costs', `${deal.ngr_costs.payment_cost_deposit_rate}% of deposits, ${deal.ngr_costs.payment_cost_withdrawal_rate}% of withdrawals`],
    deal.commission_type !== 'revenue_share' && ['CPA per qualified player', inr(deal.cpa_amount)],
    deal.commission_type !== 'revenue_share' && deal.cpa_min_first_deposit > 0
      && ['Minimum first deposit for CPA', inr(deal.cpa_min_first_deposit)],
    deal.commission_type === 'hybrid' && deal.hybrid_cpa_days > 0
      && ['CPA window after signup', `${deal.hybrid_cpa_days} days`],
    deal.qualification_required && deal.min_deposit > 0
      && ['Qualifying deposits (total)', inr(deal.min_deposit)],
    deal.qualification_required && deal.min_redeposits > 0
      && ['Reach it within', `First ${deal.min_redeposits} deposit(s)`],
    deal.qualification_required && deal.qualification_period_days > 0
      && ['Qualification window', `${deal.qualification_period_days} days from signup`],
    ['Commission calculated', deal.commission_type === 'cpa'
      ? 'Daily, for the previous day'
      : 'Daily, over your commission period so far'],
    ['Settlement cycle', deal.settlement_label
      || (deal.auto_approve_days ? `Automatic after ${deal.auto_approve_days} days` : 'Reviewed by the partner team')],
    deal.next_settlement_at && ['Next settlement', fmtDateShort(deal.next_settlement_at)],
    ['Minimum payout', inr(deal.payout_threshold)],
    ['Payout cycle', CYCLE_LABELS[deal.payout_cycle] || label(deal.payout_cycle)],
    deal.commission_type !== 'cpa' && ['Losing days', 'Netted within the commission period; a period below zero pays nothing'],
    deal.has_parent && deal.override_rate > 0 && ['Sponsor override', `${deal.override_rate}% of your commission`],
    ['Attribution window', `${deal.cookie_window_days} days after a click`],
    tier?.label && ['Partner tier', tier.label],
  ].filter(Boolean);

  return (
    <Modal
      title="Commission deal & terms"
      subtitle="The exact terms your commission is calculated on"
      icon={FileText}
      onClose={onClose}
      size="lg"
      footer={(
        <div className="flex items-center justify-between text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            Figures shown are the ones the commission engine uses.
          </span>
          <button type="button" onClick={onClose} className="font-semibold text-brand-600 hover:underline">
            Close
          </button>
        </div>
      )}
    >
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Badge tone="brand">{deal.commission_type_label}</Badge>
        <Badge tone={deal.status === 'approved' ? 'green' : 'amber'}>{label(deal.status)}</Badge>
        {tier?.label && <Badge tone="violet">{tier.label} tier</Badge>}
      </div>

      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
        {rows.map(([term, value]) => (
          <div key={term} className="flex items-start justify-between gap-3 border-b border-slate-100 pb-2 dark:border-slate-800">
            <dt className="text-xs text-slate-500 dark:text-slate-400">{term}</dt>
            <dd className="text-right text-xs font-bold text-slate-800 dark:text-slate-100">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900/30 dark:bg-amber-950/10">
        <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
          Terms in plain language
        </h4>
        <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
          {(deal.terms || []).map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>
    </Modal>
  );
}
