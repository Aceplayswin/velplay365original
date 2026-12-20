'use client';

import { useState } from 'react';
import { Field, Input, inr, useAdminData } from '@/components/admin/AdminShell';
import { Calculator, Loader2, Search } from 'lucide-react';
import { SettingCard } from '@/components/admin/SettingsUI';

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

const TERMS = [
  ['GGR', 'Stakes − winnings on settled rounds'],
  ['Bonuses', 'Bonus money credited to players'],
  ['Provider fees', '% of each provider’s positive GGR'],
  ['Payment costs', '% of completed deposits & withdrawals'],
];

/**
 * The deductions in NGR = GGR − Bonuses − Provider fees − Payment costs.
 * Lives inside the Global Settings form, so it is saved by that page's
 * "Update Settings" button. A provider left blank pays the default rate.
 */
export default function NgrDeductions({ settings, onChange }) {
  const { data: providers, loading } = useAdminData('/api/v1/admin/providers', []);
  const [q, setQ] = useState('');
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
  const shown = q.trim()
    ? list.filter((p) => String(p.name || '').toLowerCase().includes(q.trim().toLowerCase()))
    : list;
  const customCount = list.filter((p) => rates[String(p.id)] !== undefined && rates[String(p.id)] !== '').length;

  return (
    <SettingCard id="ngr" icon={Calculator} title="Revenue-share base (NGR)" className="border-l-4 border-l-indigo-500">
      {/* Formula */}
      <div className="flex flex-wrap gap-1.5">
        <span className="break-words rounded-lg bg-indigo-500/10 px-3 py-1.5 font-mono text-[11px] text-indigo-300 ring-1 ring-inset ring-indigo-500/20">
          NGR = GGR − Bonuses − Provider fees − Payment costs
        </span>
        <span className="break-words rounded-lg bg-emerald-500/10 px-3 py-1.5 font-mono text-[11px] text-emerald-300 ring-1 ring-inset ring-emerald-500/20">
          Commission = NGR × revenue-share %
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 sm:grid-cols-2 xl:grid-cols-4">
        {TERMS.map(([term, text]) => (
          <div key={term} className="min-w-0 bg-slate-950/60 px-3 py-2">
            <dt className="text-xs font-semibold text-slate-200">{term}</dt>
            <dd className="text-[11px] text-slate-500">{text}</dd>
          </div>
        ))}
      </dl>

      {/* Rates */}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field label="Default provider fee">
          <RateInput
            label="Default provider fee"
            value={settings.provider_fee_default_rate}
            onChange={(v) => onChange('provider_fee_default_rate', v)}
          />
        </Field>
        <Field label="Payment cost · deposits">
          <RateInput
            label="Payment cost on deposits"
            value={settings.payment_cost_deposit_rate}
            onChange={(v) => onChange('payment_cost_deposit_rate', v)}
          />
        </Field>
        <Field label="Payment cost · withdrawals">
          <RateInput
            label="Payment cost on withdrawals"
            value={settings.payment_cost_withdrawal_rate}
            onChange={(v) => onChange('payment_cost_withdrawal_rate', v)}
          />
        </Field>
      </div>

      {/* Per-provider fees + worked example, side by side on large screens */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col rounded-lg border border-slate-800 bg-slate-950/40">
          <div className="flex flex-col gap-2 border-b border-slate-800 p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Fee per game provider
              <span className="rounded-full bg-slate-800 px-2 py-0.5 normal-case tracking-normal text-slate-300">
                {customCount} custom · {list.length} total
              </span>
            </p>
            {list.length > 6 && (
              <div className="relative sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find provider" aria-label="Find provider" className="py-2 pl-9 text-sm" />
              </div>
            )}
          </div>
          {loading && !list.length ? (
            <div className="flex items-center gap-2 p-4 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading providers…
            </div>
          ) : list.length ? (
            <ul className="max-h-80 divide-y divide-slate-800 overflow-y-auto">
              {shown.map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm text-slate-200">{p.name}</p>
                    {!p.is_active && <p className="text-[11px] text-slate-500">inactive</p>}
                  </div>
                  <div className="w-32 shrink-0 sm:w-40">
                    <RateInput
                      label={`Fee for ${p.name}`}
                      placeholder={`${pct(settings.provider_fee_default_rate)} (default)`}
                      value={rates[String(p.id)]}
                      onChange={(v) => setProviderRate(p.id, v)}
                    />
                  </div>
                </li>
              ))}
              {shown.length === 0 && <li className="p-4 text-sm text-slate-500">No provider matches “{q}”.</li>}
            </ul>
          ) : (
            <p className="p-4 text-sm text-slate-500">No game providers yet — every provider pays the default rate.</p>
          )}
        </div>

        <div className="flex min-w-0 flex-col rounded-lg border border-slate-800 bg-slate-950/40 p-3 sm:p-4">
          <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Example with these rates</p>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm tabular-nums">
            <dt className="text-slate-400">GGR</dt><dd className="text-right text-slate-200">{inr(example.ggr)}</dd>
            <dt className="text-slate-400">− Bonus cost</dt><dd className="text-right text-slate-200">{inr(example.bonus)}</dd>
            <dt className="text-slate-400">− Provider fees ({pct(settings.provider_fee_default_rate)}%)</dt><dd className="text-right text-slate-200">{inr(example.fee)}</dd>
            <dt className="text-slate-400">− Payment costs ({pct(settings.payment_cost_deposit_rate)}%)</dt><dd className="text-right text-slate-200">{inr(example.payment)}</dd>
            <dt className="border-t border-slate-800 pt-1.5 font-semibold text-white">NGR</dt><dd className="border-t border-slate-800 pt-1.5 text-right font-semibold text-white">{inr(example.ngr)}</dd>
          </dl>
          <div className="mt-auto pt-4">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
              <span className="text-xs text-slate-400">Commission at {example.rate}%</span>
              <span className="font-display text-lg font-bold tabular-nums text-emerald-400">{inr(example.commission)}</span>
            </div>
          </div>
        </div>
      </div>
    </SettingCard>
  );
}
