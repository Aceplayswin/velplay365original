'use client';

import { useState } from 'react';
import { RefreshCw, Trophy, Zap } from 'lucide-react';
import { useAffiliate } from '../../context/AffiliateContext';
import { fmtDate, fmtTime, inr, num, relativeTime } from '../../lib/format';
import {
  Section,
  Segmented,
  fmtDayShort,
} from '../../app/(dashboard)/_components/DashboardSection';

const VIEWS = [
  { key: 'money', text: 'Deposits & withdrawals' },
  { key: 'play', text: 'Gameplay' },
];

function Figure({ name, value, note }) {
  return (
    <li className="flex items-center justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-slate-700 dark:text-slate-200">{name}</div>
        {note && <div className="text-[12px] text-slate-500 dark:text-slate-400">{note}</div>}
      </div>
      <div className="shrink-0 font-display text-[20px] font-bold leading-tight text-slate-900 dark:text-white">{value}</div>
    </li>
  );
}

/** Rupees with the minus sign in front of the symbol: −₹500, not ₹-500. */
function money(value) {
  const n = Number(value || 0);
  return n < 0 ? `−${inr(-n)}` : inr(n);
}

/** One line of the commission working: an operator, a name and an amount. */
function Line({ op, name, value, strong, rule }) {
  return (
    <div className={`flex items-baseline gap-3 py-1 ${rule ? 'mt-1 border-t border-brand-200/70 pt-2 dark:border-brand-500/20' : ''}`}>
      <dt className={`flex flex-1 items-baseline gap-2 ${strong ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300'}`}>
        <span className="w-3 shrink-0 text-center font-normal text-slate-400 dark:text-slate-500">{op}</span>
        {name}
      </dt>
      <dd className={`tabular-nums ${strong ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-700 dark:text-slate-200'}`}>
        {money(value)}
      </dd>
    </div>
  );
}

/**
 * What referred players have done since the last settled day, and the
 * commission that is likely to produce. Polled by the page, on the
 * programme's refresh interval.
 */
export default function LiveCycle({ live }) {
  const { features } = useAffiliate();
  const [view, setView] = useState('money');
  const [spinning, setSpinning] = useState(false);
  const data = live?.data;

  if (!features.live_estimate || !data?.enabled) return null;
  const { stats, estimate, cycle, formula, period } = data;
  // Activity earlier in a weekly or monthly commission period nets against today's.
  const earlier = period && !period.single_day ? Number(estimate.period_ngr_before || 0) : 0;
  const revshareOn = data.commission_type !== 'cpa';
  const cpaOn = data.commission_type === 'cpa' || data.commission_type === 'hybrid' || estimate.cpa > 0;

  const refresh = () => {
    setSpinning(true);
    Promise.resolve(live.refresh()).finally(() => setSpinning(false));
  };

  const since = cycle.last_settled_at
    ? `Player activity since the last daily settlement (${fmtDayShort(cycle.settled_through)}, ran ${relativeTime(cycle.last_settled_at)}).`
    : `Player activity since ${fmtDate(cycle.started_at)}. No settlement has run yet.`;

  // Nothing has happened yet: one sentence beats a breakdown of zeros.
  const quiet = !stats.deposit_count && !stats.withdrawal_count && !stats.rounds
    && !Number(estimate.total);

  return (
    <Section
      title={
        <>
          This cycle so far
          <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:ring-amber-900/40">
            Estimate
          </span>
        </>
      }
      icon={Zap}
      description={`${since} These numbers are estimates until the next settlement confirms them.`}
      actions={
        <>
          {live.updatedAt && (
            <span className="text-[12px] text-slate-400 dark:text-slate-500">Updated {fmtTime(live.updatedAt)}</span>
          )}
          <button
            type="button"
            onClick={refresh}
            aria-label="Refresh now"
            title="Refresh now"
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <RefreshCw className={`h-4 w-4 ${spinning ? 'animate-spin' : ''}`} aria-hidden />
          </button>
        </>
      }
      className="overflow-hidden"
    >
      {quiet ? (
        <div className="mx-5 mb-5 mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-5 text-[13px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
          <span className="font-medium text-slate-700 dark:text-slate-200">No player activity this cycle yet.</span>
          {' '}Deposits, withdrawals and game rounds from your referred players will show here as they happen,
          with your estimated commission.
        </div>
      ) : (
        <div className="mt-4 grid border-t border-slate-100 lg:grid-cols-12 dark:border-slate-800">
          {/* ── What players did ── */}
          <div className="flex flex-col gap-4 p-5 lg:col-span-7">
            <div>
              <Segmented label="Activity view" options={VIEWS} value={view} onChange={setView} />
            </div>
            <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {view === 'money' ? (
                <>
                  <Figure name="Deposits" value={inr(stats.deposits)} note={`${num(stats.deposit_count)} completed`} />
                  <Figure name="Withdrawals" value={inr(stats.withdrawals)} note={`${num(stats.withdrawal_count)} approved`} />
                  <Figure name="Net deposits" value={inr(stats.net_deposit)} note="Deposits minus withdrawals" />
                </>
              ) : (
                <>
                  <Figure name="Turnover" value={inr(stats.turnover)} note={`${num(stats.rounds)} rounds settled`} />
                  <Figure name="Player winnings" value={inr(stats.player_wins)} note="Paid out to players" />
                  <Figure name="Gaming revenue (GGR)" value={inr(stats.ggr)} note="Stakes minus winnings" />
                </>
              )}
            </ul>
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              {num(stats.active_players)} {stats.active_players === 1 ? 'player' : 'players'} played this cycle.
              {' '}{num(stats.eligible_players)} {stats.eligible_players === 1 ? 'qualifies' : 'qualify'} for commission.
            </p>
          </div>
  
          {/* ── What it is likely to earn you ── */}
          <div className="border-t border-brand-200/60 bg-brand-50/70 p-5 lg:col-span-5 lg:border-l lg:border-t-0 dark:border-brand-500/20 dark:bg-brand-500/[0.07]">
            <div className="text-[12px] font-medium text-brand-800 dark:text-brand-300">Estimated commission</div>
            <div className="mt-1 font-display text-[30px] font-bold leading-tight text-slate-900 dark:text-white">
              {money(estimate.total)}
            </div>
  
            <dl className="mt-3 text-[13px]">
              {revshareOn && formula && (
                <>
                  <Line name="Gaming revenue (GGR)" value={formula.ggr} />
                  <Line op="−" name="Bonuses" value={formula.bonus} />
                  <Line op="−" name="Provider fees" value={formula.provider_fees} />
                  <Line op="−" name="Payment costs" value={formula.payment_costs} />
                  <Line op="=" name="Net gaming revenue" value={estimate.base} strong rule />
                </>
              )}
              {revshareOn && !formula && (
                <Line name={data.basis_label || 'Revenue'} value={estimate.base} strong />
              )}
              {revshareOn && earlier !== 0 && (
                <>
                  <Line op={earlier < 0 ? '−' : '+'} name="Earlier this commission period" value={Math.abs(earlier)} />
                  <Line op="=" name="This period so far" value={estimate.period_ngr} strong rule />
                </>
              )}
              {revshareOn && <Line name={`Your ${data.rate}% share`} value={estimate.revshare} strong />}
              {cpaOn && <Line op={revshareOn ? '+' : undefined} name="CPA this cycle" value={estimate.cpa} strong={!revshareOn} />}
            </dl>
  
            {revshareOn && formula && (
              <p className="mt-3 text-[12px] text-slate-500 dark:text-slate-400">
                Revenue counts only your {num(stats.eligible_players)} qualified players, so it can differ from the activity totals.
              </p>
            )}
            {revshareOn && Number(estimate.revshare) < 0 && (
              <p className="mt-2 text-[12px] text-slate-500 dark:text-slate-400">
                Losses today lower the commission already estimated for earlier in this period. A period below zero pays nothing.
              </p>
            )}
          </div>
        </div>
      )}
    </Section>
  );
}

