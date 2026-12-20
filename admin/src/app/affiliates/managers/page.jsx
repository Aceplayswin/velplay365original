'use client';

// Affiliate managers: create a login (ID + password) for the affiliate-manager
// panel, then choose which affiliates that person can see. An affiliate has at
// most one manager, so the picker shows who holds each one and saving moves it.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Check,
  Copy,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCog,
  Users,
  Wand2,
} from 'lucide-react';
import {
  AdminShell,
  Button,
  DataTable,
  ErrorState,
  Field,
  Input,
  Modal,
  Select,
  StatusBadge,
  confirmDialog,
  fmtDate,
  inr,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';
import { canDo } from '@/components/admin/access';
import { adminApi } from '@/services/adminApi';
import { MiniGrid, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';
import { AFFILIATE_MANAGER_URL } from '@/services/tenant';
import { WinLoss } from '../_components/affiliateColumns';
import { useDateRange } from './_components/dateRange';

const BASE = '/api/v1/admin/affiliate-managers';
const MODULE = 'affiliate_managers';
const BLANK = {
  name: '', loginId: '', password: '', email: '', phone: '',
  commissionModel: 'none', commissionRate: '0',
};

// No 0/O or 1/l/I: this password gets read out or retyped by a person.
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generatePassword(length = 12) {
  const values = crypto.getRandomValues(new Uint32Array(length));
  return Array.from(values, (v) => PASSWORD_ALPHABET[v % PASSWORD_ALPHABET.length]).join('');
}

const fmtCount = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';

const STATUS_DOT = { active: 'bg-emerald-400', suspended: 'bg-rose-500' };

/** Avatar with initials and a status light, name and login ID. */
function ManagerIdentity({ r, link = true }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="relative shrink-0">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-700 text-xs font-bold uppercase text-white">
          {initialsOf(r.name)}
        </span>
        <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-slate-900 ${STATUS_DOT[r.status] || 'bg-slate-500'}`} />
      </span>
      <div className="min-w-0">
        {link ? (
          <Link href={`/affiliates/managers/${r.id}`} className="block truncate font-medium text-white hover:text-indigo-300">
            {r.name}
          </Link>
        ) : (
          <p className="truncate font-medium text-white">{r.name}</p>
        )}
        <p className="truncate font-mono text-xs text-slate-500">{r.login_id}</p>
      </div>
    </div>
  );
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Copied');
  } catch {
    // Clipboard needs https or localhost. The text stays on screen to select.
    toast.error('Could not copy. Select the text and copy it by hand.');
  }
}

function PasswordInput({ value, onChange, placeholder = 'At least 8 characters', autoFocus }) {
  return (
    <div className="flex gap-2">
      <div className="relative flex-1">
        <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
        {/* Plain text on purpose: staff need to read it to pass it on. */}
        <Input
          type="text"
          required
          minLength={8}
          className="pl-9 font-mono"
          value={value}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      <Button type="button" variant="secondary" icon={Wand2} onClick={() => onChange(generatePassword())}>
        Generate
      </Button>
    </div>
  );
}

/** Create a manager, or edit one when `row` is set. */
function ManagerFormModal({ row, onClose, onSaved }) {
  const isNew = !row;
  const [form, setForm] = useState(() =>
    isNew
      ? BLANK
      : {
          ...BLANK,
          name: row.name,
          loginId: row.login_id,
          email: row.email ?? '',
          phone: row.phone ?? '',
          commissionModel: row.commission_model ?? 'none',
          commissionRate: row.commission_rate ?? '0',
        },
  );
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const profile = {
        name: form.name,
        email: form.email,
        phone: form.phone,
        commissionModel: form.commissionModel,
        commissionRate: Number(form.commissionRate),
      };
      const saved = isNew
        ? await adminApi(BASE, {
            method: 'POST',
            body: JSON.stringify({ ...profile, loginId: form.loginId, password: form.password }),
          })
        : await adminApi(`${BASE}/${row.id}`, { method: 'PATCH', body: JSON.stringify(profile) });
      onSaved(saved, form.password);
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title={isNew ? 'New affiliate manager' : `Edit ${row.name}`}
      subtitle={isNew ? 'They sign in to the affiliate-manager panel with this ID and password.' : undefined}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button form="manager-form" type="submit" busy={busy}>
            {isNew ? 'Create login' : 'Save'}
          </Button>
        </>
      }
    >
      <form id="manager-form" onSubmit={submit} className="space-y-4">
        <Field label="Full name" required>
          <Input required autoFocus maxLength={100} value={form.name} onChange={set('name')} placeholder="Ravi Sharma" />
        </Field>
        {isNew ? (
          <>
            <Field label="Login ID" required hint="3 to 100 characters: letters, numbers and . _ @ + -">
              <Input
                required
                minLength={3}
                maxLength={100}
                value={form.loginId}
                onChange={set('loginId')}
                placeholder="ravi.sharma"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field label="Password" required>
              <PasswordInput
                value={form.password}
                onChange={(password) => setForm((f) => ({ ...f, password }))}
              />
            </Field>
          </>
        ) : (
          <Field label="Login ID" hint="The login ID cannot be changed. Create a new manager for a new ID.">
            <Input value={form.loginId} disabled />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email">
            <Input type="email" value={form.email} onChange={set('email')} placeholder="Optional" />
          </Field>
          <Field label="Phone">
            <Input maxLength={20} value={form.phone} onChange={set('phone')} placeholder="Optional" />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Manager commission model" hint="Separate from each affiliate's own commission deal and ledger.">
            <Select value={form.commissionModel} onChange={set('commissionModel')}>
              <option value="none">No manager commission</option>
              <option value="affiliate_commission_percentage">% of affiliate commission</option>
            </Select>
          </Field>
          <Field label="Manager commission rate (%)">
            <Input
              type="number"
              min="0"
              max="100"
              step="0.01"
              disabled={form.commissionModel === 'none'}
              value={form.commissionModel === 'none' ? '0' : form.commissionRate}
              onChange={set('commissionRate')}
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

function PasswordModal({ row, onClose, onSaved }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(`${BASE}/${row.id}/password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      onSaved(row, password);
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title={`Reset password for ${row.name}`}
      subtitle="They are signed out straight away and need the new password to get back in."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button form="manager-password-form" type="submit" busy={busy}>Reset password</Button>
        </>
      }
    >
      <form id="manager-password-form" onSubmit={submit}>
        <Field label="New password" required>
          <PasswordInput value={password} onChange={setPassword} autoFocus />
        </Field>
      </form>
    </Modal>
  );
}

