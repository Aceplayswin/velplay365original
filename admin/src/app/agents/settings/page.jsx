'use client';

import { useEffect, useState } from 'react';
import {
  AdminShell,
  Button,
  ErrorState,
  Field,
  Input,
  Select,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { Percent, Wallet, Clock, Network, Loader2, Save } from 'lucide-react';
import { SummaryStrip } from '@/components/admin/DetailUI';
import { SettingCard, UnitInput } from '@/components/admin/SettingsUI';

const LEVELS = [
  ['super_admin', 'Super Admin'],
  ['admin', 'Admin'],
  ['super_master', 'Super Master'],
  ['master', 'Master'],
  ['agent', 'Agent'],
];
const LEVEL_LABEL = Object.fromEntries(LEVELS);
const num = (n) => Number(n || 0).toLocaleString('en-IN');

/** Min–max partnership band with the default marked on it. */
function PartnershipBand({ min, max, value }) {
  const lo = Math.max(0, Math.min(100, Number(min) || 0));
  const hi = Math.max(lo, Math.min(100, Number(max) || 0));
  const v = Math.max(0, Math.min(100, Number(value) || 0));
  const outside = v < lo || v > hi;
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
      <div className="mb-2 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        <span>Partnership range</span>
        <span className={outside ? 'text-rose-400' : 'text-slate-400'}>{outside ? 'Default outside range' : `${lo}% – ${hi}%`}</span>
      </div>
      <div className="relative h-2 rounded-full bg-slate-800">
        <div className="absolute inset-y-0 rounded-full bg-indigo-500/60" style={{ left: `${lo}%`, width: `${hi - lo}%` }} />
        <div
          className={`absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-slate-950 ${outside ? 'bg-rose-400' : 'bg-emerald-400'}`}
          style={{ left: `${v}%` }}
          title={`Default ${v}%`}
        />
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] tabular-nums text-slate-600">
        <span>0%</span><span>50%</span><span>100%</span>
      </div>
    </div>
  );
}

/**
 * Programme-wide defaults for the agent hierarchy.
 *
 * Stored as one JSON row in `platform_settings`, which is why this whole screen
 * is a single GET and a single PUT. Everything here is what an approval starts
 * from — nothing is retroactive, and an account's own terms always win once it
 * exists.
 */
export default function AgentGlobalSettingsPage() {
  const { data, loading, error, reload } = useAdminData(
    '/api/v1/admin/agents/settings',
    [],
  );
  const [settings, setSettings] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (data) setSettings(data);
  }, [data]);

  const handleSave = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi('/api/v1/admin/agents/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      toast.success('Agent programme settings updated');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleChange = (key, value) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
  };

  if (error) {
    return (
      <AdminShell title="Agent Settings">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  if (!settings) {
    return (
      <AdminShell title="Agent Settings">
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
        </div>
      </AdminShell>
    );
  }

  // Display only: the Save button works the same either way.
  const dirty = Boolean(data) && JSON.stringify(settings) !== JSON.stringify(data);

  return (
    <AdminShell
      title="Agent Settings"
      subtitle="Defaults new agent accounts open on, and the terms the landing page quotes"
    >
      <form onSubmit={handleSave} className="space-y-3 sm:space-y-4">
        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Default level', value: LEVEL_LABEL[settings.default_level] || settings.default_level || '—' },
            { label: 'Opening credit', value: `₹${num(settings.default_opening_credit)}`, tone: 'text-indigo-300' },
            { label: 'Partnership', value: `${num(settings.default_partnership)}%`, tone: 'text-emerald-400' },
            { label: 'Commission', value: `${num(settings.default_commission_rate)}%`, tone: 'text-emerald-400' },
            { label: 'Range', value: `${num(settings.min_partnership)}–${num(settings.max_partnership)}%` },
            { label: 'Review time', value: `${num(settings.review_hours)} h`, tone: 'text-amber-300' },
          ]}
        />

        {/* Defaults + terms: equal-height pair */}
        <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
          <SettingCard icon={Network} title="New account defaults" tone="sky">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Default level" hint="Must sit below the upline">
                <Select
                  value={settings.default_level}
                  onChange={(e) => handleChange('default_level', e.target.value)}
                >
                  {LEVELS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Default opening credit">
                <UnitInput
                  unit="₹"
                  min="0"
                  value={settings.default_opening_credit}
                  onChange={(e) => handleChange('default_opening_credit', Number(e.target.value))}
                />
              </Field>
            </div>
            <p className="mt-auto pt-4 text-[11px] text-slate-500">Approvers can override each value per account.</p>
          </SettingCard>

          <SettingCard icon={Percent} title="Commercial terms" tone="emerald">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Default partnership">
                <UnitInput
                  unit="%"
                  min="0"
                  max="100"
                  step="0.5"
                  value={settings.default_partnership}
                  onChange={(e) => handleChange('default_partnership', Number(e.target.value))}
                />
              </Field>
              <Field label="Default commission">
                <UnitInput
                  unit="%"
                  min="0"
                  max="100"
                  step="0.5"
                  value={settings.default_commission_rate}
                  onChange={(e) => handleChange('default_commission_rate', Number(e.target.value))}
                />
              </Field>
              <Field label="Min partnership">
                <UnitInput
                  unit="%"
                  min="0"
                  max="100"
                  value={settings.min_partnership}
                  onChange={(e) => handleChange('min_partnership', Number(e.target.value))}
                />
              </Field>
              <Field label="Max partnership">
                <UnitInput
                  unit="%"
                  min="0"
                  max="100"
                  value={settings.max_partnership}
                  onChange={(e) => handleChange('max_partnership', Number(e.target.value))}
                />
              </Field>
            </div>
            <div className="mt-auto pt-4">
              <PartnershipBand min={settings.min_partnership} max={settings.max_partnership} value={settings.default_partnership} />
            </div>
          </SettingCard>
        </div>

        {/* Applications + currency: equal-height pair */}
        <div className="grid grid-cols-1 gap-3 sm:gap-4 lg:grid-cols-2">
          <SettingCard icon={Clock} title="Applications" tone="amber">
            <Field label="Quoted review time" hint="Shown on the landing page and status check · not enforced">
              <UnitInput
                unit="hours"
                min="1"
                value={settings.review_hours}
                onChange={(e) => handleChange('review_hours', Number(e.target.value))}
              />
            </Field>
          </SettingCard>

          <SettingCard icon={Wallet} title="Currency" tone="violet">
            <Field label="Programme currency" hint="New accounts only · existing ones keep theirs">
              <Input
                value={settings.currency}
                className="font-mono uppercase tracking-widest"
                onChange={(e) => handleChange('currency', e.target.value.toUpperCase())}
              />
            </Field>
          </SettingCard>
        </div>

        {/* Save bar */}
        <div className="sticky bottom-2 z-10 flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900/95 p-3 shadow-xl shadow-black/40 backdrop-blur sm:flex-row sm:items-center sm:justify-between sm:px-4">
          <p className="flex items-center gap-2 text-sm">
            <span className={`h-2 w-2 shrink-0 rounded-full ${dirty ? 'bg-amber-400' : 'bg-emerald-400'}`} />
            <span className={dirty ? 'text-amber-200' : 'text-slate-400'}>{dirty ? 'Unsaved changes' : 'All changes saved'}</span>
          </p>
          <Button type="submit" variant="primary" icon={Save} busy={busy} className="w-full py-2.5 sm:w-auto">
            Update Settings
          </Button>
        </div>
      </form>
    </AdminShell>
  );
}
