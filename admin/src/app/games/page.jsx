'use client';

import { useEffect, useState } from 'react';
import { Gamepad2, ListOrdered, Plus, Pencil, Star, Image as ImageIcon } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  AdminShell,
  DataTable,
  StatusBadge,
  Button,
  Modal,
  Field,
  Input,
  Select,
  Toggle,
  ImageUploadField,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';
import { canView } from '@/components/admin/access';
import { GameOrderPanel } from '@/components/admin/GameOrder';

// Categories are managed under Catalog ▸ Category and loaded from the API, so a
// new vertical shows up here without a code change.
const catLabel = (c) => c.replace(/_/g, ' ');

const emptyGame = {
  name: '',
  slug: '',
  category_id: '',
  provider_id: '',
  game_uid: '',
  game_type: '',
  thumbnail_url: '',
  rtp: 96.5,
  min_bet: 10,
  max_bet: 100000,
  sort_order: 0,
  is_featured: false,
  is_active: true,
  is_provably_fair: false,
};

export default function AdminGamesPage() {
  const { data: games, loading, reload } = useAdminData('/api/v1/admin/games');
  const { data: providers } = useAdminData('/api/v1/admin/providers');
  const { data: categories } = useAdminData('/api/v1/admin/categories');
  const activeCategories = categories?.filter((c) => c.is_active) ?? [];
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyGame);
  const [busy, setBusy] = useState(false);

  // Tabs: the catalog, and the order games appear on the player site.
  // `?tab=order` deep-links (the old /games/sort-order redirects here).
  const { data: access } = useAdminData('/api/v1/admin/access/me');
  const showCatalog = canView(access, 'games');
  const showOrder = canView(access, 'game_sort');
  const [tab, setTab] = useState('catalog');
  const [orderOpened, setOrderOpened] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'order') setTab('order');
  }, []);
  useEffect(() => {
    if (access && tab === 'catalog' && !showCatalog && showOrder) setTab('order');
  }, [access, tab, showCatalog, showOrder]);
  useEffect(() => {
    if (tab === 'order') setOrderOpened(true);
  }, [tab]);
  const switchTab = (next) => {
    setTab(next);
    const url = next === 'order' ? '/games?tab=order' : '/games';
    window.history.replaceState(null, '', url);
  };
  const tabs = [
    showCatalog && { id: 'catalog', label: 'All games', icon: Gamepad2 },
    showOrder && { id: 'order', label: 'Web order', icon: ListOrdered },
  ].filter(Boolean);

  const openCreate = () => {
    setForm({ ...emptyGame, category_id: activeCategories[0]?.id ?? '' });
    setEditing('new');
  };
  const openEdit = (g) => {
    setForm({
      name: g.name,
      slug: g.slug,
      category_id: g.category_id || '',
      provider_id: g.provider_id || '',
      game_uid: g.game_uid || '',
      game_type: g.game_type || '',
      thumbnail_url: g.thumbnail_url || '',
      rtp: g.rtp ?? '',
      min_bet: g.min_bet,
      max_bet: g.max_bet,
      sort_order: g.sort_order ?? 0,
      is_featured: g.is_featured,
      is_active: g.is_active,
      is_provably_fair: g.is_provably_fair,
    });
    setEditing(g.id);
  };

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const payload = {
      ...form,
      provider_id: form.provider_id || null,
      category_id: form.category_id || null,
      game_uid: form.game_uid?.trim() || null,
      game_type: form.game_type?.trim() || null,
      thumbnail_url: form.thumbnail_url?.trim() || null,
      rtp: form.rtp === '' ? null : form.rtp,
      sort_order: Number(form.sort_order) || 0,
    };
    try {
      if (editing === 'new') {
        await adminApi('/api/v1/admin/games/create', { method: 'POST', body: JSON.stringify(payload) });
        toast.success('Game created');
      } else {
        await adminApi(`/api/v1/admin/games/${editing}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast.success('Game updated');
      }
      setEditing(null);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const columns = [
    {
      key: 'name',
      label: 'Game',
      render: (r) => (
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
            {r.thumbnail_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={r.thumbnail_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <ImageIcon className="h-4 w-4 text-slate-600" />
            )}
          </span>
          <div className="flex items-center gap-2">
            {r.is_featured && <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />}
            <div>
              <p className="font-medium text-white">{r.name}</p>
              <p className="text-xs text-slate-500">{r.slug}</p>
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      label: 'Category',
      render: (r) => (
        <span className="capitalize text-slate-300">
          {r.category_name || catLabel(r.category ?? '')}
        </span>
      ),
      filter: 'select',
      // Filter on the display name so the dropdown reads "Live Casino" rather
      // than the raw slug; options are derived from whatever the catalog holds.
      filterAccessor: (r) => r.category_name || catLabel(r.category ?? ''),
    },
    {
      key: 'provider_name',
      label: 'Provider',
      render: (r) => r.provider_name || '—',
      filter: 'select',
    },
    { key: 'rtp', label: 'RTP', render: (r) => (r.rtp ? `${r.rtp}%` : '—') },
    { key: 'play_count', label: 'Plays', render: (r) => r.play_count?.toLocaleString('en-IN') },
    {
      key: 'is_active_web',
      label: 'Web',
      render: (r) => <StatusBadge status={r.is_active_web ? 'active' : 'inactive'} />,
      filter: 'select',
      filterLabel: 'Web enabled',
      filterAccessor: (r) => (r.is_active_web ? 'yes' : 'no'),
      filterOptions: [
        { value: 'yes', label: 'Enabled' },
        { value: 'no', label: 'Disabled' },
      ],
    },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          <Button variant="secondary" size="sm" icon={Pencil} onClick={() => openEdit(r)}>
            Edit
          </Button>
        </div>
      ),
    },
  ];

  return (
    <AdminShell
      title="Games"
      subtitle={
        tab === 'order'
          ? 'Arrange the order games appear on the player site'
          : `${games?.length ?? 0} games in catalog`
      }
      actions={tab === 'catalog' ? <Button icon={Plus} onClick={openCreate}>Add game</Button> : null}
    >
      {tabs.length > 1 && (
        <div role="tablist" className="mb-5 flex border-b border-slate-800">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchTab(t.id)}
                className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
                  active
                    ? 'border-indigo-500 text-white'
                    : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <t.icon className="h-4 w-4" />
                {t.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Both panels stay mounted so an unsaved order survives a tab switch. */}
      <div role="tabpanel" hidden={tab !== 'catalog'}>
        <DataTable
          columns={columns}
          rows={games}
          loading={loading}
          searchable
          searchKeys={['name', 'slug', 'provider_name', 'category']}
          searchPlaceholder="Search games…"
          noun="game"
          pageSize={15}
          emptyIcon={Gamepad2}
          emptyMessage="No games yet"
          filterSubtitle="Combine category, provider and status"
        />
      </div>
      {showOrder && (
        <div role="tabpanel" hidden={tab !== 'order'}>
          <GameOrderPanel enabled={orderOpened} />
        </div>
      )}

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add game' : 'Edit game'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button form="game-form" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save game'}</Button>
          </>
        }
      >
        <form id="game-form" onSubmit={save} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            <Field label="Slug">
              <Input value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} required />
            </Field>
            <Field label="Category">
              <Select
                value={form.category_id}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                required
              >
                <option value="" disabled>Select a category</option>
                {activeCategories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Provider">
              <Select value={form.provider_id} onChange={(e) => setForm({ ...form, provider_id: e.target.value })}>
                <option value="">No provider</option>
                {providers?.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Game key (UID)">
              <Input
                value={form.game_uid}
                onChange={(e) => setForm({ ...form, game_uid: e.target.value })}
                placeholder="Aggregator game UID"
              />
            </Field>
            <Field label="Game type">
              <Input
                value={form.game_type}
                onChange={(e) => setForm({ ...form, game_type: e.target.value })}
                placeholder="e.g. Slot Game, CasinoTable"
              />
            </Field>
            <Field label="RTP %">
              <Input type="number" step="0.01" value={form.rtp} onChange={(e) => setForm({ ...form, rtp: e.target.value })} />
            </Field>
            <Field label="Sort order">
              <Input type="number" value={form.sort_order} onChange={(e) => setForm({ ...form, sort_order: e.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Min bet">
                <Input type="number" value={form.min_bet} onChange={(e) => setForm({ ...form, min_bet: e.target.value })} />
              </Field>
              <Field label="Max bet">
                <Input type="number" value={form.max_bet} onChange={(e) => setForm({ ...form, max_bet: e.target.value })} />
              </Field>
            </div>
          </div>
          <ImageUploadField
            label="Image"
            value={form.thumbnail_url}
            onChange={(url) => setForm({ ...form, thumbnail_url: url })}
            placeholder="https://…/game.png"
          />
          <div className="flex flex-wrap gap-6 pt-2">
            <Toggle checked={form.is_featured} onChange={(v) => setForm({ ...form, is_featured: v })} label="Featured" />
            <Toggle checked={form.is_active} onChange={(v) => setForm({ ...form, is_active: v })} label="Launch enabled" />
            <Toggle checked={form.is_provably_fair} onChange={(v) => setForm({ ...form, is_provably_fair: v })} label="Provably fair" />
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
