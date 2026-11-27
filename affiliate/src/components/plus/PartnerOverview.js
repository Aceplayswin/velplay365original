'use client';

import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, ChevronRight, Copy, FileText, Link2 } from 'lucide-react';
import { useAffiliate } from '../../context/AffiliateContext';
import DealDetailsModal from './DealDetailsModal';
import { inr, label } from '../../lib/format';
import {
  Skeleton,
  dividedGrid,
  surface,
} from '../../app/(dashboard)/_components/DashboardSection';

/** "₹500 CPA + 30% revenue share", from the deal when we have it, else /me. */
function dealSummary(type, cpa, rate) {
  if (type === 'cpa') return `${inr(cpa)} CPA`;
  if (type === 'hybrid') return `${inr(cpa)} CPA + ${rate}% revenue share`;
  return `${rate}% revenue share`;
}

function MetaItem({ name, children }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-slate-400 dark:text-slate-500">{name}</span>
      <span className="font-medium text-slate-700 dark:text-slate-200">{children}</span>
    </span>
  );
}

/**
 * The top of the dashboard: who you are, what deal you are on, and where your
 * money is. It replaces a welcome banner, an identity card and a balance strip
 * that between them said the partner's name twice and the deal three times
 * (once wrongly — the banner showed "Rev Share" for hybrid deals).
 */
export default function PartnerOverview() {
  const { me, overview, trackingUrlFor } = useAffiliate();
  const [showDeal, setShowDeal] = useState(false);
  const [copied, setCopied] = useState(null);

  if (!me) {
    return (
      <div className={`${surface} flex items-center gap-4 p-5`}>
        <Skeleton className="h-12 w-12 rounded-xl" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
      </div>
    );
  }

  const deal = overview?.deal;
  const balances = overview?.balances;
  const tier = overview?.tier;
  const firstName = (me.name || '').split(' ')[0];
  const initials = (me.name || '?').split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  const terms = deal
    ? dealSummary(deal.commission_type, deal.cpa_amount, deal.revshare_rate)
    : dealSummary(me.commission_type, me.cpa_amount, me.commission_rate);
  const inactive = me.status && me.status !== 'approved';

  const copy = (what, text) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    }).catch(() => {});
  };

  const threshold = Number(deal?.payout_threshold ?? me.payout_threshold ?? 0);
  const available = Number(balances?.available || 0);
  const canWithdraw = available > 0 && available >= threshold;
  const availableHint = available <= 0
    ? 'Nothing to withdraw yet'
    : canWithdraw
      ? 'Ready to withdraw'
      : `${inr(threshold - available)} more to reach the ${inr(threshold)} minimum`;

  // These are stages, in order: commission is approved, becomes withdrawable,
  // is claimed by a withdrawal request, then paid.
  const stages = balances ? [
    {
      key: 'lifetime',
      name: 'Lifetime commission',
      value: balances.lifetime,
      hint: 'Total commission earned to date',
    },
    {
      key: 'available',
      name: 'Available to withdraw',
      value: balances.available,
      hint: availableHint,
      highlight: true,
    },
    {
      key: 'in_payout',
      name: 'In payout',
      value: balances.in_payout,
      hint: 'Withdrawal requested, being processed',
    },
    {
      key: 'paid',
      name: 'Paid out',
      value: balances.paid,
      hint: 'Sent to your payout method',
    },
  ] : [];

  return (
    <>
      <section className={`${surface} overflow-hidden`}>
        {/* ── Identity & deal ── */}
        <div className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-4">
            <div
              aria-hidden
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-400 to-brand-600 font-display text-lg font-bold text-black"
            >
              {initials}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-[22px] font-bold leading-tight tracking-tight text-slate-900 dark:text-white">
                  Welcome back{firstName ? `, ${firstName}` : ''}
                </h1>
                {inactive && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[12px] font-medium text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:ring-amber-900/40">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
                    Account {label(me.status).toLowerCase()}
                  </span>
                )}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]">
                <button
                  type="button"
                  onClick={() => copy('code', me.code)}
                  title="Copy affiliate code"
                  className="inline-flex items-center gap-1.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                >
                  <span className="text-slate-400 dark:text-slate-500">Code</span>
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">{me.code}</span>
                  {copied === 'code'
                    ? <Check className="h-3.5 w-3.5 text-emerald-600" aria-label="Copied" />
                    : <Copy className="h-3.5 w-3.5 text-slate-400" aria-hidden />}
                </button>
                <MetaItem name="Deal">{terms}</MetaItem>
                {tier?.label && <MetaItem name="Tier">{tier.label}</MetaItem>}
                {overview?.sponsor && <MetaItem name="Sponsor">{overview.sponsor.name}</MetaItem>}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              type="button"
              onClick={() => copy('link', trackingUrlFor())}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3.5 py-2 text-[13px] font-semibold text-black transition-colors hover:bg-brand-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
            >
              {copied === 'link' ? <Check className="h-4 w-4" aria-hidden /> : <Link2 className="h-4 w-4" aria-hidden />}
              {copied === 'link' ? 'Link copied' : 'Copy referral link'}
            </button>
            {deal && (
              <button
                type="button"
                onClick={() => setShowDeal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <FileText className="h-4 w-4" aria-hidden />
                Deal details
              </button>
            )}
          </div>
        </div>

        {/* ── Earnings, as the stages commission moves through ── */}
        {balances && (
          <div className="border-t border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pb-3 pt-4">
              <div>
                <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">Your earnings</h2>
                <p className="mt-0.5 text-[13px] text-slate-500 dark:text-slate-400">
                  What you&apos;ve earned in total, and where your commission stands now.
                </p>
              </div>
            </div>

            <ol className={`${dividedGrid} grid-cols-1 border-t border-slate-100 sm:grid-cols-2 lg:grid-cols-4 dark:border-slate-800`}>
              {stages.map((stage, i) => (
                <li
                  key={stage.key}
                  title={stage.title || undefined}
                  className={`relative flex flex-col gap-1 px-5 py-4 ${
                    stage.highlight ? 'bg-brand-50 dark:bg-brand-500/10' : 'bg-white dark:bg-slate-900'
                  }`}
                >
                  {i > 0 && (
                    <span
                      aria-hidden
                      className="absolute -left-[11px] top-1/2 z-10 hidden h-[22px] w-[22px] -translate-y-1/2 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 lg:flex dark:border-slate-700 dark:bg-slate-900"
                    >
                      <ChevronRight className="h-3 w-3" />
                    </span>
                  )}
                  <span className={`text-[12px] font-medium ${
                    stage.highlight ? 'text-brand-800 dark:text-brand-300' : 'text-slate-500 dark:text-slate-400'
                  }`}
                  >
                    <span className="sr-only">Step {i + 1}: </span>
                    {stage.name}
                  </span>
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-display text-[24px] font-bold leading-tight text-slate-900 dark:text-white">
                      {inr(stage.value)}
                    </span>
                    {stage.highlight && canWithdraw && (
                      <Link
                        href="/finance/payouts"
                        className="inline-flex items-center rounded-lg bg-slate-900 px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:bg-brand-500 dark:text-black dark:hover:bg-brand-400"
                      >
                        Withdraw
                      </Link>
                    )}
                  </div>
                  <span className="text-[12px] text-slate-500 dark:text-slate-400">{stage.hint}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </section>

      {showDeal && <DealDetailsModal overview={overview} onClose={() => setShowDeal(false)} />}
    </>
  );
}
