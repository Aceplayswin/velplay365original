'use client';

import { useEffect, useState } from 'react';
import {
  Button, ErrorState, Field, Input, Select, StatusBadge, Toggle, fmtDate, fmtDateOnly, inr, toast, useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import {
  Activity, AlertTriangle, Award, Check, Download, Eye, FileText, Globe, Loader2, Percent, Save, SlidersHorizontal,
} from 'lucide-react';

// Plain YYYY-MM-DD dates from the API, anchored in IST like the rest of the console.
const day = (iso) => fmtDateOnly(`${iso}T00:00:00+05:30`);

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
  const dirty = basisChanged
    || Boolean(form.tierLocked) !== Boolean(data.tier_locked)
    || (form.website ?? '') !== (data.website ?? '')
    || (form.transactionsExport ?? 'default') !== (data.transactions_export ?? 'default');
  const basisLabel = { ngr: 'NGR', ggr: 'GGR', net_deposit: 'net deposit' }[live?.basis] || live?.basis;

  return (
    <div className="space-y-3 sm:space-y-4">
      {!data.schema_ready && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            The database is missing the <code>affiliate_extras</code> table, so these controls cannot be saved yet.
            Run <code>python manage.py ensure_affiliate_extras</code> on the API server. Until then every affiliate
            keeps today&apos;s behaviour.
          </span>
        </div>
      )}

      {/* Section header with the save action */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4 sm:flex-row sm:items-center sm:p-5">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <IconTile icon={SlidersHorizontal} />
          <div className="min-w-0">
            <h3 className="font-semibold text-white">Portal controls</h3>
            <p className="text-xs text-slate-500">
              {dirty
                ? <span className="inline-flex items-center gap-1.5 text-amber-300"><span className="h-1.5 w-1.5 rounded-full bg-amber-400" />Unsaved changes</span>
                : 'Changes take effect once saved.'}
            </p>
          </div>
        </div>
        <Button icon={Save} busy={busy} onClick={save} disabled={!data.schema_ready || !dirty} className="w-full sm:w-auto">
          Save controls
        </Button>
      </div>

      {/* Editable controls: equal-height cards */}
      <div className="grid gap-3 sm:gap-4 md:grid-cols-2 2xl:grid-cols-4">
        <ControlCard icon={Percent} title="Revenue-share basis">
          <Field label="Calculate revenue share on">
            <Select value={form.revshareBasis} onChange={(e) => set('revshareBasis', e.target.value)}>
              {data.basis_options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
          {basisChanged && (
            <p className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
              The affiliate is notified when you save. NGR is the programme standard
              (GGR − bonuses − provider fees − payment costs); the others are per-partner exceptions.
            </p>
          )}
        </ControlCard>

        <ControlCard icon={Award} title="Performance tier">
          <dl>
            <KV label="Current tier"><span className="text-amber-400">{tier.label}</span></KV>
            <KV label={`FTDs (${tier.window_days} days)`}>{tier.ftds_in_window}</KV>
            <KV label="Qualifies for">{tier.qualifies_for || '—'}</KV>
            <KV label="Automatic tiers">{tier.auto ? 'On' : <span className="text-slate-400">Off (Global Settings)</span>}</KV>
          </dl>
          <div className="mt-auto rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5">
            <Toggle checked={Boolean(form.tierLocked)} onChange={(v) => set('tierLocked', v)} label="Lock tier and terms" />
            <p className="mt-1 pl-0.5 text-[11px] text-slate-500">Never moved automatically while locked.</p>
          </div>
        </ControlCard>

        <ControlCard icon={Download} title="Transaction report">
          <Field label="Downloads (CSV)">
            <Select value={form.transactionsExport ?? 'default'} onChange={(e) => set('transactionsExport', e.target.value)}>
              <option value="default">
                Programme default ({data.transactions_export_default ? 'allowed' : 'not allowed'})
              </option>
              <option value="allow">Allowed for this affiliate</option>
              <option value="block">Not allowed for this affiliate</option>
            </Select>
          </Field>
          <p className="text-xs text-slate-500">
            The affiliate always sees their own players&apos; deposits and withdrawals in the portal.
            This decides only whether they can download them.
          </p>
        </ControlCard>

        <ControlCard icon={Globe} title="Affiliate profile">
          <Field label="Website / traffic source">
            <Input value={form.website ?? ''} onChange={(e) => set('website', e.target.value)} placeholder="https://…" />
          </Field>
          <p className="text-xs text-slate-500">Shown to staff when reviewing this affiliate&apos;s traffic.</p>
        </ControlCard>
      </div>

      {/* Read-only mirror of the affiliate portal */}
      <div className="flex items-center gap-3 pt-2">
        <IconTile icon={Eye} />
        <div>
          <h3 className="font-semibold text-white">What the affiliate sees</h3>
          <p className="text-xs text-slate-500">Read-only. Mirrors the affiliate portal.</p>
        </div>
      </div>

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <ControlCard icon={Activity} title="Live estimate">
          {live?.enabled ? (
            <>
              <dl>
                <KV label="Cycle started">{fmtDate(live.cycle.started_at)}</KV>
                <KV label="Deposits / withdrawals">{inr(live.stats.deposits)} / {inr(live.stats.withdrawals)}</KV>
                <KV label="Turnover / GGR">{inr(live.stats.turnover)} / {inr(live.stats.ggr)}</KV>
                <KV label={`Base (${basisLabel})`}>{inr(live.estimate.base)}</KV>
                {live.period && !live.period.single_day && (
                  <>
                    <KV label="Commission period">{day(live.period.start)} – {day(live.period.end)}</KV>
                    <KV label="NGR earlier in the period">
                      <span className={Number(live.estimate.period_ngr_before) < 0 ? 'text-rose-400' : ''}>{inr(live.estimate.period_ngr_before)}</span>
                    </KV>
                    <KV label="NGR this period">
                      <span className={Number(live.estimate.period_ngr) < 0 ? 'text-rose-400' : ''}>{inr(live.estimate.period_ngr)}</span>
                    </KV>
                  </>
                )}
              </dl>
              <div className="mt-auto flex items-center justify-between gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-4 py-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">Estimated commission</span>
                <span className="font-display text-xl font-bold tabular-nums text-emerald-400">{inr(live.estimate.total)}</span>
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-800 px-4 py-8 text-center">
              <Activity className="h-5 w-5 text-slate-500" />
              <p className="text-sm text-slate-400">Live estimate is switched off in Global Settings.</p>
            </div>
          )}
        </ControlCard>

        <ControlCard icon={FileText} title="Deal terms" action={<StatusBadge status={deal.status} />}>
          {(deal.terms || []).length ? (
            <ul className="space-y-2.5">
              {deal.terms.map((line) => (
                <li key={line} className="flex gap-2.5 text-sm text-slate-300">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No terms to show.</p>
          )}
        </ControlCard>
      </div>
    </div>
  );
}

function IconTile({ icon: Icon }) {
  return (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
      <Icon className="h-4 w-4" />
    </span>
  );
}

/** A card with an icon header; the body is a column so footers can sit at the bottom. */
function ControlCard({ icon: Icon, title, action, children }) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <h4 className="flex min-w-0 items-center gap-2.5 font-semibold text-white">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
            <Icon className="h-3.5 w-3.5" />
          </span>
          <span className="truncate">{title}</span>
        </h4>
        {action}
      </div>
      <div className="flex flex-1 flex-col gap-3">{children}</div>
    </div>
  );
}

/** Label on the left, value on the right; labels wrap on narrow screens. */
function KV({ label, children }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-800/70 py-2 last:border-0">
      <dt className="min-w-0 text-xs text-slate-500 sm:text-sm">{label}</dt>
      <dd className="min-w-0 text-right text-sm font-medium tabular-nums text-slate-100">{children}</dd>
    </div>
  );
}
