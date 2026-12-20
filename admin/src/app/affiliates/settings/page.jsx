'use client';

import { useEffect, useState } from 'react';
import {
  AdminShell,
  Button,
  ErrorState,
  Field,
  Select,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import {
  Calculator, Clock, DollarSign, LayoutDashboard, Loader2, Network, Percent, Save, ShieldAlert, Trophy,
} from 'lucide-react';
import { SummaryStrip } from '@/components/admin/DetailUI';
import NgrDeductions from './_components/NgrDeductions';
import PortalSettings from './_components/PortalSettings';
import { SettingCard, ToggleRow, UnitInput } from '@/components/admin/SettingsUI';

// Section jump links (phone: grid, desktop: one row).
const SECTIONS = [
  { id: 'commission', label: 'Commission', icon: Percent },
  { id: 'tracking', label: 'Tracking', icon: Clock },
  { id: 'network', label: 'Network', icon: Network },
  { id: 'payout', label: 'Payout', icon: DollarSign },
  { id: 'fraud', label: 'Fraud', icon: ShieldAlert },
  { id: 'ngr', label: 'NGR', icon: Calculator },
  { id: 'portal', label: 'Portal', icon: LayoutDashboard },
  { id: 'tiers', label: 'Tiers', icon: Trophy },
];

const CYCLE_LABEL = { weekly: 'Weekly', monthly: 'Monthly', on_demand: 'On-demand' };
const TYPE_LABEL = { revenue_share: 'Revenue share', cpa: 'CPA', hybrid: 'Hybrid' };
const num = (n) => Number(n || 0).toLocaleString('en-IN');

/**
 * Programme-wide defaults.
 *
 * Stored as one JSON row in `platform_settings`, which is why this whole screen
 * is a single GET and a single PUT. Every rate here is what an affiliate
 * inherits when their own override is left at zero.
 */
export default function GlobalSettingsPage() {
  const { data, loading, error, reload } = useAdminData(
    '/api/v1/admin/affiliates/settings',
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
      await adminApi('/api/v1/admin/affiliates/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      toast.success('Global settings updated');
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
      <AdminShell title="Global Settings">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  if (!settings) {
    return (
      <AdminShell title="Global Settings">
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
        </div>
      </AdminShell>
    );
  }

  // Display only: the Save button works the same either way.
  const dirty = Boolean(data) && JSON.stringify(settings) !== JSON.stringify(data);
  const numberProps = (key, extra = {}) => ({
    value: settings[key],
    onChange: (e) => handleChange(key, Number(e.target.value)),
    ...extra,
  });

  return (
    <AdminShell
      title="Global Settings"
      subtitle="Default rules, tracking and payout limits for the whole affiliate programme"
    >
      <form onSubmit={handleSave} className="space-y-3 sm:space-y-4">
        {/* Current programme at a glance */}
        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Default deal', value: TYPE_LABEL[settings.default_commission_type] || settings.default_commission_type || '—' },
            { label: 'Rev share', value: `${num(settings.default_commission_rate)}%`, tone: 'text-emerald-400' },
            { label: 'CPA', value: `₹${num(settings.default_cpa_amount)}`, tone: 'text-emerald-400' },
            { label: 'Min payout', value: `₹${num(settings.min_payout_threshold)}`, tone: 'text-indigo-300' },
            { label: 'Payout cycle', value: CYCLE_LABEL[settings.payout_cycle] || settings.payout_cycle || '—' },
            { label: 'Auto-approve', value: settings.auto_approve_days ? `${num(settings.auto_approve_days)} days` : 'Off', tone: settings.auto_approve_days ? 'text-amber-300' : undefined },
          ]}
        />

        {/* Jump to a section */}
        <nav className="grid grid-cols-4 gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-2 lg:grid-cols-8">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <a
              key={id}
              href={`#${id}`}
              className="flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg bg-slate-950 px-1 py-2 text-[11px] font-semibold text-slate-400 ring-1 ring-inset ring-slate-800 transition hover:bg-indigo-500/10 hover:text-white hover:ring-indigo-500/50 lg:flex-row lg:gap-2 lg:px-3 lg:py-2.5 lg:text-sm"
            >
              <Icon className="h-4 w-4 shrink-0 text-indigo-400" />
              <span className="truncate">{label}</span>
            </a>
          ))}
        </nav>

        {/* Commission defaults */}
        <SettingCard id="commission" icon={Percent} title="Commission defaults" tone="emerald">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Default commission type">
              <Select
                value={settings.default_commission_type}
                onChange={(e) => handleChange('default_commission_type', e.target.value)}
              >
                <option value="revenue_share">Revenue Share</option>
                <option value="cpa">CPA (Cost Per Action)</option>
                <option value="hybrid">Hybrid</option>
              </Select>
            </Field>
            <Field label="Rev share">
              <UnitInput unit="%" {...numberProps('default_commission_rate')} />
            </Field>
            <Field label="CPA amount">
              <UnitInput unit="₹" {...numberProps('default_cpa_amount')} />
            </Field>
          </div>

          {/* Qualification rule, grouped so it reads as one condition */}
          <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/40 p-3 sm:p-4">
            <p className="mb-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Player qualification</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Minimum deposit">
                <UnitInput
                  unit="₹"
                  min="0"
                  value={settings.default_min_deposit ?? 4000}
                  onChange={(e) => handleChange('default_min_deposit', Number(e.target.value))}
                />
              </Field>
              <Field label="Within first" hint="0 = no limit">
                <UnitInput
                  unit="deposits"
                 
                  min="0"
                  step="1"
                  value={settings.default_min_redeposits ?? 5}
                  onChange={(e) => handleChange('default_min_redeposits', Number(e.target.value))}
                />
              </Field>
              <Field label="Qualification period">
                <UnitInput
                  unit="days"
                  min="0"
                  step="1"
                  value={settings.default_qualification_period_days ?? 15}
                  onChange={(e) => handleChange('default_qualification_period_days', Number(e.target.value))}
                />
              </Field>
            </div>
          </div>
        </SettingCard>

        {/* Tracking + Network: equal-height pair */}
        <div className="grid grid-cols-1 gap-3 sm:gap-4 xl:grid-cols-2">
          <SettingCard id="tracking" icon={Clock} title="Attribution & tracking" tone="sky">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Cookie window" hint="Click → signup credit">
                <UnitInput unit="days" {...numberProps('cookie_window_days')} />
              </Field>
              <Field label="Click retention" hint="Unconverted clicks purged">
                <UnitInput unit="days" {...numberProps('click_retention_days', { min: '30' })} />
              </Field>
            </div>
          </SettingCard>

          <SettingCard id="network" icon={Network} title="Network overrides" tone="violet">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Default override rate" hint="Paid to the parent from the sub's cut">
                <UnitInput unit="%" {...numberProps('default_override_rate', { min: '0', max: '100', step: '0.5' })} />
              </Field>
              <Field label="Maximum network depth" hint="Levels up the tree">
                <UnitInput unit="levels" {...numberProps('max_override_depth', { min: '1', max: '10' })} />
              </Field>
            </div>
            <div className="mt-auto pt-4">
              <ToggleRow
                checked={Boolean(settings.deduct_bonus_from_ngr)}
                onChange={(v) => handleChange('deduct_bonus_from_ngr', v)}
                label="Deduct bonus costs (legacy GGR basis only)"
              />
            </div>
          </SettingCard>
        </div>

        {/* Payout + Fraud: equal-height pair */}
        <div className="grid grid-cols-1 gap-3 sm:gap-4 xl:grid-cols-2">
          <SettingCard id="payout" icon={DollarSign} title="Payout rules" tone="emerald">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Min payout threshold">
                <UnitInput unit="₹" {...numberProps('min_payout_threshold')} />
              </Field>
              <Field label="Allowed payout cycle">
                <Select
                  value={settings.payout_cycle}
                  onChange={(e) => handleChange('payout_cycle', e.target.value)}
                >
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="on_demand">On-Demand (Anytime)</option>
                </Select>
              </Field>
              <Field label="Auto-approve after" hint="0 = approve by hand">
                <UnitInput unit="days" {...numberProps('auto_approve_days', { min: '0' })} />
              </Field>
              <Field label="Min first deposit for CPA">
                <UnitInput unit="₹" {...numberProps('cpa_min_deposit', { min: '0' })} />
              </Field>
            </div>
          </SettingCard>

          <SettingCard id="fraud" icon={ShieldAlert} title="Fraud & security controls" tone="amber" className="border-l-4 border-l-amber-500">
            <Field label="Max referrals per IP">
              <UnitInput unit="signups" {...numberProps('fraud_max_referrals_per_ip')} />
            </Field>
            <div className="mt-auto grid grid-cols-1 gap-2 pt-4">
              <ToggleRow
                checked={Boolean(settings.fraud_block_disposable_emails)}
                onChange={(v) => handleChange('fraud_block_disposable_emails', v)}
                label="Flag disposable email domains"
                hint="Flag only — signups are never blocked."
              />
              <ToggleRow
                checked={Boolean(settings.fraud_flag_self_referral)}
                onChange={(v) => handleChange('fraud_flag_self_referral', v)}
                label="Flag self-referrals"
              />
            </div>
          </SettingCard>
        </div>

        {/* How revenue share is calculated, and the rates it deducts */}
        <NgrDeductions settings={settings} onChange={handleChange} />

        {/* Partner portal extensions: features and tier ladder */}
        <PortalSettings settings={settings} onChange={handleChange} />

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
