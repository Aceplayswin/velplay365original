'use client';

import { useEffect, useState } from 'react';
import {
  Button, ErrorState, Field, Input, Select, StatusBadge, Toggle, fmtDate, fmtDateOnly, inr, toast, useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { AlertTriangle, Loader2, Save } from 'lucide-react';

// Plain YYYY-MM-DD dates from the API, anchored in IST like the rest of the console.
const day = (iso) => fmtDateOnly(`${iso}T00:00:00+05:30`);

const card = 'rounded-xl border border-slate-800 bg-slate-900 p-5';

/**
 * Per-affiliate controls for the portal extensions (stored in affiliate_extras)
 * plus a read-only view of what this affiliate sees: live estimate, deal terms,
 * and tier progress.
 */
export default function AdvancedTab({ affiliateId }) {
  const { data, loading, error, reload, setData } = useAdminData(
    `/api/v1/admin/affiliates/${affiliateId}/controls`,
    [affiliateId],
  );
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data) {
      setForm({
        revshareBasis: data.revshare_basis,
        tierLocked: data.tier_locked,
        website: data.website,
        transactionsExport: data.transactions_export,
      });
    }
  }, [data]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading || !data || !form) {
    return <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-indigo-400" /></div>;
  }

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const save = async () => {
    setBusy(true);
    try {
      const res = await adminApi(`/api/v1/admin/affiliates/${affiliateId}/controls`, {
        method: 'PUT', body: JSON.stringify(form),
      });
      setData(res);
      toast.success('Affiliate controls saved');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const live = data.live;
  const tier = data.tier;
  const deal = data.overview;
  const basisChanged = form.revshareBasis !== data.revshare_basis;

  return (
    <div className="space-y-5">
      {!data.schema_ready && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            The database is missing the <code>affiliate_extras</code> table, so these controls cannot be saved yet.
            Run <code>python manage.py ensure_affiliate_extras</code> on the API server. Until then every affiliate
            keeps today&apos;s behaviour.
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-white">Portal controls</h3>
          <p className="text-xs text-slate-500">Changes take effect once saved.</p>
        </div>
        <Button icon={Save} busy={busy} onClick={save} disabled={!data.schema_ready}>Save controls</Button>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-3">
        <div className={card}>
          <h4 className="mb-3 font-semibold text-white">Revenue-share basis</h4>
          <Field label="Calculate revenue share on" hint="Takes effect from the next commission run, which also reworks the open commission period. Commission already approved or paid is not recalculated.">
            <Select value={form.revshareBasis} onChange={(e) => set('revshareBasis', e.target.value)}>
              {data.basis_options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          {basisChanged && (
            <p className="mt-2 text-xs text-amber-300">
              The affiliate is notified when you save. NGR is the programme standard
              (GGR − bonuses − provider fees − payment costs); the others are per-partner exceptions.
            </p>
          )}
        </div>

        <div className={card}>
          <h4 className="mb-3 font-semibold text-white">Performance tier</h4>
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-slate-400">Current tier</dt><dd className="text-white">{tier.label}</dd>
            <dt className="text-slate-400">FTDs ({tier.window_days} days)</dt><dd className="text-white">{tier.ftds_in_window}</dd>
            <dt className="text-slate-400">Qualifies for</dt><dd className="text-white">{tier.qualifies_for || '—'}</dd>
            <dt className="text-slate-400">Automatic tiers</dt><dd className="text-white">{tier.auto ? 'On' : 'Off (Global Settings)'}</dd>
          </dl>
          <div className="mt-4">
            <Toggle checked={Boolean(form.tierLocked)} onChange={(v) => set('tierLocked', v)} label="Lock tier and terms (never moved automatically)" />
          </div>
        </div>

        <div className={card}>
          <h4 className="mb-3 font-semibold text-white">Transaction report</h4>
          <Field
            label="Downloads (CSV)"
            hint="The affiliate always sees their own players' deposits and withdrawals in the portal. This decides only whether they can download them."
          >
            <Select value={form.transactionsExport ?? 'default'} onChange={(e) => set('transactionsExport', e.target.value)}>
              <option value="default">
                Programme default ({data.transactions_export_default ? 'allowed' : 'not allowed'})
              </option>
              <option value="allow">Allowed for this affiliate</option>
              <option value="block">Not allowed for this affiliate</option>
            </Select>
          </Field>
        </div>

        <div className={card}>
          <h4 className="mb-3 font-semibold text-white">Affiliate profile</h4>
          <div className="grid gap-3">
            <Field label="Website / traffic source">
              <Input value={form.website ?? ''} onChange={(e) => set('website', e.target.value)} placeholder="https://…" />
            </Field>
          </div>
        </div>

      </div>

      <div className="border-t border-slate-800 pt-5">
        <h3 className="font-semibold text-white">What the affiliate sees</h3>
        <p className="text-xs text-slate-500">Read-only. Mirrors the affiliate portal.</p>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className={card}>
          <h4 className="mb-3 font-semibold text-white">Live estimate (what the affiliate sees)</h4>
          {live?.enabled ? (
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-slate-400">Cycle started</dt><dd className="text-white">{fmtDate(live.cycle.started_at)}</dd>
              <dt className="text-slate-400">Deposits / withdrawals</dt><dd className="text-white">{inr(live.stats.deposits)} / {inr(live.stats.withdrawals)}</dd>
              <dt className="text-slate-400">Turnover / GGR</dt><dd className="text-white">{inr(live.stats.turnover)} / {inr(live.stats.ggr)}</dd>
              <dt className="text-slate-400">Base ({{ ngr: 'NGR', ggr: 'GGR', net_deposit: 'net deposit' }[live.basis] || live.basis})</dt><dd className="text-white">{inr(live.estimate.base)}</dd>
              {live.period && !live.period.single_day && (
                <>
                  <dt className="text-slate-400">Commission period</dt>
                  <dd className="text-white">{day(live.period.start)} – {day(live.period.end)}</dd>
                  <dt className="text-slate-400">NGR earlier in the period</dt>
                  <dd className={Number(live.estimate.period_ngr_before) < 0 ? 'text-rose-400' : 'text-white'}>{inr(live.estimate.period_ngr_before)}</dd>
                  <dt className="text-slate-400">NGR this period</dt>
                  <dd className={Number(live.estimate.period_ngr) < 0 ? 'text-rose-400' : 'text-white'}>{inr(live.estimate.period_ngr)}</dd>
                </>
              )}
              <dt className="text-slate-400">Estimated commission</dt><dd className="font-bold text-emerald-400">{inr(live.estimate.total)}</dd>
            </dl>
          ) : (
            <p className="text-sm text-slate-400">Live estimate is switched off in Global Settings.</p>
          )}
        </div>
        <div className={card}>
          <h4 className="mb-3 flex items-center gap-2 font-semibold text-white">
            Deal terms shown to the affiliate <StatusBadge status={deal.status} />
          </h4>
          <ul className="list-disc space-y-1.5 pl-4 text-xs text-slate-300">
            {(deal.terms || []).map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      </div>
    </div>
  );
}
