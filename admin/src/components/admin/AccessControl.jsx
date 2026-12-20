'use client';

// Users and roles on Settings.
//
// A role is a staff group. Its permissions are the complete set of
// module + action grants, including the extra actions in "Also allowed to".
// Assigning a role to a console user stores that group's id on the account.
// An account with no role keeps full access — that is how the owner account
// is seeded, and how the Users tab creates a login.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, EyeOff, FlaskConical, Pencil, Plus, ShieldCheck, Trash2, Users } from 'lucide-react';
import { adminApi, setAdminToken } from '@/services/adminApi';
import {
  Button,
  Card,
  DataTable,
  ErrorState,
  Field,
  Input,
  Modal,
  Select,
  StatusBadge,
  Textarea,
  Toggle,
  confirmDialog,
  fmtDate,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CRUD = ['view', 'create', 'edit', 'delete'];

/**
 * Pages the console actually has, grouped the way the permission matrix
 * reads: a section, then each page with the actions that exist for it.
 * A missing action renders as a dash. `extras` are the "also allowed to" ticks.
 */
export const ACCESS_SECTIONS = [
  {
    id: 'overview',
    label: 'Overview',
    pages: [
      {
        key: 'dashboard',
        label: 'Dashboard',
        description: 'Platform totals, charts and the latest activity.',
        actions: ['view'],
      },
      {
        key: 'reports',
        label: 'Reports',
        description: 'Export player, finance and gameplay reports.',
        actions: ['view'],
      },
    ],
  },
  {
    id: 'system',
    label: 'System',
    pages: [
      {
        key: 'database',
        label: 'Database',
        description:
          'Browse and export every database table. Create = add rows, Edit = change cells, Delete = remove rows that nothing risky still points at; all saved straight to the table (skips the ledger, so use with care). Secret columns are never shown.',
        actions: ['view', 'create', 'edit', 'delete'],
      },
      {
        key: 'backups',
        label: 'Database backups',
        description:
          'Copies of all live data. Create = back up now, Edit = change the schedule. Restoring replaces ALL current data.',
        actions: ['view', 'create', 'edit', 'delete'],
        extras: [
          { key: 'download', label: 'Download backup files' },
          { key: 'restore', label: 'Restore or upload a backup' },
        ],
      },
    ],
  },
  {
    id: 'demo',
    label: 'Demo',
    pages: [
      {
        key: 'demo',
        label: 'Demo environment',
        description:
          'The separate demo database: demo players, their money and play. Actions inside it follow the Players and Finance grants.',
        actions: ['view'],
        extras: [{ key: 'manage', label: 'Sync, clean up and reset demo data' }],
      },
    ],
  },
  {
    id: 'players',
    label: 'Players',
    pages: [
      {
        key: 'users',
        label: 'Users',
        description: 'Player accounts, profiles and balances.',
        actions: ['view', 'create', 'edit'],
        extras: [{ key: 'adjust_balance', label: 'Adjust balance' }],
      },
      {
        key: 'players_online',
        label: 'Players online',
        description: 'Who is signed in right now.',
        actions: ['view'],
      },
      {
        key: 'bet_history',
        label: 'Bet history',
        description: 'Settled and open bets.',
        actions: ['view'],
        extras: [{ key: 'edit_result', label: 'Edit round results' }],
      },
      {
        key: 'blocked_ip',
        label: 'Blocked IP',
        description: 'Addresses banned from the site.',
        actions: ['view', 'create', 'delete'],
      },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    pages: [
      { key: 'transactions', label: 'Transactions', actions: ['view'] },
      {
        key: 'deposits',
        label: 'Deposits',
        description: 'Incoming payments waiting on a decision.',
        actions: ['view'],
        extras: [{ key: 'approve', label: 'Approve / reject' }],
      },
      {
        key: 'withdrawals',
        label: 'Withdrawals',
        description: 'Payout requests from players.',
        actions: ['view'],
        extras: [{ key: 'approve', label: 'Approve / reject' }],
      },
      { key: 'bonuses', label: 'Bonuses', actions: ['view', 'create', 'edit', 'delete'] },
      {
        key: 'cashier',
        label: 'Payment methods',
        description: 'How players deposit and withdraw.',
        actions: ['view', 'create', 'edit', 'delete'],
      },
    ],
  },
  {
    id: 'content',
    label: 'Website content',
    pages: [
      {
        key: 'banners',
        label: 'Banners',
        actions: ['view', 'create', 'edit', 'delete'],
        extras: [{ key: 'reorder', label: 'Reorder' }],
      },
      {
        key: 'promotions',
        label: 'Promotions',
        actions: ['view', 'create', 'edit', 'delete'],
        extras: [{ key: 'reorder', label: 'Reorder' }],
      },
      {
        key: 'faqs',
        label: 'FAQs',
        actions: ['view', 'create', 'edit', 'delete'],
        extras: [{ key: 'reorder', label: 'Reorder' }],
      },
      {
        key: 'social_links',
        label: 'Social links',
        description: 'Public links shown on the player site.',
        actions: ['view', 'edit'],
      },
    ],
  },
  {
    id: 'catalog',
    label: 'Catalog',
    pages: [
      { key: 'providers', label: 'Providers', actions: ['view', 'create', 'edit', 'delete'] },
      {
        key: 'categories',
        label: 'Category',
        actions: ['view', 'create', 'edit', 'delete'],
        extras: [{ key: 'reorder', label: 'Reorder' }],
      },
      { key: 'games', label: 'Games', actions: ['view', 'create', 'edit', 'delete'] },
      {
        key: 'game_sort',
        label: 'Sort by web',
        description: 'The order games appear on the player site.',
        actions: ['view', 'edit'],
        extras: [{ key: 'reorder', label: 'Reorder' }],
      },
    ],
  },
  {
    id: 'affiliates',
    label: 'Affiliates',
    pages: [
      {
        key: 'affiliate_applications',
        label: 'Applications',
        description: 'People asking to join the affiliate programme.',
        actions: ['view'],
        extras: [{ key: 'approve', label: 'Approve / reject' }],
      },
      { key: 'affiliates', label: 'Affiliate list', actions: ['view', 'edit'] },
      {
        key: 'affiliate_managers',
        label: 'Affiliate managers',
        description: 'Create manager logins and assign affiliates to them.',
        actions: ['view', 'create', 'edit', 'delete'],
      },
      {
        key: 'affiliate_player_assignment',
        label: 'Player assignment',
        description:
          'Search players and see their affiliate history. Edit assigns, changes or removes a player’s affiliate, which moves who earns commission on them.',
        actions: ['view', 'edit'],
      },
      {
        key: 'affiliate_payouts',
        label: 'Payout approvals',
        actions: ['view'],
        extras: [{ key: 'approve', label: 'Approve / reject' }],
      },
      {
        key: 'affiliate_commissions',
        label: 'Commission approvals',
        description: 'Approve, reject or claw back calculated commission.',
        actions: ['view'],
        extras: [{ key: 'approve', label: 'Approve / reject' }],
      },
      {
        key: 'affiliate_commission_verification',
        label: 'Commission verification',
        description:
          'Recalculate an affiliate’s commission from their players’ activity and compare it with what was generated. Export downloads every player’s figures.',
        actions: ['view'],
        extras: [{ key: 'export', label: 'Export' }],
      },
      { key: 'affiliate_settings', label: 'Global settings', actions: ['view', 'edit'] },
      { key: 'affiliate_audit', label: 'Fraud / audit', actions: ['view'] },
    ],
  },
  {
    id: 'agents',
    label: 'Agents',
    pages: [
      {
        key: 'agent_applications',
        label: 'Applications',
        actions: ['view'],
        extras: [{ key: 'approve', label: 'Approve / reject' }],
      },
      { key: 'agents', label: 'Agent list', actions: ['view', 'edit'] },
      {
        key: 'agent_credit',
        label: 'Credit & settlement',
        actions: ['view', 'create', 'edit'],
      },
      { key: 'agent_settings', label: 'Global settings', actions: ['view', 'edit'] },
      { key: 'agent_audit', label: 'Audit log', actions: ['view'] },
    ],
  },
  {
    id: 'system',
    label: 'System',
    pages: [
      {
        key: 'settings',
        label: 'Platform settings',
        description: 'Site name, limits and other global configuration.',
        actions: ['view', 'edit'],
      },
      {
        key: 'access',
        label: 'Users & roles',
        description: 'Console accounts and what each role is allowed to do.',
        actions: ['view', 'create', 'edit', 'delete'],
      },
    ],
  },
];

const CATALOG_KEYS = new Set(
  ACCESS_SECTIONS.flatMap((section) => section.pages.map((page) => page.key)),
);

function grantKeys(page) {
  return [...page.actions, ...(page.extras ?? []).map((extra) => extra.key)];
}

function hasGrant(perms, module, permission) {
  return perms.some((p) => p.module === module && p.permission === permission);
}

function withoutGrants(perms, pairs) {
  const drop = new Set(pairs.map(([module, permission]) => `${module}:${permission}`));
  return perms.filter((p) => !drop.has(`${p.module}:${p.permission}`));
}

function withGrants(perms, pairs) {
  const next = withoutGrants(perms, pairs);
  return [...next, ...pairs.map(([module, permission]) => ({ module, permission }))];
}

function Check({ checked, indeterminate = false, onChange, label }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate && !checked;
  }, [indeterminate, checked]);
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-300">
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-indigo-500/40"
      />
      {label}
    </label>
  );
}

