'use client';

import { useState } from 'react';
import { Building2, ChevronDown, Download, KeyRound, Loader2, Plus, Pencil, Power } from 'lucide-react';
import { adminApi, getAdminToken } from '@/services/adminApi';
import { API_URL } from '@/services/tenant';
import {
  AdminShell,
  DataTable,
  StatusBadge,
  Button,
  Modal,
  Field,
  Input,
  ImageUploadField,
  toast,
  useAdminData,
  fmtDate,
  fmtDateOnly,
  CardAction,
} from '@/components/admin/AdminShell';
import { MiniGrid, StatusChips, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';
import { ToggleRow } from '@/components/admin/SettingsUI';

const num = (n) => Number(n || 0).toLocaleString('en-IN');

const emptyProvider = {
  name: '',
  slug: '',
  logo_url: '',
  is_active: true,
  // Per-provider aggregator credentials. Left blank, the provider rides the
  // platform-wide account from the API's environment config; filled in, it is
  // integrated on its own account (a standalone lottery vendor, a second
  // aggregator) without touching anything else in the catalog.
  agency_uid: '',
  aes_secret_key: '',
  server_url: '',
  launch_path: '',
  player_prefix: '',
  callback_path: '',
  currency_code: '',
  delayed_settlement: false,
};

function providerToForm(r) {
  return {
    name: r.name,
    slug: r.slug,
    logo_url: r.logo_url || '',
    is_active: r.is_active,
    agency_uid: r.agency_uid || '',
    // Never round-tripped from the API — a blank field leaves the stored key
    // untouched, only a typed value replaces it.
    aes_secret_key: '',
    server_url: r.server_url || '',
    launch_path: r.launch_path || '',
    player_prefix: r.player_prefix || '',
    callback_path: r.callback_path || '',
    currency_code: r.currency_code || '',
    delayed_settlement: !!r.delayed_settlement,
  };
}

/** Provider logo, or its initials when there is none. */
function Logo({ r, size = 'h-9 w-9' }) {
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden rounded-lg bg-indigo-500/10 text-xs font-bold text-indigo-400 ring-1 ring-inset ring-indigo-500/20 ${size}`}>
      {r.logo_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={r.logo_url} alt="" className="h-full w-full object-cover" />
      ) : (
        String(r.name || '?').slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

function IntegrationTags({ r }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <span
        className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${
          r.uses_own_account
            ? 'bg-sky-500/15 text-sky-400 ring-sky-500/30'
            : 'bg-slate-500/15 text-slate-400 ring-slate-500/30'
        }`}
      >
        {r.uses_own_account ? 'Own account' : 'Platform account'}
      </span>
      {r.delayed_settlement && (
        <span className="whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-400 ring-1 ring-amber-500/30">
          Settles later
        </span>
      )}
    </div>
  );
}

