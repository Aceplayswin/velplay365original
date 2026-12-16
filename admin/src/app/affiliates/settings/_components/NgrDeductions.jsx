'use client';

import { Field, Input, inr, useAdminData } from '@/components/admin/AdminShell';
import { Calculator, Loader2 } from 'lucide-react';

const section = 'rounded-xl border border-slate-800 border-l-4 border-l-indigo-500 bg-slate-900 p-5 sm:p-6';

const pct = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

function RateInput({ value, onChange, placeholder = '0', label }) {
  return (
    <div className="relative">
      <Input
        type="number"
        min="0"
        max="100"
        step="0.01"
        inputMode="decimal"
        aria-label={label}
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value)}
        className="pr-8 tabular-nums"
      />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-slate-500">%</span>
    </div>
  );
}

/**
 * The deductions in NGR = GGR − Bonuses − Provider fees − Payment costs.
 * Lives inside the Global Settings form, so it is saved by that page's
 * "Update Settings" button. A provider left blank pays the default rate.
 */
export default function NgrDeductions({ settings, onChange }) {
  const { data: providers, loading } = useAdminData('/api/v1/admin/providers', []);
  const rates = settings.provider_fee_rates && typeof settings.provider_fee_rates === 'object'
    ? settings.provider_fee_rates
    : {};

  const setProviderRate = (id, value) => {
    const next = { ...rates };
    if (value === '' || value === null) delete next[String(id)];
    else next[String(id)] = value;
    onChange('provider_fee_rates', next);
  };

  // The requirement's worked example, priced with the rates on screen.
  const example = (() => {
    const ggr = 100000;
    const bonus = 10000;
    const deposits = 100000;
    const fee = (ggr * pct(settings.provider_fee_default_rate)) / 100;
    const payment = (deposits * pct(settings.payment_cost_deposit_rate)) / 100;
    const ngr = ggr - bonus - fee - payment;
    const rate = pct(settings.default_commission_rate);
    return { ggr, bonus, fee, payment, ngr, rate, commission: Math.max(ngr, 0) * rate / 100 };
  })();

  const list = Array.isArray(providers) ? providers : [];

  return (
    <section className={section}>
      <div className="mb-1 flex items-center gap-2">
        <Calculator className="text-indigo-400" size={20} />
        <h3 className="text-lg font-semibold text-white">Revenue-share base (NGR)</h3>
      </div>
      <p className="text-sm text-slate-300">
        <span className="font-mono text-indigo-300">NGR = GGR − Bonuses − Provider fees − Payment costs</span>
        {' '}· <span className="font-mono text-indigo-300">Commission = NGR × revenue-share %</span>
      </p>
      <ul className="mt-2 space-y-1 text-xs text-slate-400">
        <li><span className="text-slate-300">GGR</span>: stakes minus winnings on settled rounds, counted when each round settles.</li>
        <li><span className="text-slate-300">Bonuses</span>: bonus money credited to the players (promotions, plus manual Bonus Money additions less deductions).</li>
        <li><span className="text-slate-300">Provider fees</span>: a % of each game provider&apos;s GGR in the period. A provider with negative GGR is charged nothing.</li>
        <li><span className="text-slate-300">Payment costs</span>: a % of completed deposits and withdrawals. Manual wallet adjustments never count.</li>
      </ul>
      <p className="mt-2 text-xs text-slate-500">
        Worked out over each affiliate&apos;s commission period (their settlement cycle; one day for daily and
        programme-default affiliates). A losing day nets against the rest of its period; a period with zero or
        negative NGR pays nothing, and the next period starts from zero. Approved, paid and rejected commission is
        never recalculated or paid again. Rate changes apply from the next commission run.
      </p>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Field label="Default provider fee" hint="For every provider without its own rate below.">
          <RateInput
            label="Default provider fee"
            value={settings.provider_fee_default_rate}
            onChange={(v) => onChange('provider_fee_default_rate', v)}
          />
        </Field>
        <Field label="Payment cost on deposits" hint="Share of each completed deposit.">
          <RateInput
            label="Payment cost on deposits"
            value={settings.payment_cost_deposit_rate}
            onChange={(v) => onChange('payment_cost_deposit_rate', v)}
          />
        </Field>
        <Field label="Payment cost on withdrawals" hint="Share of each completed withdrawal.">
          <RateInput
            label="Payment cost on withdrawals"
            value={settings.payment_cost_withdrawal_rate}
            onChange={(v) => onChange('payment_cost_withdrawal_rate', v)}
          />
        </Field>
      </div>

      <div className="mt-6">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Fee per game provider</p>
        {loading && !list.length ? (
          <div className="flex items-center gap-2 py-3 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading providers…
          </div>
        ) : list.length ? (
          <div className="max-h-80 overflow-y-auto rounded-lg border border-slate-800">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-900 text-left text-xs uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-semibold">Provider</th>
                  <th className="w-40 px-3 py-2 font-semibold">Fee</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {list.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2">
                      <span className="text-slate-200">{p.name}</span>
                      {!p.is_active && <span className="ml-2 text-xs text-slate-500">inactive</span>}
                    </td>
                    <td className="px-3 py-1.5">
                      <RateInput
                        label={`Fee for ${p.name}`}
                        placeholder={`${pct(settings.provider_fee_default_rate)} (default)`}
                        value={rates[String(p.id)]}
                        onChange={(v) => setProviderRate(p.id, v)}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">No game providers yet. Every provider pays the default rate.</p>
        )}
        <p className="mt-1.5 text-xs text-slate-500">Leave a provider blank to use the default rate.</p>
      </div>

      <div className="mt-6 rounded-lg border border-slate-800 bg-slate-950/50 p-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
          Example with these rates (one provider at the default rate)
        </p>
        <dl className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm tabular-nums">
          <dt className="text-slate-400">GGR</dt><dd className="text-right text-slate-200">{inr(example.ggr)}</dd>
          <dt className="text-slate-400">− Bonus cost</dt><dd className="text-right text-slate-200">{inr(example.bonus)}</dd>
          <dt className="text-slate-400">− Provider fees ({pct(settings.provider_fee_default_rate)}%)</dt><dd className="text-right text-slate-200">{inr(example.fee)}</dd>
          <dt className="text-slate-400">− Payment costs ({pct(settings.payment_cost_deposit_rate)}% of {inr(100000)} deposits)</dt><dd className="text-right text-slate-200">{inr(example.payment)}</dd>
          <dt className="border-t border-slate-800 pt-1 font-semibold text-white">NGR</dt><dd className="border-t border-slate-800 pt-1 text-right font-semibold text-white">{inr(example.ngr)}</dd>
          <dt className="text-slate-400">Commission at the default {example.rate}%</dt><dd className="text-right font-semibold text-emerald-400">{inr(example.commission)}</dd>
        </dl>
      </div>
    </section>
  );
}