/** The one time the password is on screen. It is stored hashed, so it cannot be shown later. */
function CredentialsModal({ credentials, onClose, onAssign }) {
  const { manager, password, isNew } = credentials;
  const rows = [
    AFFILIATE_MANAGER_URL && ['Panel address', AFFILIATE_MANAGER_URL],
    ['Login ID', manager.login_id],
    ['Password', password],
  ].filter(Boolean);
  const asText = rows.map(([label, value]) => `${label}: ${value}`).join('\n');

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title={isNew ? 'Login created' : 'Password reset'}
      subtitle={`Send these to ${manager.name}. The password cannot be shown again.`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Done</Button>
          {onAssign && (
            <Button icon={Users} onClick={onAssign}>Assign affiliates</Button>
          )}
        </>
      }
    >
      <dl className="divide-y divide-slate-800 rounded-lg border border-slate-800">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="shrink-0 text-xs text-slate-400">{label}</dt>
            <dd className="min-w-0 break-all text-right font-mono text-sm text-white">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 flex justify-end">
        <Button variant="secondary" size="sm" icon={Copy} onClick={() => copyText(asText)}>
          Copy all
        </Button>
      </div>
    </Modal>
  );
}

function AssignModal({ row, onClose, onSaved }) {
  const { data, loading, error, reload } = useAdminData(`${BASE}/assignable`);
  const [selected, setSelected] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const [view, setView] = useState('all'); // all | selected | unassigned | other
  const [busy, setBusy] = useState(false);

  const records = useMemo(() => data?.records ?? [], [data]);

  useEffect(() => {
    setSelected(new Set(records.filter((r) => r.manager_id === row.id).map((r) => r.id)));
  }, [records, row.id]);

  const inView = (r, v) => ({
    all: true,
    selected: selected.has(r.id),
    unassigned: !r.manager_id,
    other: !!r.manager_id && r.manager_id !== row.id,
  }[v]);

  const shown = useMemo(() => {
    const term = query.trim().toLowerCase();
    return records.filter((r) => inView(r, view) && (!term
      || [r.name, r.code, r.company, r.manager_name].some((v) => v && v.toLowerCase().includes(term))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, query, view, selected, row.id]);

  const VIEWS = [
    ['all', 'All'],
    ['selected', 'Selected'],
    ['unassigned', 'Unassigned'],
    ['other', 'With another manager'],
  ].map(([id, label]) => [id, label, records.filter((r) => inView(r, id)).length]);

  const moving = records.filter((r) => selected.has(r.id) && r.manager_id && r.manager_id !== row.id).length;
  const allShownSelected = shown.length > 0 && shown.every((r) => selected.has(r.id));

  const toggle = (id) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleShown = () =>
    setSelected((current) => {
      const next = new Set(current);
      shown.forEach((r) => (allShownSelected ? next.delete(r.id) : next.add(r.id)));
      return next;
    });

  const save = async () => {
    setBusy(true);
    try {
      const result = await adminApi(`${BASE}/${row.id}/affiliates`, {
        method: 'PUT',
        body: JSON.stringify({ affiliateIds: [...selected] }),
      });
      onSaved(result);
    } catch (err) {
      toast.error(err.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      size="lg"
      onClose={onClose}
      title={`Assign affiliates to ${row.name}`}
      subtitle="They will see only the affiliates ticked here."
      footer={
        <>
          <div className="mr-auto flex flex-wrap items-center gap-1.5 self-center text-xs">
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/10 px-2.5 py-1 font-semibold text-indigo-300 ring-1 ring-inset ring-indigo-500/20">
              <Check className="h-3 w-3" /> {selected.size} selected
            </span>
            {moving > 0 && (
              <span className="rounded-full bg-amber-500/10 px-2.5 py-1 font-semibold text-amber-300 ring-1 ring-inset ring-amber-500/20">
                {moving} moving
              </span>
            )}
          </div>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} disabled={loading || !!error} onClick={save}>Save assignments</Button>
        </>
      }
    >
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : (
        <>
          {/* Search and filters stay in view while the list scrolls */}
          <div className="sticky -top-px z-10 -mx-1 mb-3 space-y-2.5 bg-slate-900 px-1 pb-2 pt-px">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                className="pl-9"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, code, company or manager…"
              />
            </div>
            <div className="flex items-center gap-2">
              <div className="scrollbar-hide flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
                {VIEWS.map(([id, label, count]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setView(id)}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset transition ${
                      view === id
                        ? 'bg-indigo-600 text-white ring-indigo-500'
                        : 'bg-slate-950 text-slate-400 ring-slate-700 hover:text-slate-200'
                    }`}
                  >
                    {label}
                    <span className={`tabular-nums ${view === id ? 'text-indigo-200' : 'text-slate-500'}`}>{count}</span>
                  </button>
                ))}
              </div>
              {shown.length > 0 && (
                <button
                  type="button"
                  onClick={toggleShown}
                  className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-400 transition hover:bg-indigo-500/10 hover:text-indigo-300"
                >
                  {allShownSelected ? 'Clear' : 'Select'} all {shown.length}
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <p className="py-10 text-center text-sm text-slate-400">Loading affiliates…</p>
          ) : records.length === 0 ? (
            <p className="rounded-xl border border-slate-800 bg-slate-950/40 py-10 text-center text-sm text-slate-400">
              There are no approved affiliates to assign yet.
            </p>
          ) : shown.length === 0 ? (
            <p className="rounded-xl border border-slate-800 bg-slate-950/40 py-10 text-center text-sm text-slate-400">
              No affiliates match this search or filter.
            </p>
          ) : (
            <ul className="divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800">
              {shown.map((r) => {
                const checked = selected.has(r.id);
                const heldElsewhere = r.manager_id && r.manager_id !== row.id;
                return (
                  <li key={r.id}>
                    <label
                      className={`flex cursor-pointer items-center gap-3 border-l-2 px-3 py-2.5 transition-colors ${
                        checked ? 'border-indigo-500 bg-indigo-500/[0.07]' : 'border-transparent hover:bg-slate-800/40'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggle(r.id)}
                        className="h-4 w-4 shrink-0 accent-indigo-500"
                      />
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold uppercase ${
                        checked ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300'}`}
                      >
                        {initialsOf(r.name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-white">{r.name}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-500">
                          <span className="font-mono">{r.code}</span>
                          {r.company && <span className="truncate">· {r.company}</span>}
                          <span className="rounded bg-orange-500/10 px-1.5 text-[10px] font-semibold text-orange-300">{r.tier_label}</span>
                          {heldElsewhere && (
                            <span className={`rounded px-1.5 text-[10px] font-semibold sm:hidden ${checked ? 'bg-amber-500/15 text-amber-300' : 'bg-slate-800 text-slate-400'}`}>
                              {checked ? `Moves from ${r.manager_name}` : `With ${r.manager_name}`}
                            </span>
                          )}
                        </span>
                      </span>
                      {heldElsewhere && (
                        <span className={`hidden shrink-0 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset sm:inline ${
                          checked ? 'bg-amber-500/10 text-amber-300 ring-amber-500/30' : 'bg-slate-800/60 text-slate-400 ring-slate-700'}`}
                        >
                          {checked ? `Moves from ${r.manager_name}` : `With ${r.manager_name}`}
                        </span>
                      )}
                      <span className="shrink-0"><StatusBadge status={r.status} /></span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Modal>
  );
}

export default function AffiliateManagersPage() {
  const router = useRouter();
  // The totals cover this range. Both ends default to today.
  const dates = useDateRange();
  const { data, loading, error, reload } = useAdminData(`${BASE}?${dates.query}`, [dates.query]);
  const { data: access } = useAdminData('/api/v1/admin/access/me');

  const [editing, setEditing] = useState(null); // null | 'new' | row
  const [passwordRow, setPasswordRow] = useState(null);
  const [assignRow, setAssignRow] = useState(null);
  const [credentials, setCredentials] = useState(null);

  const may = (permission) => canDo(access, MODULE, permission);

  const toggleStatus = async (row) => {
    const suspending = row.status === 'active';
    const ok = await confirmDialog({
      title: `${suspending ? 'Suspend' : 'Reactivate'} ${row.name}?`,
      text: suspending
        ? 'They are signed out straight away and cannot sign in. Their assignments are kept.'
        : 'They can sign in again with their existing password.',
      confirmText: suspending ? 'Suspend' : 'Reactivate',
      danger: suspending,
    });
    if (!ok) return;
    try {
      await adminApi(`${BASE}/${row.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: suspending ? 'suspended' : 'active' }),
      });
      toast.success(suspending ? 'Manager suspended' : 'Manager reactivated');
      reload();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const remove = async (row) => {
    const ok = await confirmDialog({
      title: `Delete ${row.name}?`,
      text: `This removes the login "${row.login_id}". `
        + `${row.assigned_count} assigned affiliate${row.assigned_count === 1 ? '' : 's'} `
        + 'stay in the programme and become unassigned.',
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await adminApi(`${BASE}/${row.id}`, { method: 'DELETE' });
      toast.success('Manager deleted');
      reload();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const columns = [
    {
      key: 'name',
      sticky: true, // pinned left while the table scrolls sideways
      label: 'Manager',
      render: (r) => <ManagerIdentity r={r} />,
    },
    {
      key: 'email',
      label: 'Contact',
      render: (r) =>
        r.email || r.phone ? (
          <div className="text-slate-300">
            {r.email && <p>{r.email}</p>}
            {r.phone && <p className="text-xs text-slate-500">{r.phone}</p>}
          </div>
        ) : (
          <span className="text-slate-500">—</span>
        ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'assigned_count',
      label: 'Affiliates',
      render: (r) => (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-2.5 py-0.5 text-xs font-semibold text-indigo-300 ring-1 ring-inset ring-indigo-500/20">
          <Users className="h-3 w-3" />{r.assigned_count}
        </span>
      ),
    },
    // Totals across every affiliate assigned to this manager, for the chosen dates.
    {
      key: 'clicks',
      label: 'Clicks',
      sortValue: (r) => r.totals?.clicks ?? 0,
      render: (r) => <span className="font-semibold text-white">{fmtCount(r.totals?.clicks)}</span>,
    },
    {
      key: 'signups',
      label: 'Signups / FTDs',
      sortValue: (r) => r.totals?.signups ?? 0,
      render: (r) => (
        <span className="font-semibold text-white">
          {fmtCount(r.totals?.signups)}
          <span className="text-slate-500"> / {fmtCount(r.totals?.ftds)}</span>
        </span>
      ),
    },
    {
      key: 'deposits',
      label: 'Deposits',
      sortValue: (r) => r.totals?.deposits ?? 0,
      render: (r) => <span className="font-semibold text-white">{inr(r.totals?.deposits)}</span>,
    },
    {
      // Money added to players' wallets from Users > Adjust. Deductions are left out.
      key: 'bonus',
      label: 'Bonus',
      sortValue: (r) => r.totals?.bonus ?? 0,
      render: (r) => <span className="font-semibold text-white">{inr(r.totals?.bonus)}</span>,
    },
    {
      key: 'withdrawals',
      label: 'Withdrawals',
      sortValue: (r) => r.totals?.withdrawals ?? 0,
      render: (r) => <span className="font-semibold text-white">{inr(r.totals?.withdrawals)}</span>,
    },
    {
      key: 'stake',
      label: 'Stake',
      title: 'Total staked on settled bets',
      sortValue: (r) => r.totals?.stake ?? 0,
      render: (r) => <span className="font-semibold text-white">{inr(r.totals?.stake)}</span>,
    },
    {
      key: 'win_loss',
      label: 'Win/Loss',
      title: 'Stake minus winnings on settled bets. Positive (green) means players lost, which is what revenue share is paid on.',
      sortValue: (r) => r.totals?.win_loss ?? 0,
      render: (r) => <WinLoss value={r.totals?.win_loss} />,
    },
    {
      key: 'affiliate_commission',
      label: 'Affiliate commission',
      title: 'Combined commission earned by assigned affiliates; this is not manager commission.',
      sortValue: (r) => r.totals?.affiliate_commission ?? 0,
      render: (r) => <span className="font-semibold text-slate-300">{inr(r.totals?.affiliate_commission)}</span>,
    },
    {
      key: 'manager_commission',
      label: 'Manager commission',
      title: 'Manager-only commission calculated with the manager commission model.',
      sortValue: (r) => r.totals?.manager_commission ?? 0,
      render: (r) => (
        <div>
          <span className="font-semibold text-emerald-400">{inr(r.totals?.manager_commission)}</span>
          <p className="text-xs text-slate-500">
            {r.commission_model === 'none' ? 'Not enabled' : `${r.commission_rate}% of affiliate commission`}
          </p>
        </div>
      ),
    },
    { key: 'last_login_at', label: 'Last login', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.last_login_at)}</span> },
    { key: 'created_at', label: 'Created', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.created_at)}</span> },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          {may('edit') && (
            <>
              <Button variant="secondary" size="sm" icon={Users} onClick={() => setAssignRow(r)}>
                Assign
              </Button>
              <Button variant="ghost" size="sm" icon={Pencil} title="Edit details" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)} />
              <Button variant="ghost" size="sm" icon={KeyRound} onClick={() => setPasswordRow(r)}>
                Password
              </Button>
              <Button variant="ghost" size="sm" onClick={() => toggleStatus(r)}>
                {r.status === 'active' ? 'Suspend' : 'Reactivate'}
              </Button>
            </>
          )}
          {may('delete') && (
            <Button
              variant="ghost"
              size="sm"
              icon={Trash2}
              title="Delete"
              aria-label={`Delete ${r.name}`}
              className="text-slate-400 hover:text-rose-400"
              onClick={() => remove(r)}
            />
          )}
        </div>
      ),
    },
  ];

  // Phones: one card per manager instead of a 15-column table.
  const mobileCard = (r) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <ManagerIdentity r={r} link={false} />
        <StatusBadge status={r.status} />
      </div>
      <MiniGrid
        cols="grid-cols-3"
        items={[
          ['Affiliates', fmtCount(r.assigned_count)],
          ['Clicks', fmtCount(r.totals?.clicks)],
          ['Signups / FTDs', `${fmtCount(r.totals?.signups)} / ${fmtCount(r.totals?.ftds)}`],
          ['Deposits', inr(r.totals?.deposits)],
          ['Win/Loss', <WinLoss key="wl" value={r.totals?.win_loss} />],
          ['Mgr commission', <span key="mc" className="text-emerald-400">{inr(r.totals?.manager_commission)}</span>],
        ]}
      />
      {(r.email || r.phone) && (
        <p className="mt-2 truncate text-[11px] text-slate-500">{[r.email, r.phone].filter(Boolean).join(' · ')}</p>
      )}
      {(may('edit') || may('delete')) && (
        <div className="mt-3 space-y-1.5">
          {may('edit') && (
            <div className="grid grid-cols-2 gap-1.5">
              <Button variant="secondary" size="sm" icon={Users} className="py-2" onClick={() => setAssignRow(r)}>Assign</Button>
              <Button variant="secondary" size="sm" icon={KeyRound} className="py-2" onClick={() => setPasswordRow(r)}>Password</Button>
            </div>
          )}
          <div className="flex gap-1.5">
            {may('edit') && (
              <>
                <Button variant="secondary" size="sm" icon={Pencil} className="py-2" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)} />
                <Button variant="secondary" size="sm" className="flex-1 py-2" onClick={() => toggleStatus(r)}>
                  {r.status === 'active' ? 'Suspend' : 'Reactivate'}
                </Button>
              </>
            )}
            {may('delete') && (
              <Button variant="secondary" size="sm" icon={Trash2} className="py-2 text-slate-400 hover:text-rose-400 max-sm:ml-auto" aria-label={`Delete ${r.name}`} onClick={() => remove(r)} />
            )}
          </div>
        </div>
      )}
    </>
  );

  if (error) {
    return (
      <AdminShell title="Affiliate Managers" subtitle="Logins for the affiliate-manager panel">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  const unassigned = data?.unassigned_affiliates ?? 0;
  const records = data?.records ?? [];
  const sum = (k) => records.reduce((t, r) => t + Number(r.totals?.[k] || 0), 0);
  const summary = [
    { label: 'Managers', value: fmtCount(records.length) },
    { label: 'Active', value: fmtCount(records.filter((r) => r.status === 'active').length), tone: 'text-emerald-400' },
    { label: 'Assigned affiliates', value: fmtCount(records.reduce((t, r) => t + Number(r.assigned_count || 0), 0)) },
    { label: 'Unassigned', value: fmtCount(unassigned), tone: unassigned ? 'text-amber-400' : undefined },
    { label: 'Deposits', value: inr(sum('deposits')) },
    { label: 'Manager commission', value: inr(sum('manager_commission')), tone: 'text-emerald-400' },
  ];

  return (
    <AdminShell
      title="Affiliate Managers"
      subtitle="Logins for the affiliate-manager panel"
      actions={
        may('create') && (
          <Button icon={Plus} onClick={() => setEditing('new')}>New manager</Button>
        )
      }
    >
      <div className="space-y-3 sm:space-y-4">
      {data && <SummaryStrip cells={summary} cols="sm:grid-cols-3 xl:grid-cols-6" />}

      {data && records.length === 0 ? (
        <TabEmpty
          icon={UserCog}
          title="No affiliate managers yet"
          hint="Create a login, then choose which affiliates that person can see."
          action={may('create') && <Button icon={Plus} onClick={() => setEditing('new')}>Create manager</Button>}
        />
      ) : (
      <DataTable
        stickyHeader
        columns={columns}
        rows={records}
        loading={loading}
        mobileCard={mobileCard}
        onRowClick={(r) => router.push(`/affiliates/managers/${r.id}`)}
        toolbar={dates.bar}
        searchable
        searchKeys={['name', 'login_id', 'email', 'phone']}
        searchPlaceholder="Search by name, login ID, email…"
        noun="manager"
        emptyIcon={UserCog}
        emptyMessage="No affiliate managers yet"
        emptyHint="Create a login, then choose which affiliates that person can see."
      />
      )}
      </div>

      {editing && (
        <ManagerFormModal
          row={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(manager, password) => {
            const isNew = editing === 'new';
            setEditing(null);
            reload();
            if (isNew) setCredentials({ manager, password, isNew: true });
            else toast.success('Manager updated');
          }}
        />
      )}

      {passwordRow && (
        <PasswordModal
          row={passwordRow}
          onClose={() => setPasswordRow(null)}
          onSaved={(manager, password) => {
            setPasswordRow(null);
            setCredentials({ manager, password, isNew: false });
          }}
        />
      )}

      {credentials && (
        <CredentialsModal
          credentials={credentials}
          onClose={() => setCredentials(null)}
          onAssign={
            credentials.isNew && may('edit')
              ? () => {
                  setAssignRow(credentials.manager);
                  setCredentials(null);
                }
              : undefined
          }
        />
      )}

      {assignRow && (
        <AssignModal
          row={assignRow}
          onClose={() => setAssignRow(null)}
          onSaved={({ assigned_count: count }) => {
            setAssignRow(null);
            reload();
            toast.success(`${assignRow.name} now has ${count} affiliate${count === 1 ? '' : 's'}`);
          }}
        />
      )}
    </AdminShell>
  );
}