export default function AdminProvidersPage() {
  const { data: providers, loading, reload } = useAdminData('/api/v1/admin/providers');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyProvider);
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showCredentials, setShowCredentials] = useState(false);
  const [view, setView] = useState('all');

  const downloadReport = async () => {
    setDownloading(true);
    try {
      const res = await fetch(`${API_URL}/api/v1/admin/reports/providers/export`, {
        headers: { Authorization: `Bearer ${getAdminToken()}` },
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
      link.href = href;
      link.download = `providers-${stamp}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
      toast.success('Download started');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDownloading(false);
    }
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (editing === 'new') {
        await adminApi('/api/v1/admin/providers/create', { method: 'POST', body: JSON.stringify(form) });
        toast.success('Provider created');
      } else {
        await adminApi(`/api/v1/admin/providers/${editing}`, { method: 'PATCH', body: JSON.stringify(form) });
        toast.success('Provider updated');
      }
      setEditing(null);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (p) => {
    try {
      await adminApi(`/api/v1/admin/providers/${p.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !p.is_active }),
      });
      toast.success(p.is_active ? 'Provider disabled — its games are now hidden from players' : 'Provider enabled');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const openEdit = (r) => {
    setForm(providerToForm(r));
    setShowCredentials(r.uses_own_account);
    setEditing(r.id);
  };
  const openCreate = () => {
    setForm(emptyProvider);
    setShowCredentials(false);
    setEditing('new');
  };

  // ---- Chips (client-side; replace the status filter drawer) --------------
  const list = providers ?? [];
  const VIEWS = {
    all: () => true,
    active: (r) => r.is_active,
    inactive: (r) => !r.is_active,
    own: (r) => r.uses_own_account,
    later: (r) => r.delayed_settlement,
  };
  const chips = [
    { key: 'all', label: 'All', count: list.length },
    { key: 'active', label: 'Active', count: list.filter(VIEWS.active).length, dot: 'bg-emerald-400' },
    { key: 'inactive', label: 'Inactive', count: list.filter(VIEWS.inactive).length, dot: 'bg-slate-500' },
    { key: 'own', label: 'Own account', count: list.filter(VIEWS.own).length, dot: 'bg-sky-400' },
    { key: 'later', label: 'Settles later', count: list.filter(VIEWS.later).length, dot: 'bg-amber-400' },
  ];
  const rows = list.filter(VIEWS[view]);
  const totalGames = list.reduce((t, r) => t + Number(r.game_count || 0), 0);

  const columns = [
    {
      key: 'name',
      label: 'Provider',
      render: (r) => (
        <div className="flex min-w-0 items-center gap-3">
          <Logo r={r} />
          <div className="min-w-0">
            <p className="truncate font-medium text-white">{r.name}</p>
            <p className="truncate font-mono text-[11px] text-slate-500">{r.slug}</p>
          </div>
        </div>
      ),
    },
    { key: 'games', label: 'Games', render: (r) => <span className="font-semibold tabular-nums text-slate-200">{r.game_count ?? '—'}</span> },
    { key: 'integration', label: 'Integration', render: (r) => <IntegrationTags r={r} /> },
    { key: 'is_active', label: 'Status', render: (r) => <StatusBadge status={r.is_active ? 'active' : 'inactive'} /> },
    { key: 'created_at', label: 'Added', render: (r) => <span className="whitespace-nowrap text-slate-400">{fmtDate(r.created_at)}</span>, filter: 'date' },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          <Button variant="secondary" size="sm" icon={Pencil} onClick={() => openEdit(r)}>Edit</Button>
          <Button variant="ghost" size="sm" icon={Power} onClick={() => toggleActive(r)}>
            {r.is_active ? 'Disable' : 'Enable'}
          </Button>
        </div>
      ),
    },
  ];

  const mobileCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-center gap-3">
        <Logo r={r} size="h-11 w-11" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-white">{r.name}</p>
          <p className="break-all font-mono text-[11px] text-slate-500">{r.slug}</p>
        </div>
        <StatusBadge status={r.is_active ? 'active' : 'inactive'} />
      </div>
      <div className="mt-2"><IntegrationTags r={r} /></div>
      <MiniGrid
        items={[
          ['Games', r.game_count ?? '—'],
          ['Added', r.created_at ? fmtDateOnly(r.created_at) : '—'],
        ]}
      />
      <div className="mt-3 grid grid-cols-2 gap-2">
        <CardAction icon={Pencil} onClick={() => openEdit(r)}>Edit</CardAction>
        <CardAction icon={Power} tone={r.is_active ? 'danger' : 'success'} onClick={() => toggleActive(r)}>
          {r.is_active ? 'Disable' : 'Enable'}
        </CardAction>
      </div>
    </div>
  );

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const hasKey = editing !== 'new' && providers?.find((p) => p.id === editing)?.has_aes_secret_key;

  const reportButton = (cls = '') => (
    <Button variant="secondary" icon={downloading ? undefined : Download} disabled={downloading} onClick={downloadReport} className={cls}>
      {downloading ? <><Loader2 className="h-4 w-4 animate-spin" /> Preparing…</> : 'Download report'}
    </Button>
  );

  return (
    <AdminShell
      title="Game Providers"
      subtitle="Studios and aggregators whose games are on the site"
      actions={(
        // Header copy from sm up; phones get the grid at the top of the page.
        <div className="hidden gap-2 sm:flex">
          {reportButton()}
          <Button icon={Plus} onClick={openCreate}>Add provider</Button>
        </div>
      )}
    >
      <div className="space-y-3 sm:space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:hidden">
          {reportButton('py-2.5')}
          <Button icon={Plus} className="py-2.5" onClick={openCreate}>Add provider</Button>
        </div>

        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Providers', value: num(list.length) },
            { label: 'Active', value: num(chips[1].count), tone: 'text-emerald-400' },
            { label: 'Inactive', value: num(chips[2].count), tone: chips[2].count ? 'text-slate-400' : undefined },
            { label: 'Games', value: num(totalGames), tone: 'text-indigo-300' },
            { label: 'Own account', value: num(chips[3].count), tone: 'text-sky-300' },
            { label: 'Settles later', value: num(chips[4].count), tone: 'text-amber-300' },
          ]}
        />

        {!loading && list.length === 0 ? (
          <TabEmpty
            icon={Building2}
            title="No providers yet"
            action={<Button icon={Plus} onClick={openCreate}>Add provider</Button>}
          />
        ) : (
          <DataTable
            stickyHeader
            columns={columns}
            rows={rows}
            mobileCard={mobileCard}
            loading={loading}
            searchable
            searchKeys={['name', 'slug']}
            searchPlaceholder="Search providers…"
            toolbar={<StatusChips items={chips} value={view} onChange={setView} />}
            noun="provider"
            emptyIcon={Building2}
            emptyMessage="No providers match"
          />
        )}
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add provider' : 'Edit provider'}
        footer={(
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button form="provider-form" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        )}
      >
        <form id="provider-form" onSubmit={save} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input value={form.name} onChange={set('name')} required />
            </Field>
            <Field label="Slug">
              <Input value={form.slug} onChange={set('slug')} className="font-mono" required />
            </Field>
          </div>
          <ImageUploadField
            label="Logo"
            value={form.logo_url}
            onChange={(url) => setForm({ ...form, logo_url: url })}
            placeholder="https://…"
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <ToggleRow
              checked={form.is_active}
              onChange={(v) => setForm({ ...form, is_active: v })}
              label="Enabled"
              hint="Off hides all its games"
            />
            <ToggleRow
              checked={form.delayed_settlement}
              onChange={(v) => setForm({ ...form, delayed_settlement: v })}
              label="Settles after the event"
              hint="Sportsbook / lottery · stakes stay Pending"
            />
          </div>

          {/* --- Own aggregator account (optional) --- */}
          <div className={`rounded-lg border ${showCredentials ? 'border-sky-500/30 bg-sky-500/[0.04]' : 'border-slate-800 bg-slate-950/50'}`}>
            <button
              type="button"
              onClick={() => setShowCredentials((v) => !v)}
              className="flex w-full items-center gap-3 px-3 py-3 text-left sm:px-4"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sky-500/10 text-sky-400 ring-1 ring-inset ring-sky-500/20">
                <KeyRound className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-white">Own aggregator account</span>
                <span className="block text-[11px] text-slate-500">Optional · blank uses the platform account</span>
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-slate-500 transition-transform ${showCredentials ? 'rotate-180' : ''}`} />
            </button>

            {showCredentials && (
              <div className="grid gap-3 border-t border-slate-800 px-3 py-4 sm:grid-cols-2 sm:px-4">
                <Field label="Agency UID">
                  <Input value={form.agency_uid} onChange={set('agency_uid')} placeholder="Provided by the vendor" />
                </Field>
                <Field label={hasKey ? 'AES secret key (set — type to replace)' : 'AES secret key'}>
                  <Input
                    type="password"
                    autoComplete="off"
                    value={form.aes_secret_key}
                    onChange={set('aes_secret_key')}
                    placeholder="Blank keeps the current key"
                  />
                </Field>
                <Field label="Server URL" className="sm:col-span-2">
                  <Input value={form.server_url} onChange={set('server_url')} placeholder="https://api.vendor.com" />
                </Field>
                <Field label="Launch path">
                  <Input value={form.launch_path} onChange={set('launch_path')} placeholder="/game/v1" />
                </Field>
                <Field label="Callback path">
                  <Input value={form.callback_path} onChange={set('callback_path')} placeholder="/api/v1/games/callback" />
                </Field>
                <Field label="Player prefix">
                  <Input value={form.player_prefix} onChange={set('player_prefix')} placeholder="LOTTO_" />
                </Field>
                <Field label="Currency">
                  <Input value={form.currency_code} onChange={set('currency_code')} placeholder="INR" />
                </Field>
                <p className="text-[11px] text-slate-500 sm:col-span-2">Blank fields fall back to the platform configuration.</p>
              </div>
            )}
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
