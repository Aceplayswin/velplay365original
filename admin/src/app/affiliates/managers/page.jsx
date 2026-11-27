'use client';

// Affiliate managers: create a login (ID + password) for the affiliate-manager
// panel, then choose which affiliates that person can see. An affiliate has at
// most one manager, so the picker shows who holds each one and saving moves it.

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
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
  const [busy, setBusy] = useState(false);

  const records = useMemo(() => data?.records ?? [], [data]);

  useEffect(() => {
    setSelected(new Set(records.filter((r) => r.manager_id === row.id).map((r) => r.id)));
  }, [records, row.id]);

  const shown = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return records;
    return records.filter((r) =>
      [r.name, r.code, r.company, r.manager_name].some((v) => v && v.toLowerCase().includes(term)),
    );
  }, [records, query]);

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
          <p className="mr-auto self-center text-xs text-slate-400">
            {selected.size} selected
            {moving > 0 && ` · ${moving} will move from another manager`}
          </p>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button busy={busy} disabled={loading || !!error} onClick={save}>Save assignments</Button>
        </>
      }
    >
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : (
        <>
          <div className="relative mb-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <Input
              className="pl-9"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, code, company or manager…"
            />
          </div>

          {loading ? (
            <p className="py-10 text-center text-sm text-slate-400">Loading affiliates…</p>
          ) : records.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              There are no approved affiliates to assign yet.
            </p>
          ) : shown.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">No affiliates match that search.</p>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleShown}
                className="mb-2 text-xs font-semibold text-indigo-400 hover:text-indigo-300"
              >
                {allShownSelected ? 'Clear' : 'Select'} all {shown.length} shown
              </button>
              <ul className="divide-y divide-slate-800 rounded-lg border border-slate-800">
                {shown.map((r) => {
                  const checked = selected.has(r.id);
                  const heldElsewhere = r.manager_id && r.manager_id !== row.id;
                  return (
                    <li key={r.id}>
                      <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-slate-800/50">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggle(r.id)}
                          className="h-4 w-4 shrink-0 accent-indigo-500"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-white">{r.name}</span>
                          <span className="block truncate text-xs text-slate-500">
                            {r.code}
                            {r.company ? ` · ${r.company}` : ''}
                            {` · ${r.tier_label}`}
                          </span>
                        </span>
                        {heldElsewhere && (
                          <span className="hidden shrink-0 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-300 sm:inline">
                            {checked ? `Moves from ${r.manager_name}` : `With ${r.manager_name}`}
                          </span>
                        )}
                        <StatusBadge status={r.status} />
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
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
      label: 'Manager',
      render: (r) => (
        <div>
          <Link href={`/affiliates/managers/${r.id}`} className="font-medium text-white hover:text-indigo-300">
            {r.name}
          </Link>
          <p className="font-mono text-xs text-slate-500">{r.login_id}</p>
        </div>
      ),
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
      render: (r) => <span className="font-semibold text-white">{r.assigned_count}</span>,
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
    { key: 'last_login_at', label: 'Last login', render: (r) => fmtDate(r.last_login_at) },
    { key: 'created_at', label: 'Created', render: (r) => fmtDate(r.created_at) },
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

  if (error) {
    return (
      <AdminShell title="Affiliate Managers" subtitle="Logins for the affiliate-manager panel">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  const unassigned = data?.unassigned_affiliates ?? 0;

  return (
    <AdminShell
      title="Affiliate Managers"
      subtitle={
        data
          ? `${unassigned} affiliate${unassigned === 1 ? '' : 's'} without a manager · Figures for ${dates.label}`
          : 'Logins for the affiliate-manager panel'
      }
      actions={
        may('create') && (
          <Button icon={Plus} onClick={() => setEditing('new')}>New manager</Button>
        )
      }
    >
      <DataTable
        columns={columns}
        rows={data?.records ?? []}
        loading={loading}
        onRowClick={(r) => router.push(`/affiliates/managers/${r.id}`)}
        {...dates.tableProps}
        searchable
        searchKeys={['name', 'login_id', 'email', 'phone']}
        searchPlaceholder="Search by name, login ID, email…"
        noun="manager"
        emptyIcon={UserCog}
        emptyMessage="No affiliate managers yet"
        emptyHint="Create a login, then choose which affiliates that person can see."
      />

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
