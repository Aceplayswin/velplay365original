'use client';

import { useState } from 'react';
import { Calculator, ChevronRight, Loader2 } from 'lucide-react';
import { useAffiliateData } from '../../../../../hooks/useAffiliateData';
import { DataState } from '../../../../../components/ui/DataState';
import { Modal } from '../../../../../components/ui/Modal';
import { fmtDate, inr, num } from '../../../../../lib/format';
import { fmtRange } from '../../../_components/DashboardSection';

/** Rupees with the minus sign in front of the symbol: −₹500, not ₹-500. */
function money(value) {
  const n = Number(value || 0);
  return n < 0 ? `−${inr(-n)}` : inr(n);
}

const negative = (value) => Number(value || 0) < 0;

const LEDGER_LABELS = {
  pending: 'Pending',
  approved: 'Approved',
  paid: 'Paid',
  rejected: 'Rejected',
  clawed_back: 'Clawed back',
};

const SETTLED_LABELS = {
  approved: 'Already approved',
  paid: 'Already paid',
  rejected: 'Rejected',
  clawed_back: 'Clawed back',
  edited: 'Adjusted by the partner team',
};

const BADGE = {
  open: 'bg-sky-50 dark:bg-sky-950/20 text-sky-700 dark:text-sky-400 border-sky-200 dark:border-sky-900/30',
  closed: 'bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700',
};

function Badge({ status }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${BADGE[status] || BADGE.closed}`}>
      {status === 'open' ? 'Open' : 'Closed'}
    </span>
  );
}

/**
 * One statement per commission period: how NGR was worked out and what it
 * earned. Written by the nightly commission run; an open period is updated
 * every night until it ends.
 */
export default function CommissionStatements() {
  const { data, loading, error, reload } = useAffiliateData('/api/v1/affiliate/statements', []);
  const [openId, setOpenId] = useState(null);
  const rows = data?.statements ?? [];

  // Older servers without the statements table: say nothing rather than an error.
  if (data && data.available === false) return null;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="flex items-center gap-2 text-base font-black font-display text-slate-900 dark:text-slate-100">
          <Calculator className="h-4 w-4 text-brand-600 dark:text-brand-400" />
          Commission statements
        </h2>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          {data?.formula || 'NGR = GGR - Bonuses - Provider fees - Payment costs'}. Your commission is your share of each
          period&apos;s NGR. A period at or below zero pays nothing.
        </p>
      </div>

      <DataState
        loading={loading && !data}
        error={error}
        onRetry={reload}
        empty={!rows.length}
        emptyTitle="No statements yet"
        emptyHint="A statement appears after the nightly run works out a period with player activity."
        emptyIcon={Calculator}
      >
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/60 dark:border-slate-800/80 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-950/40 border-b border-slate-200/40 dark:border-slate-800/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px]">
                  <th className="p-4">Period</th>
                  <th className="p-4 text-right">GGR</th>
                  <th className="p-4 text-right">Deductions</th>
                  <th className="p-4 text-right">NGR</th>
                  <th className="p-4 text-right">Rate</th>
                  <th className="p-4 text-right">Commission</th>
                  <th className="p-4"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((s) => {
                  const deductions = Number(s.bonus_cost || 0) + Number(s.provider_fees || 0) + Number(s.payment_costs || 0);
                  return (
                    <tr
                      key={s.id}
                      onClick={() => setOpenId(s.id)}
                      className="cursor-pointer hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="p-4">
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); setOpenId(s.id); }}
                          className="text-left font-semibold text-slate-800 dark:text-slate-100 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded"
                        >
                          {fmtRange(s.period_start, s.period_end)}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <Badge status={s.status} />
                          <span>
                            {s.cycle_label}
                            {s.status === 'open' && ` · so far, to ${fmtRange(s.through_date, s.through_date)}`}
                          </span>
                        </div>
                      </td>
                      <td className={`p-4 text-right tabular-nums ${negative(s.ggr) ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-300'}`}>{money(s.ggr)}</td>
                      <td className="p-4 text-right tabular-nums text-slate-500 dark:text-slate-400">{money(deductions)}</td>
                      <td className={`p-4 text-right font-semibold tabular-nums ${negative(s.ngr) ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'}`}>{money(s.ngr)}</td>
                      <td className="p-4 text-right tabular-nums text-slate-600 dark:text-slate-300">{num(s.rate)}%</td>
                      <td className="p-4 text-right font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{money(s.commission)}</td>
                      <td className="p-4 text-right text-slate-400"><ChevronRight className="inline h-4 w-4" aria-hidden /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </DataState>

      {openId !== null && <StatementDetail id={openId} onClose={() => setOpenId(null)} />}
    </section>
  );
}