const BLANK_USER = {
  full_name: '',
  email: '',
  staff_group_id: '',
  account_status: 'active',
  password: '',
};

export function UsersPanel() {
  const { data: staff, loading, error, reload } = useAdminData('/api/v1/admin/staff');
  const { data: groups } = useAdminData('/api/v1/admin/bo/staff-groups?limit=500');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(BLANK_USER);
  const [showPw, setShowPw] = useState(false);
  const [saving, setSaving] = useState(false);

  const roles = groups?.rows ?? [];

  const roleOptions = useMemo(() => {
    const current = form.staff_group_id ? Number(form.staff_group_id) : null;
    return roles.filter((role) => role.is_active || role.id === current);
  }, [roles, form.staff_group_id]);

  const openCreate = () => {
    setForm(BLANK_USER);
    setShowPw(false);
    setEditing('new');
  };

  const openEdit = (row) => {
    setForm({
      full_name: row.full_name ?? '',
      email: row.email ?? row.username ?? '',
      staff_group_id: row.staff_group_id ? String(row.staff_group_id) : '',
      account_status: row.account_status ?? 'active',
      password: '',
    });
    setShowPw(false);
    setEditing(row);
  };

  const save = async (e) => {
    e.preventDefault();
    const name = form.full_name.trim();
    const email = form.email.trim();
    if (!name) {
      toast.error('Name is required');
      return;
    }
    const legacy =
      editing !== 'new' && email === (editing.email ?? editing.username) && !email.includes('@');
    if (!email || (!legacy && !EMAIL_RE.test(email))) {
      toast.error('A valid email address is required');
      return;
    }
    if (editing === 'new' && form.password.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }
    if (editing !== 'new' && form.password && form.password.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }

    const body = {
      full_name: name,
      email,
      staff_group_id: form.staff_group_id ? Number(form.staff_group_id) : null,
      account_status: form.account_status,
    };
    if (form.password) body.password = form.password;

    setSaving(true);
    try {
      if (editing === 'new') {
        await adminApi('/api/v1/admin/staff/create', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        toast.success('User created');
      } else {
        const saved = await adminApi(`/api/v1/admin/staff/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        // Changing your own password signs out every other device. The API
        // returns a fresh token so this one stays signed in.
        if (saved?.token) setAdminToken(saved.token);
        toast.success(
          body.password
            ? saved?.token
              ? 'Password changed. Your other devices have been signed out.'
              : 'Password changed. This user has been signed out everywhere.'
            : 'User updated',
        );
      }
      setEditing(null);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row) => {
    const ok = await confirmDialog({
      title: `Remove ${row.full_name || row.email}?`,
      text: 'This account will lose access to the console immediately.',
      confirmText: 'Remove',
      danger: true,
    });
    if (!ok) return;
    try {
      await adminApi(`/api/v1/admin/staff/${row.id}`, { method: 'DELETE' });
      toast.success('User removed');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const columns = [
    {
      key: 'full_name',
      label: 'Name',
      render: (row) => (
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-indigo-500/15 text-xs font-bold text-indigo-300 ring-1 ring-inset ring-indigo-500/30">
            {(row.full_name || row.email || '?').slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <p className="font-medium text-white">{row.full_name || '—'}</p>
            <p className="truncate text-xs text-slate-500">{row.email}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'role_name',
      label: 'Role',
      render: (row) =>
        row.role_name ? (
          <span className="font-medium text-slate-200">{row.role_name}</span>
        ) : (
          <span className="rounded-md bg-indigo-500/10 px-2 py-0.5 text-xs font-semibold text-indigo-300 ring-1 ring-inset ring-indigo-500/30">
            Full access
          </span>
        ),
      filter: 'select',
      filterLabel: 'Role',
      filterAccessor: (row) => row.role_name || 'Full access',
    },
    {
      key: 'account_status',
      label: 'Status',
      render: (row) => <StatusBadge status={row.account_status} />,
      filter: 'select',
      filterLabel: 'Status',
    },
    {
      key: 'last_login_at',
      label: 'Last login',
      render: (row) => fmtDate(row.last_login_at),
      filter: 'date',
    },
    {
      key: 'actions',
      label: '',
      render: (row) => (
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" icon={Pencil} onClick={() => openEdit(row)}>
            Edit
          </Button>
          <Button variant="danger" size="sm" icon={Trash2} onClick={() => remove(row)}>
            Remove
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-400">
          Create console accounts and assign each one a role. An account with no role can open every page.
        </p>
        <Button icon={Plus} onClick={openCreate}>
          New user
        </Button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : (
        <DataTable
          columns={columns}
          rows={staff}
          loading={loading}
          searchable
          searchKeys={['full_name', 'email', 'username', 'role_name']}
          searchPlaceholder="Search users…"
          noun="user"
          emptyIcon={Users}
          emptyMessage="No console users"
          emptyHint="Create a user and assign a role."
        />
      )}

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'New user' : 'Edit user'}
        subtitle={editing && editing !== 'new' ? editing.full_name || editing.email : undefined}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button onClick={save} busy={saving}>
              {editing === 'new' ? 'Create user' : 'Save changes'}
            </Button>
          </>
        }
      >
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" required>
              <Input
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                autoComplete="off"
                required
              />
            </Field>
            <Field label="Email" required hint="This is how they sign in.">
              <Input
                type="text"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                autoComplete="off"
                required
              />
            </Field>
            <Field
              label="Role"
              required
              hint="What this account can see and do. Roles are set up on the Roles tab."
            >
              <Select
                value={form.staff_group_id}
                onChange={(e) => setForm({ ...form, staff_group_id: e.target.value })}
              >
                <option value="">Full access</option>
                {roleOptions.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                    {role.is_active ? '' : ' (inactive)'}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Status" required>
              <Select
                value={form.account_status}
                onChange={(e) => setForm({ ...form, account_status: e.target.value })}
              >
                <option value="active">active</option>
                <option value="inactive">inactive</option>
                <option value="suspended">suspended</option>
                <option value="blocked">blocked</option>
              </Select>
            </Field>
          </div>
          <Field
            label="Password"
            required={editing === 'new'}
            hint={
              editing === 'new'
                ? 'At least 8 characters.'
                : 'At least 8 characters. Leave blank when editing to keep the current password.'
            }
          >
            <div className="relative">
              <Input
                type={showPw ? 'text' : 'password'}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                autoComplete="new-password"
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                aria-label={showPw ? 'Hide password' : 'Show password'}
              >
                {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </Field>
        </form>
      </Modal>
    </div>
  );
}

const BLANK_ROLE = { name: '', description: '', is_active: true, permissions: [] };

function PermissionMatrix({ permissions, onChange }) {
  const catalog = permissions.filter((p) => CATALOG_KEYS.has(p.module));
  const other = permissions.filter((p) => !CATALOG_KEYS.has(p.module));

  const toggleOne = (module, permission) => {
    onChange(
      hasGrant(permissions, module, permission)
        ? permissions.filter((p) => !(p.module === module && p.permission === permission))
        : [...permissions, { module, permission }],
    );
  };

  const togglePairs = (pairs) => {
    const allOn = pairs.every(([module, permission]) => hasGrant(permissions, module, permission));
    onChange(allOn ? withoutGrants(permissions, pairs) : withGrants(permissions, pairs));
  };

  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-slate-800 text-left">
              <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Page
              </th>
              {CRUD.map((action) => (
                <th
                  key={action}
                  className="w-24 px-3 py-3 text-center text-xs font-semibold uppercase tracking-wider text-slate-500"
                >
                  {action}
                </th>
              ))}
              <th className="px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Also allowed to
              </th>
            </tr>
          </thead>
          <tbody>
            {ACCESS_SECTIONS.map((section) => {
              const pairs = section.pages.flatMap((page) =>
                grantKeys(page).map((permission) => [page.key, permission]),
              );
              const onCount = pairs.filter(([module, permission]) =>
                hasGrant(catalog, module, permission),
              ).length;
              return (
                <SectionBlock
                  key={section.id}
                  section={section}
                  permissions={catalog}
                  allOn={pairs.length > 0 && onCount === pairs.length}
                  someOn={onCount > 0 && onCount < pairs.length}
                  onToggleSection={() => togglePairs(pairs)}
                  onTogglePage={(page) =>
                    togglePairs(grantKeys(page).map((permission) => [page.key, permission]))
                  }
                  onToggleOne={toggleOne}
                />
              );
            })}
          </tbody>
        </table>
      </div>
      {other.length > 0 && (
        <div className="border-t border-slate-800 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Other
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Grants saved earlier that are not on a page above. Untick one to drop it.
          </p>
          <div className="mt-3 flex flex-col gap-2">
            {other.map((grant) => (
              <Check
                key={`${grant.module}:${grant.permission}`}
                checked
                label={`${grant.module} · ${grant.permission}`}
                onChange={() => toggleOne(grant.module, grant.permission)}
              />
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function SectionBlock({
  section,
  permissions,
  allOn,
  someOn,
  onToggleSection,
  onTogglePage,
  onToggleOne,
}) {
  return (
    <>
      <tr className="bg-slate-950/70">
        <td colSpan={6} className="px-4 py-2.5">
          <Check
            checked={allOn}
            indeterminate={someOn}
            onChange={onToggleSection}
            label={<span className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">{section.label}</span>}
          />
        </td>
      </tr>
      {section.pages.map((page) => {
        const keys = grantKeys(page);
        const onCount = keys.filter((permission) => hasGrant(permissions, page.key, permission)).length;
        return (
          <tr key={page.key} className="border-b border-slate-800/80 last:border-0">
            <td className="px-4 py-3 align-top">
              <Check
                checked={keys.length > 0 && onCount === keys.length}
                indeterminate={onCount > 0 && onCount < keys.length}
                onChange={() => onTogglePage(page)}
                label={<span className="font-medium text-white">{page.label}</span>}
              />
              {page.description && (
                <p className="mt-1 max-w-md pl-6 text-xs leading-relaxed text-slate-500">
                  {page.description}
                </p>
              )}
            </td>
            {CRUD.map((action) => (
              <td key={action} className="px-3 py-3 text-center align-top">
                {page.actions.includes(action) ? (
                  <input
                    type="checkbox"
                    aria-label={`${page.label} ${action}`}
                    checked={hasGrant(permissions, page.key, action)}
                    onChange={() => onToggleOne(page.key, action)}
                    className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-indigo-500/40"
                  />
                ) : (
                  <span className="text-slate-600">—</span>
                )}
              </td>
            ))}
            <td className="px-4 py-3 align-top">
              {page.extras?.length ? (
                <div className="flex flex-col gap-2">
                  {page.extras.map((extra) => (
                    <Check
                      key={extra.key}
                      checked={hasGrant(permissions, page.key, extra.key)}
                      onChange={() => onToggleOne(page.key, extra.key)}
                      label={extra.label}
                    />
                  ))}
                </div>
              ) : (
                <span className="text-slate-600">—</span>
              )}
            </td>
          </tr>
        );
      })}
    </>
  );
}

export function RolesPanel() {
  const { data, loading, error, reload } = useAdminData('/api/v1/admin/bo/staff-groups?limit=500');
  const [editor, setEditor] = useState(null);
  const [form, setForm] = useState(BLANK_ROLE);
  const [busy, setBusy] = useState(false);

  const openCreate = () => {
    setForm(BLANK_ROLE);
    setEditor('new');
  };

  const openEdit = async (row) => {
    try {
      const full = await adminApi(`/api/v1/admin/bo/staff-groups/${row.id}`);
      setForm({
        name: full.name ?? '',
        description: full.description ?? '',
        is_active: full.is_active !== false,
        permissions: full.permissions ?? [],
      });
      setEditor(row);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Role name is required');
      return;
    }
    setBusy(true);
    const body = {
      name: form.name.trim(),
      description: form.description.trim(),
      is_active: form.is_active,
      permissions: form.permissions,
    };
    try {
      if (editor === 'new') {
        await adminApi('/api/v1/admin/bo/staff-groups/create', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        toast.success('Role created');
      } else {
        await adminApi(`/api/v1/admin/bo/staff-groups/${editor.id}`, {
          method: 'PATCH',
          body: JSON.stringify(body),
        });
        toast.success('Role saved');
      }
      setEditor(null);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row) => {
    const ok = await confirmDialog({
      title: `Delete ${row.name}?`,
      text: 'Users still assigned to this role must be moved first.',
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await adminApi(`/api/v1/admin/bo/staff-groups/${row.id}`, { method: 'DELETE' });
      toast.success('Role deleted');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (editor) {
    return (
      <form onSubmit={submit} className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-white">
              {editor === 'new' ? 'New role' : `Edit ${editor.name}`}
            </h2>
            <p className="mt-0.5 text-sm text-slate-400">
              Tick what this role may do. A dash means that action does not apply to the page.
            </p>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" onClick={() => setEditor(null)}>
              Cancel
            </Button>
            <Button type="submit" busy={busy}>
              {editor === 'new' ? 'Create role' : 'Save changes'}
            </Button>
          </div>
        </div>

        <Card className="space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role name" required>
              <Input
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                required
                autoFocus
              />
            </Field>
            <Field label="Description">
              <Textarea
                rows={2}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </Field>
          </div>
          <Toggle
            checked={!!form.is_active}
            onChange={(value) => setForm((f) => ({ ...f, is_active: value }))}
            label="Active"
          />
        </Card>

        <PermissionMatrix
          permissions={form.permissions}
          onChange={(permissions) => setForm((f) => ({ ...f, permissions }))}
        />
      </form>
    );
  }

  const columns = [
    { key: 'name', label: 'Role', render: (row) => <span className="font-medium text-white">{row.name}</span> },
    {
      key: 'description',
      label: 'Description',
      render: (row) => <span className="text-slate-400">{row.description || '—'}</span>,
    },
    { key: 'members', label: 'Users', render: (row) => row.members ?? 0 },
    { key: 'permissions', label: 'Permissions', render: (row) => row.permissions ?? 0 },
    {
      key: 'is_active',
      label: 'Status',
      render: (row) => <StatusBadge status={row.is_active ? 'active' : 'inactive'} />,
    },
    {
      key: 'actions',
      label: '',
      render: (row) => (
        <div className="flex justify-end gap-2">
          <Button variant="secondary" size="sm" icon={Pencil} onClick={() => openEdit(row)}>
            Edit
          </Button>
          <Button variant="danger" size="sm" icon={Trash2} onClick={() => remove(row)}>
            Delete
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-400">
          A role is the set of pages a console user can view, create, edit or delete.
        </p>
        <Button icon={Plus} onClick={openCreate}>
          New role
        </Button>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : (
        <DataTable
          columns={columns}
          rows={data?.rows}
          loading={loading}
          searchable
          searchKeys={['name', 'description']}
          searchPlaceholder="Search roles…"
          noun="role"
          emptyIcon={ShieldCheck}
          emptyMessage="No roles yet"
          emptyHint="Create a role, then assign it on the Users tab."
        />
      )}
    </div>
  );
}

export function SettingsTabs({ tab, onChange, showAccess = true, showDemo = false }) {
  const items = [
    showAccess && { id: 'users', label: 'Users', icon: Users },
    showAccess && { id: 'roles', label: 'Roles', icon: ShieldCheck },
    showDemo && { id: 'demo', label: 'Demo', icon: FlaskConical },
  ].filter(Boolean);
  return (
    <div className="mb-6 flex gap-1 border-b border-slate-800">
      {items.map(({ id, label, icon: Icon }) => {
        const active = tab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
              active
                ? 'border-indigo-500 text-white'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            {Icon && <Icon className="h-4 w-4" />}
            {label}
          </button>
        );
      })}
    </div>
  );
}
