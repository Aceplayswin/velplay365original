'use client';

import { useState } from 'react';
import { Button, Field, Input, Modal, Toggle, confirmDialog, toast } from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { LayoutDashboard, Plus, Trash2, Trophy } from 'lucide-react';

const section = 'rounded-xl border border-slate-800 bg-slate-900 p-5 sm:p-6';

function Hint({ children }) {
  return <p className="mt-1 pl-[2.875rem] text-xs text-slate-500">{children}</p>;
}

/**
 * Controls for the partner-portal extensions. Lives inside the Global Settings
 * form, so everything here is saved by that page's "Update Settings" button.
 */
export default function PortalSettings({ settings, onChange }) {
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const ladder = Array.isArray(settings.tier_ladder) ? settings.tier_ladder : [];

  const setTier = (index, key, value) => {
    const next = ladder.map((tier, i) => (i === index ? { ...tier, [key]: value } : tier));
    onChange('tier_ladder', next);
  };
  const addTier = () => onChange('tier_ladder', [...ladder, { name: '', min_ftds: 0, revshare: 0, cpa: 0, perks: '' }]);
  const removeTier = (index) => onChange('tier_ladder', ladder.filter((_, i) => i !== index));

  const recalc = async (dryRun) => {
    if (!dryRun) {
      const ok = await confirmDialog({
        title: 'Apply tiers now?',
        text: 'Moves every unlocked affiliate to the tier their recent FTDs earn, using the SAVED ladder. Tiers with a rate or CPA set also change those terms. Save your edits first.',
        confirmText: 'Apply tiers',
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const res = await adminApi('/api/v1/admin/affiliates/tiers/recalculate', {
        method: 'POST', body: JSON.stringify({ dryRun }),
      });
      if (dryRun) setPreview(res);
      else toast.success(`${res.changed.length} affiliate${res.changed.length === 1 ? '' : 's'} moved`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className={section}>
        <div className="mb-1 flex items-center gap-2">
          <LayoutDashboard className="text-emerald-500" size={20} />
          <h3 className="text-lg font-semibold text-white">Partner Portal Features</h3>
        </div>
        <p className="mb-5 text-sm text-slate-400">What affiliates can see in their portal. Nothing here changes how commission is calculated. Affiliates always see players by username and totals only, never round-by-round play.</p>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <Toggle checked={Boolean(settings.portal_live_estimate_enabled)} onChange={(v) => onChange('portal_live_estimate_enabled', v)}
              label="Live current-cycle estimate" />
            <Hint>Dashboard panel showing deposits, gameplay and estimated commission since the last commission run.</Hint>
          </div>
          <div>
            <Toggle checked={Boolean(settings.portal_transactions_export_enabled)} onChange={(v) => onChange('portal_transactions_export_enabled', v)}
              label="Affiliates can download transaction reports" />
            <Hint>CSV of their own players&apos; deposits and withdrawals. The default for every affiliate; an affiliate&apos;s Advanced tab can allow or block it for them alone.</Hint>
          </div>
          <div>
            <Toggle checked={Boolean(settings.portal_show_sub_affiliate_players)} onChange={(v) => onChange('portal_show_sub_affiliate_players', v)}
              label="Parents can see sub-affiliates' players" />
            <Hint>Adds a Sub-affiliates source filter to Referrals. Their commission stays hidden.</Hint>
          </div>
          <Field label="Live refresh interval (seconds)" hint="How often live panels and the notification bell re-sync. 10–600.">
            <Input type="number" min="10" max="600" value={settings.portal_refresh_seconds ?? 30}
              onChange={(e) => onChange('portal_refresh_seconds', Number(e.target.value))} />
          </Field>
        </div>
      </section>


      <section className={section}>
        <div className="mb-1 flex items-center gap-2">
          <Trophy className="text-emerald-500" size={20} />
          <h3 className="text-lg font-semibold text-white">Performance Tiers</h3>
        </div>
        <p className="mb-5 text-sm text-slate-400">
          Affiliates qualify for a tier by first-time depositors in the window below. A rate or CPA of 0 changes only the tier label.
          Locked affiliates (set on their detail page) are never moved.
        </p>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-slate-500">
                <th className="pb-2 pr-3">Tier name</th>
                <th className="pb-2 pr-3">Min FTDs</th>
                <th className="pb-2 pr-3">Rev share %</th>
                <th className="pb-2 pr-3">CPA (₹)</th>
                <th className="pb-2 pr-3">Perks (shown to partners)</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {ladder.map((tier, i) => (
                <tr key={i}>
                  <td className="py-1 pr-3"><Input value={tier.name ?? ''} onChange={(e) => setTier(i, 'name', e.target.value)} /></td>
                  <td className="py-1 pr-3"><Input type="number" min="0" value={tier.min_ftds ?? 0} onChange={(e) => setTier(i, 'min_ftds', Number(e.target.value))} /></td>
                  <td className="py-1 pr-3"><Input type="number" min="0" max="100" step="0.5" value={tier.revshare ?? 0} onChange={(e) => setTier(i, 'revshare', Number(e.target.value))} /></td>
                  <td className="py-1 pr-3"><Input type="number" min="0" value={tier.cpa ?? 0} onChange={(e) => setTier(i, 'cpa', Number(e.target.value))} /></td>
                  <td className="py-1 pr-3"><Input value={tier.perks ?? ''} onChange={(e) => setTier(i, 'perks', e.target.value)} /></td>
                  <td className="py-1">
                    <Button type="button" variant="ghost" size="sm" icon={Trash2} onClick={() => removeTier(i)} title="Remove tier" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button type="button" variant="secondary" size="sm" icon={Plus} onClick={addTier} className="mt-3">Add tier</Button>

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
          <Field label="FTD window (days)">
            <Input type="number" min="1" max="365" value={settings.tier_window_days ?? 30}
              onChange={(e) => onChange('tier_window_days', Number(e.target.value))} />
          </Field>
          <div className="flex flex-col justify-center gap-3 lg:col-span-2">
            <div>
              <Toggle checked={Boolean(settings.tier_auto_enabled)} onChange={(v) => onChange('tier_auto_enabled', v)}
                label="Move affiliates automatically after each commission run" />
              <Hint>Off by default. When on, tier changes (and any rate/CPA they carry) apply after every run.</Hint>
            </div>
            <div>
              <Toggle checked={Boolean(settings.tier_ladder_public)} onChange={(v) => onChange('tier_ladder_public', v)}
                label="Show the ladder to partners and on the landing page" />
            </div>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" busy={busy} onClick={() => recalc(true)}>Preview tier changes</Button>
          <Button type="button" variant="primary" busy={busy} onClick={() => recalc(false)}>Apply tiers now</Button>
        </div>
      </section>

      <Modal open={!!preview} onClose={() => setPreview(null)} title="Tier preview" subtitle="Based on the saved ladder. Nothing has changed yet.">
        {preview && (
          preview.changed.length === 0 ? (
            <p className="text-sm text-slate-300">Every affiliate is already on the tier they qualify for.</p>
          ) : (
            <div className="max-h-96 overflow-y-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase text-slate-500"><th className="pb-2">Affiliate</th><th className="pb-2">FTDs</th><th className="pb-2">Move</th><th className="pb-2">Term changes</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {preview.changed.map((c) => (
                    <tr key={c.affiliate_id}>
                      <td className="py-2 text-white">{c.name} <span className="text-xs text-slate-500">{c.code}</span></td>
                      <td className="py-2 text-slate-300">{c.ftds}</td>
                      <td className="py-2 text-slate-300">{c.from} → <span className="text-emerald-400">{c.to}</span></td>
                      <td className="py-2 text-xs text-slate-400">
                        {Object.entries(c.updates).filter(([k]) => k !== 'tier_label').map(([k, v]) => `${k.replace('_', ' ')}: ${v}`).join(', ') || 'label only'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </Modal>
    </>
  );
}
