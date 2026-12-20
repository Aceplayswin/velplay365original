'use client';

import { useState } from 'react';
import { Button, Field, Input, Modal, confirmDialog, toast } from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { ArrowRight, Eye, LayoutDashboard, Plus, Trash2, Trophy, Zap } from 'lucide-react';
import { TabEmpty } from '@/components/admin/DetailUI';
import { SettingCard, ToggleRow, UnitInput } from '@/components/admin/SettingsUI';

// Shared column template so the header and every tier row line up on desktop.
const TIER_COLS = 'md:grid-cols-[minmax(0,1.2fr)_6rem_6.5rem_7rem_minmax(0,2fr)_2.5rem]';
const TIER_TONES = [
  'from-slate-500 to-slate-700',
  'from-amber-600 to-orange-700',
  'from-slate-300 to-slate-500',
  'from-yellow-400 to-amber-600',
  'from-cyan-400 to-indigo-600',
];

/** Field label shown only on phones (desktop has the header row). */
function CellLabel({ children }) {
  return <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500 md:sr-only">{children}</span>;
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
      <SettingCard id="portal" icon={LayoutDashboard} title="Partner portal features" tone="sky">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
          <ToggleRow
            checked={Boolean(settings.portal_live_estimate_enabled)}
            onChange={(v) => onChange('portal_live_estimate_enabled', v)}
            label="Live current-cycle estimate"
          />
          <ToggleRow
            checked={Boolean(settings.portal_transactions_export_enabled)}
            onChange={(v) => onChange('portal_transactions_export_enabled', v)}
            label="Transaction report downloads"
            hint="Per-affiliate override in their Advanced tab."
          />
          <ToggleRow
            checked={Boolean(settings.portal_show_sub_affiliate_players)}
            onChange={(v) => onChange('portal_show_sub_affiliate_players', v)}
            label="Parents see sub-affiliates' players"
          />
          <div className="min-w-0 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2.5">
            <Field label="Live refresh interval" hint="10–600 seconds">
              <UnitInput
                unit="sec"
                min="10"
                max="600"
                value={settings.portal_refresh_seconds ?? 30}
                onChange={(e) => onChange('portal_refresh_seconds', Number(e.target.value))}
              />
            </Field>
          </div>
        </div>
      </SettingCard>

      <SettingCard
        id="tiers"
        icon={Trophy}
        title={`Performance tiers (${ladder.length})`}
        tone="amber"
        action={(
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button type="button" variant="secondary" size="sm" icon={Eye} busy={busy} className="py-2" onClick={() => recalc(true)}>Preview</Button>
            <Button type="button" variant="primary" size="sm" icon={Zap} busy={busy} className="py-2" onClick={() => recalc(false)}>Apply now</Button>
          </div>
        )}
      >
        {ladder.length === 0 ? (
          <TabEmpty
            icon={Trophy}
            title="No tiers yet"
            action={<Button type="button" variant="secondary" icon={Plus} onClick={addTier}>Add tier</Button>}
          />
        ) : (
          <>
            {/* Desktop header */}
            <div className={`hidden gap-3 px-3 pb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 md:grid ${TIER_COLS}`}>
              <span>Tier name</span><span>Min FTDs</span><span>Rev share</span><span>CPA</span><span>Perks (shown to partners)</span><span />
            </div>
            <div className="space-y-2">
              {ladder.map((tier, i) => (
                <div
                  key={i}
                  className={`grid grid-cols-3 gap-2 rounded-lg border border-slate-800 bg-slate-950/40 p-3 md:items-center md:gap-3 md:p-2 ${TIER_COLS}`}
                >
                  <div className="col-span-3 flex items-end gap-2 md:col-span-1">
                    <span className={`mb-1 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br text-xs font-bold text-white md:mb-0 ${TIER_TONES[i % TIER_TONES.length]}`}>
                      {i + 1}
                    </span>
                    <label className="min-w-0 flex-1">
                      <CellLabel>Tier name</CellLabel>
                      <Input value={tier.name ?? ''} onChange={(e) => setTier(i, 'name', e.target.value)} aria-label={`Tier ${i + 1} name`} />
                    </label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      icon={Trash2}
                      onClick={() => removeTier(i)}
                      title="Remove tier"
                      aria-label={`Remove tier ${i + 1}`}
                      className="mb-0.5 md:hidden"
                    />
                  </div>
                  <label className="min-w-0">
                    <CellLabel>Min FTDs</CellLabel>
                    <Input type="number" min="0" value={tier.min_ftds ?? 0} onChange={(e) => setTier(i, 'min_ftds', Number(e.target.value))} aria-label={`Tier ${i + 1} minimum FTDs`} />
                  </label>
                  <label className="min-w-0">
                    <CellLabel>Rev share</CellLabel>
                    <UnitInput unit="%" min="0" max="100" step="0.5" value={tier.revshare ?? 0} onChange={(e) => setTier(i, 'revshare', Number(e.target.value))} aria-label={`Tier ${i + 1} rev share`} />
                  </label>
                  <label className="min-w-0">
                    <CellLabel>CPA</CellLabel>
                    <UnitInput unit="₹" min="0" value={tier.cpa ?? 0} onChange={(e) => setTier(i, 'cpa', Number(e.target.value))} aria-label={`Tier ${i + 1} CPA`} />
                  </label>
                  <label className="col-span-3 min-w-0 md:col-span-1">
                    <CellLabel>Perks (shown to partners)</CellLabel>
                    <Input value={tier.perks ?? ''} onChange={(e) => setTier(i, 'perks', e.target.value)} aria-label={`Tier ${i + 1} perks`} />
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={Trash2}
                    onClick={() => removeTier(i)}
                    title="Remove tier"
                    aria-label={`Remove tier ${i + 1}`}
                    className="hidden md:inline-flex"
                  />
                </div>
              ))}
            </div>
            <Button type="button" variant="secondary" size="sm" icon={Plus} onClick={addTier} className="mt-2 w-full border-dashed py-2 sm:w-auto">
              Add tier
            </Button>
          </>
        )}

        <div className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-800 pt-4 md:grid-cols-[12rem_minmax(0,1fr)_minmax(0,1fr)] md:items-stretch">
          <div className="min-w-0 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2.5">
            <Field label="FTD window">
              <UnitInput
                unit="days"
                min="1"
                max="365"
                value={settings.tier_window_days ?? 30}
                onChange={(e) => onChange('tier_window_days', Number(e.target.value))}
              />
            </Field>
          </div>
          <ToggleRow
            checked={Boolean(settings.tier_auto_enabled)}
            onChange={(v) => onChange('tier_auto_enabled', v)}
            label="Move affiliates automatically after each run"
            hint="Locked affiliates are never moved."
          />
          <ToggleRow
            checked={Boolean(settings.tier_ladder_public)}
            onChange={(v) => onChange('tier_ladder_public', v)}
            label="Show the ladder to partners and on the landing page"
          />
        </div>
      </SettingCard>

      <Modal open={!!preview} onClose={() => setPreview(null)} title="Tier preview" subtitle="Based on the saved ladder. Nothing has changed yet.">
        {preview && (
          preview.changed.length === 0 ? (
            <TabEmpty icon={Trophy} title="Every affiliate is already on the tier they qualify for" />
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-300">
                <span className="font-bold text-white">{preview.changed.length}</span> affiliate{preview.changed.length === 1 ? '' : 's'} would move
              </p>
              <ul className="max-h-96 space-y-2 overflow-y-auto">
                {preview.changed.map((c) => {
                  const changes = Object.entries(c.updates)
                    .filter(([k]) => k !== 'tier_label')
                    .map(([k, v]) => `${k.replace('_', ' ')}: ${v}`)
                    .join(', ');
                  return (
                    <li key={c.affiliate_id} className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-medium text-white">{c.name}</p>
                          <p className="font-mono text-[11px] text-slate-500">{c.code}</p>
                        </div>
                        <span className="shrink-0 rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-300">{c.ftds} FTDs</span>
                      </div>
                      <p className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
                        <span className="text-slate-400">{c.from}</span>
                        <ArrowRight className="h-3.5 w-3.5 text-slate-500" />
                        <span className="font-semibold text-emerald-400">{c.to}</span>
                      </p>
                      <p className="mt-1 break-words text-[11px] text-slate-500">{changes || 'label only'}</p>
                    </li>
                  );
                })}
              </ul>
            </div>
          )
        )}
      </Modal>
    </>
  );
}