/** Settled outcome, said from the player's side so "won" never reads as yours. */
export function TierProgress() {
  const { overview } = useAffiliate();
  const tier = overview?.tier;
  if (!tier?.visible || !tier.ladder?.length) return null;
  const next = tier.next;
  const pct = next ? Math.min(100, Math.round((tier.ftds_in_window / Math.max(next.min_ftds, 1)) * 100)) : 100;

  return (
    <Section
      title="Partner tier"
      icon={Trophy}
      description={`Based on first deposits from your players in the last ${tier.window_days} days.${tier.auto ? '' : ' Tier changes are reviewed by the partner team.'}`}
    >
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-[12px] font-medium text-slate-500 dark:text-slate-400">Current tier</div>
            <div className="font-display text-[24px] font-bold text-slate-900 dark:text-white">{tier.label}</div>
          </div>
          <p className="text-[13px] text-slate-500 dark:text-slate-400">
            <strong className="font-semibold text-slate-900 dark:text-slate-100">{num(tier.ftds_in_window)}</strong> first deposits
            {next
              ? <>, {num(next.remaining)} more to reach <strong className="font-semibold text-slate-900 dark:text-slate-100">{next.name}</strong></>
              : ', top tier reached'}
          </p>
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-brand-100 dark:bg-slate-800"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={next ? `Progress to ${next.name}` : 'Top tier reached'}
        >
          <div className="h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} />
        </div>
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {tier.ladder.map((t) => {
            const current = t.name === tier.label;
            return (
              <li
                key={t.name}
                aria-current={current ? 'step' : undefined}
                className={`rounded-xl border p-3 ${
                  current
                    ? 'border-brand-400 bg-brand-50 dark:border-brand-500/50 dark:bg-brand-500/10'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">{t.name}</div>
                <div className="text-[12px] text-slate-500 dark:text-slate-400">{num(t.min_ftds)}+ first deposits</div>
                {t.revshare > 0 && <div className="mt-1 text-[12px] font-medium text-slate-700 dark:text-slate-200">{t.revshare}% revenue share</div>}
                {t.cpa > 0 && <div className="text-[12px] font-medium text-slate-700 dark:text-slate-200">{inr(t.cpa)} CPA</div>}
                {t.perks && <div className="mt-1 text-[12px] text-slate-500 dark:text-slate-400">{t.perks}</div>}
              </li>
            );
          })}
        </ol>
      </div>
    </Section>
  );
}