function Row({ op, name, value, strong, rule, hint, isNegative }) {
  return (
    <div className={`flex items-baseline gap-3 py-1 ${rule ? 'mt-1 border-t border-slate-200 pt-2 dark:border-slate-700' : ''}`}>
      <dt className={`flex flex-1 items-baseline gap-2 ${strong ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300'}`}>
        <span className="w-3 shrink-0 text-center font-normal text-slate-400 dark:text-slate-500">{op}</span>
        <span>
          {name}
          {hint && <span className="ml-1 text-[11px] font-normal text-slate-400 dark:text-slate-500">{hint}</span>}
        </span>
      </dt>
      <dd className={`tabular-nums ${isNegative ? 'text-red-600 dark:text-red-400' : strong ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-700 dark:text-slate-200'} ${strong ? 'font-semibold' : ''}`}>
        {value}
      </dd>
    </div>
  );
}

const heading = 'mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400';
const th = 'p-3 font-bold';

function StatementDetail({ id, onClose }) {
  const { data: s, loading, error, reload } = useAffiliateData(`/api/v1/affiliate/statements/${id}`, [id]);
  const legacy = s && s.basis && s.basis !== 'ngr';
  const settled = Object.entries(s?.settled || {}).filter(([, v]) => Number(v) !== 0);
  const ledger = Object.entries(s?.ledger || {}).filter(([, v]) => Number(v) !== 0);
  const sponsor = Number(s?.override_amount || 0);

  return (
    <Modal
      title={s ? `Statement · ${fmtRange(s.period_start, s.period_end)}` : 'Statement'}
      subtitle={s
        ? `${s.cycle_label} · ${s.status === 'open' ? `still open, worked out to ${fmtRange(s.through_date, s.through_date)}` : 'closed'}`
        : undefined}
      icon={Calculator}
      onClose={onClose}
      size="xl"
    >
      <DataState
        loading={loading && !s}
        error={error}
        onRetry={reload}
        skeleton={(
          <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}
      >
        {s && (
          <div className="space-y-6 text-[13px]">
            <div className="grid gap-6 lg:grid-cols-2">
              <div>
                <p className={heading}>How it was worked out</p>
                <dl>
                  <Row name="Player stakes" value={money(s.stakes)} />
                  <Row op="−" name="Player winnings" value={money(s.wins)} />
                  <Row op="=" name="Gaming revenue (GGR)" value={money(s.ggr)} strong rule isNegative={negative(s.ggr)} />
                  {legacy ? (
                    <Row name={s.basis_label} value={money(s.ngr)} strong rule isNegative={negative(s.ngr)} hint="(your deal's base)" />
                  ) : (
                    <>
                      <Row op="−" name="Bonuses" value={money(s.bonus_cost)} />
                      <Row op="−" name="Provider fees" value={money(s.provider_fees)} />
                      <Row
                        op="−"
                        name="Payment costs"
                        value={money(s.payment_costs)}
                        hint={`${num(s.rates?.deposit)}% of ${money(s.deposits)} deposits, ${num(s.rates?.withdrawal)}% of ${money(s.withdrawals)} withdrawals`}
                      />
                      <Row op="=" name="Net gaming revenue (NGR)" value={money(s.ngr)} strong rule isNegative={negative(s.ngr)} />
                    </>
                  )}
                  <Row op="×" name="Your revenue share" value={`${num(s.rate)}%`} />
                  <Row op="=" name="Commission for the period" value={money(s.commission)} strong rule />
                </dl>
                {Number(s.ngr) <= 0 && (
                  <p className="mt-2 text-[12px] text-slate-500 dark:text-slate-400">
                    NGR is at or below zero for this period, so it pays no commission.
                  </p>
                )}
              </div>

              <div>
                <p className={heading}>Where it stands</p>
                <dl>
                  <Row name="Commission for the period" value={money(s.commission)} />
                  {settled.map(([status, amount]) => (
                    <Row key={status} op="−" name={SETTLED_LABELS[status] || status} value={money(amount)} />
                  ))}
                  <Row op="=" name="Pending approval" value={money(s.posted_amount)} strong rule />
                  {sponsor !== 0 && (
                    <Row name="of which goes to your sponsor" value={money(sponsor)} hint="(override)" />
                  )}
                </dl>
                <p className="mt-2 text-[12px] text-slate-500 dark:text-slate-400">
                  Amounts already approved or paid are never counted twice. While a period is open, its pending
                  amount is worked out again every night.
                </p>
                {ledger.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {ledger.map(([status, amount]) => (
                      <span key={status} className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300">
                        {LEDGER_LABELS[status] || status}: <span className="font-semibold tabular-nums">{money(amount)}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {!legacy && (s.providers || []).length > 0 && (
              <div>
                <p className={heading}>Provider fees</p>
                <div className="overflow-x-auto rounded-xl border border-slate-200/60 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-950/40 dark:text-slate-400">
                        <th className={th}>Provider</th>
                        <th className={`${th} text-right`}>GGR</th>
                        <th className={`${th} text-right`}>Fee rate</th>
                        <th className={`${th} text-right`}>Fee</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {s.providers.map((p) => (
                        <tr key={p.provider_id ?? 'none'}>
                          <td className="p-3 text-slate-700 dark:text-slate-200">{p.name}</td>
                          <td className={`p-3 text-right tabular-nums ${negative(p.ggr) ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-300'}`}>{money(p.ggr)}</td>
                          <td className="p-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{num(p.rate)}%</td>
                          <td className="p-3 text-right tabular-nums text-slate-700 dark:text-slate-200">{money(p.fee)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">A provider with negative GGR in the period is charged no fee.</p>
              </div>
            )}

            <div>
              <p className={heading}>Players ({num((s.players || []).length)})</p>
              {(s.players || []).length ? (
                <div className="max-h-80 overflow-auto rounded-xl border border-slate-200/60 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0">
                      <tr className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 dark:bg-slate-950 dark:text-slate-400">
                        <th className={th}>Player</th>
                        <th className={`${th} text-right`}>GGR</th>
                        <th className={`${th} text-right`}>Bonuses</th>
                        <th className={`${th} text-right`}>Provider fees</th>
                        <th className={`${th} text-right`}>Payment costs</th>
                        <th className={`${th} text-right`}>NGR</th>
                        <th className={`${th} text-right`}>Commission</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {s.players.map((p, i) => (
                        <tr key={`${p.player_ref}-${i}`}>
                          <td className="p-3 text-slate-700 dark:text-slate-200">
                            {p.player_ref}
                            {p.partial && <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400">part period</span>}
                          </td>
                          <td className={`p-3 text-right tabular-nums ${negative(p.ggr) ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-300'}`}>{money(p.ggr)}</td>
                          <td className="p-3 text-right tabular-nums text-slate-500 dark:text-slate-400">{money(p.bonus)}</td>
                          <td className="p-3 text-right tabular-nums text-slate-500 dark:text-slate-400">{money(p.provider_fee)}</td>
                          <td className="p-3 text-right tabular-nums text-slate-500 dark:text-slate-400">{money(p.payment_cost)}</td>
                          <td className={`p-3 text-right font-semibold tabular-nums ${negative(p.ngr) ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'}`}>{money(p.ngr)}</td>
                          <td className="p-3 text-right tabular-nums text-emerald-600 dark:text-emerald-400">{money(p.commission)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">No player activity in this period.</p>
              )}
              <p className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                A losing player nets against the others. The commission is split across players with positive NGR.
              </p>
            </div>

            {s.computed_at && (
              <p className="text-[11px] text-slate-400 dark:text-slate-500">Last worked out {fmtDate(s.computed_at)}</p>
            )}
          </div>
        )}
      </DataState>
    </Modal>
  );
}
