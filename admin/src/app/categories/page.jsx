'use client';

import { useState } from 'react';
import { Layers, Plus, Pencil, Power, Trash2 } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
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

const emptyCategory = {
  name: '',
  slug: '',
  icon_url: '',
  // These two drive real money logic, not just display: sports categories are
  // reported on the sports side of every agent commission report, and
  // delayed-settlement ones keep their rounds Pending until a result callback
  // lands instead of reading as an instant loss.
  is_sports: false,
  is_delayed_settlement: false,
  is_active: true,
  sort_order: 0,
};

// A slug is the contract with the player-facing site (URLs, theme sections) and
// with reports, so it is derived from the name once on create and then only
// changed deliberately.
const slugify = (value) =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

function categoryToForm(r) {
  return {
    name: r.name,
    slug: r.slug,
    icon_url: r.icon_url || '',
    is_sports: !!r.is_sports,
    is_delayed_settlement: !!r.is_delayed_settlement,
    is_active: !!r.is_active,
    sort_order: r.sort_order ?? 0,
  };
}

function Icon({ r, size = 'h-9 w-9' }) {
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden rounded-lg bg-indigo-500/10 text-xs font-bold text-indigo-400 ring-1 ring-inset ring-indigo-500/20 ${size}`}>
      {r.icon_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={r.icon_url} alt="" className="h-full w-full object-cover" />
      ) : (
        String(r.name || '?').slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

function Behaviour({ r }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {r.is_sports && (
        <span className="whitespace-nowrap rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-400 ring-1 ring-sky-500/30">Sports</span>
      )}
      {r.is_delayed_settlement && (
        <span className="whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-400 ring-1 ring-amber-500/30">Settles later</span>
      )}
      {!r.is_sports && !r.is_delayed_settlement && <span className="text-xs text-slate-500">Standard</span>}
    </div>
  );
}

export default function AdminCategoriesPage() {
  const { data: categories, loading, reload } = useAdminData('/api/v1/admin/categories');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyCategory);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('all');

  const openCreate = () => {
    setForm(emptyCategory);
    setEditing('new');
  };
  const openEdit = (r) => {
    setForm(categoryToForm(r));
    setEditing(r.id);
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const payload = {
      ...form,
      slug: slugify(form.slug || form.name),
      icon_url: form.icon_url?.trim() || null,
      sort_order: Number(form.sort_order) || 0,
    };
    try {
      if (editing === 'new') {
        await adminApi('/api/v1/admin/categories/create', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast.success('Category created');
      } else {
        await adminApi(`/api/v1/admin/categories/${editing}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        toast.success('Category updated');
      }
      setEditing(null);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (c) => {
    try {
      await adminApi(`/api/v1/admin/categories/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !c.is_active }),
      });
      toast.success(
        c.is_active
          ? 'Category disabled — its games are now hidden from players'
          : 'Category enabled',
      );
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  // The API refuses to delete a category that still has games, so the only
  // thing to confirm here is the intent.
  const remove = async (c) => {
    if (!window.confirm(`Delete the "${c.name}" category?`)) return;
    try {
      await adminApi(`/api/v1/admin/categories/${c.id}`, { method: 'DELETE' });
      toast.success('Category deleted');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  // ---- Chips (client-side; replace the status filter drawer) --------------
  const list = categories ?? [];
  const VIEWS = {
    all: () => true,
    active: (r) => r.is_active,
    inactive: (r) => !r.is_active,
    sports: (r) => r.is_sports,
    later: (r) => r.is_delayed_settlement,
  };
  const chips = [
    { key: 'all', label: 'All', count: list.length },
    { key: 'active', label: 'Active', count: list.filter(VIEWS.active).length, dot: 'bg-emerald-400' },
    { key: 'inactive', label: 'Inactive', count: list.filter(VIEWS.inactive).length, dot: 'bg-slate-500' },
    { key: 'sports', label: 'Sports', count: list.filter(VIEWS.sports).length, dot: 'bg-sky-400' },
    { key: 'later', label: 'Settles later', count: list.filter(VIEWS.later).length, dot: 'bg-amber-400' },
  ];
  const rows = list.filter(VIEWS[view]);
  const totalGames = list.reduce((t, r) => t + Number(r.game_count || 0), 0);

  const columns = [
    {
      key: 'name',
      label: 'Category',
      render: (r) => (
        <div className="flex min-w-0 items-center gap-3">
          <Icon r={r} />
          <div className="min-w-0">
            <p className="truncate font-medium text-white">{r.name}</p>
            <p className="truncate font-mono text-[11px] text-slate-500">{r.slug}</p>
          </div>
        </div>
      ),
    },
    { key: 'game_count', label: 'Games', render: (r) => <span className="font-semibold tabular-nums text-slate-200">{r.game_count ?? '—'}</span> },
    { key: 'behaviour', label: 'Behaviour', render: (r) => <Behaviour r={r} /> },
    { key: 'sort_order', label: 'Order', render: (r) => <span className="tabular-nums text-slate-400">#{r.sort_order ?? 0}</span> },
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
          <Button
            variant="ghost"
            size="sm"
            icon={Trash2}
            onClick={() => remove(r)}
            title="Delete category"
            aria-label={`Delete ${r.name}`}
            className="text-slate-400 hover:text-rose-400"
          />
        </div>
      ),
    },
  ];

  const mobileCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-center gap-3">
        <Icon r={r} size="h-11 w-11" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-white">{r.name}</p>
          <p className="break-all font-mono text-[11px] text-slate-500">{r.slug}</p>
        </div>
        <StatusBadge status={r.is_active ? 'active' : 'inactive'} />
      </div>
      <div className="mt-2"><Behaviour r={r} /></div>
      <MiniGrid
        cols="grid-cols-3"
        items={[
          ['Games', r.game_count ?? '—'],
          ['Order', `#${r.sort_order ?? 0}`],
          ['Added', r.created_at ? fmtDateOnly(r.created_at) : '—'],
        ]}
      />
      <div className="mt-3 grid grid-cols-3 gap-2">
        <CardAction icon={Pencil} onClick={() => openEdit(r)}>Edit</CardAction>
        <CardAction icon={Power} tone={r.is_active ? 'danger' : 'success'} onClick={() => toggleActive(r)}>
          {r.is_active ? 'Disable' : 'Enable'}
        </CardAction>
        <CardAction icon={Trash2} tone="danger" onClick={() => remove(r)}>Delete</CardAction>
      </div>
    </div>
  );

  return (
    <AdminShell
      title="Game Categories"
      subtitle="Verticals games are grouped into on the site and in reports"
      actions={(
        <Button icon={Plus} onClick={openCreate}>
          <span className="sm:hidden">Add</span>
          <span className="hidden sm:inline">Add category</span>
        </Button>
      )}
    >
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Categories', value: num(list.length) },
            { label: 'Active', value: num(chips[1].count), tone: 'text-emerald-400' },
            { label: 'Inactive', value: num(chips[2].count), tone: chips[2].count ? 'text-slate-400' : undefined },
            { label: 'Games', value: num(totalGames), tone: 'text-indigo-300' },
            { label: 'Sports', value: num(chips[3].count), tone: 'text-sky-300' },
            { label: 'Settles later', value: num(chips[4].count), tone: 'text-amber-300' },
          ]}
        />

        {!loading && list.length === 0 ? (
          <TabEmpty
            icon={Layers}
            title="No categories yet"
            action={<Button icon={Plus} onClick={openCreate}>Add category</Button>}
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
            searchPlaceholder="Search categories…"
            toolbar={<StatusChips items={chips} value={view} onChange={setView} />}
            noun="category"
            emptyIcon={Layers}
            emptyMessage="No categories match"
          />
        )}
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add category' : 'Edit category'}
        footer={(
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button form="category-form" type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save category'}
            </Button>
          </div>
        )}
      >
        <form id="category-form" onSubmit={save} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]">
            <Field label="Name">
              <Input
                value={form.name}
                onChange={(e) => {
                  const name = e.target.value;
                  setForm((f) => ({
                    ...f,
                    name,
                    // Only autofill the slug while creating — renaming an
                    // existing category must not silently change its slug.
                    slug: editing === 'new' ? slugify(name) : f.slug,
                  }));
                }}
                required
              />
            </Field>
            <Field label="Slug" hint="URLs and reports">
              <Input
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
                placeholder="live_casino"
                className="font-mono"
                required
              />
            </Field>
            <Field label="Order" hint="Lowest first">
              <Input
                type="number"
                value={form.sort_order}
                onChange={(e) => setForm({ ...form, sort_order: e.target.value })}
              />
            </Field>
          </div>
          <ImageUploadField
            label="Icon"
            value={form.icon_url}
            onChange={(url) => setForm({ ...form, icon_url: url })}
            placeholder="https://…/category.png"
          />
          <div className="grid gap-2 sm:grid-cols-3">
            <ToggleRow
              checked={form.is_active}
              onChange={(v) => setForm({ ...form, is_active: v })}
              label="Active"
            />
            <ToggleRow
              checked={form.is_sports}
              onChange={(v) => setForm({ ...form, is_sports: v })}
              label="Sports vertical"
              hint="Sports side of commission"
            />
            <ToggleRow
              checked={form.is_delayed_settlement}
              onChange={(v) => setForm({ ...form, is_delayed_settlement: v })}
              label="Settles later"
              hint="Pending until result"
            />
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
