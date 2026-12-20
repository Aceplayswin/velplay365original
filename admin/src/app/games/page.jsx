'use client';

import { useEffect, useState } from 'react';
import { Gamepad2, ListOrdered, Plus, Pencil, Star, Image as ImageIcon, Plug, SlidersHorizontal, Tag } from 'lucide-react';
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
  ImageUploadField,
  toast,
  useAdminData,
  CardAction,
} from '@/components/admin/AdminShell';
import { canView } from '@/components/admin/access';
import { GameOrderPanel } from '@/components/admin/GameOrder';
import { MiniGrid, StatusChips, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';
import { ToggleRow } from '@/components/admin/SettingsUI';

// Categories are managed under Catalog ▸ Category and loaded from the API, so a
// new vertical shows up here without a code change.
const catLabel = (c) => c.replace(/_/g, ' ');
const num = (n) => Number(n || 0).toLocaleString('en-IN');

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

function Thumb({ r, size = 'h-10 w-10' }) {
  return (
    <span className={`relative grid shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-950 ${size}`}>
      {r.thumbnail_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={r.thumbnail_url} alt="" className="h-full w-full object-cover" />
      ) : (
        <ImageIcon className="h-4 w-4 text-slate-600" />
      )}
      {r.is_featured && (
        <span className="absolute right-0.5 top-0.5 grid h-4 w-4 place-items-center rounded-full bg-slate-950/80">
          <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" />
        </span>
      )}
    </span>
  );
}

/** A titled box inside the game form. */
function FormBox({ icon: Icon, title, children }) {
  return (
    <div className="rounded-lg border border-slate-800 p-3">
      <p className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
        <Icon className="h-3.5 w-3.5 text-indigo-400" /> {title}
      </p>
      {children}
    </div>
  );
}

export default function AdminGamesPage() {
  const { data: games, loading, reload } = useAdminData('/api/v1/admin/games');
  const { data: providers } = useAdminData('/api/v1/admin/providers');
  const { data: categories } = useAdminData('/api/v1/admin/categories');
  const activeCategories = categories?.filter((c) => c.is_active) ?? [];
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyGame);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState('all');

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
    showCatalog && { id: 'catalog', label: 'All games', icon: Gamepad2, count: games?.length },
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

  // ---- Chips (client-side; replace the Web filter in the drawer) ----------
  const list = games ?? [];
  const VIEWS = {
    all: () => true,
    on: (r) => r.is_active_web,
    off: (r) => !r.is_active_web,
    featured: (r) => r.is_featured,
  };
  const chips = [
    { key: 'all', label: 'All', count: list.length },
    { key: 'on', label: 'Web on', count: list.filter(VIEWS.on).length, dot: 'bg-emerald-400' },
    { key: 'off', label: 'Web off', count: list.filter(VIEWS.off).length, dot: 'bg-slate-500' },
    { key: 'featured', label: 'Featured', count: list.filter(VIEWS.featured).length, dot: 'bg-amber-400' },
  ];
  const rows = list.filter(VIEWS[view]);
  const providerCount = new Set(list.map((g) => g.provider_name).filter(Boolean)).size;
  const totalPlays = list.reduce((t, g) => t + Number(g.play_count || 0), 0);
  const categoryOf = (r) => r.category_name || catLabel(r.category ?? '');

  const columns = [
    {
      key: 'name',
      label: 'Game',
      render: (r) => (
        <div className="flex min-w-0 items-center gap-3">
          <Thumb r={r} />
          <div className="min-w-0">
            <p className="truncate font-medium text-white">{r.name}</p>
            <p className="truncate font-mono text-[11px] text-slate-500">{r.slug}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'category',
      label: 'Category',
      render: (r) => <span className="capitalize text-slate-300">{categoryOf(r)}</span>,
      filter: 'select',
      // Filter on the display name so the dropdown reads "Live Casino" rather
      // than the raw slug; options are derived from whatever the catalog holds.
      filterAccessor: (r) => categoryOf(r),
    },
    {
      key: 'provider_name',
      label: 'Provider',
      render: (r) => <span className="text-slate-300">{r.provider_name || '—'}</span>,
      filter: 'select',
    },
    { key: 'rtp', label: 'RTP', render: (r) => <span className="tabular-nums text-slate-400">{r.rtp ? `${r.rtp}%` : '—'}</span> },
    { key: 'play_count', label: 'Plays', render: (r) => <span className="tabular-nums text-slate-200">{r.play_count?.toLocaleString('en-IN')}</span> },
    { key: 'is_active_web', label: 'Web', render: (r) => <StatusBadge status={r.is_active_web ? 'active' : 'inactive'} /> },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" icon={Pencil} onClick={() => openEdit(r)}>Edit</Button>
        </div>
      ),
    },
  ];

  const mobileCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-center gap-3">
        <Thumb r={r} size="h-14 w-14" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-white">{r.name}</p>
          <p className="break-all font-mono text-[11px] text-slate-500">{r.slug}</p>
          <p className="truncate text-xs capitalize text-slate-400">{categoryOf(r)} · {r.provider_name || 'No provider'}</p>
        </div>
        <StatusBadge status={r.is_active_web ? 'active' : 'inactive'} />
      </div>
      <MiniGrid
        items={[
          ['RTP', r.rtp ? `${r.rtp}%` : '—'],
          ['Plays', r.play_count?.toLocaleString('en-IN') ?? '—'],
        ]}
      />
      <div className="mt-3">
        <CardAction icon={Pencil} onClick={() => openEdit(r)} className="w-full">Edit game</CardAction>
      </div>
    </div>
  );

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <AdminShell
      title="Games"
      subtitle={tab === 'order' ? 'Arrange the order games appear on the player site' : 'The game catalog shown on the player site'}
      actions={
        tab === 'catalog' ? (
          <Button icon={Plus} onClick={openCreate}>
            <span className="sm:hidden">Add</span>
            <span className="hidden sm:inline">Add game</span>
          </Button>
        ) : null
      }
    >
      <div className="space-y-3 sm:space-y-4">
        {tabs.length > 1 && (
          <div role="tablist" className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1.5">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => switchTab(t.id)}
                  className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
                    active ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  <t.icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{t.label}</span>
                  {t.count !== undefined && (
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${active ? 'bg-indigo-500 text-indigo-100' : 'bg-slate-800 text-slate-400'}`}>
                      {num(t.count)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Both panels stay mounted so an unsaved order survives a tab switch. */}
        <div role="tabpanel" hidden={tab !== 'catalog'} className="space-y-3 sm:space-y-4">
          <SummaryStrip
            cols="sm:grid-cols-3 xl:grid-cols-6"
            cells={[
              { label: 'Games', value: num(list.length) },
              { label: 'Web enabled', value: num(chips[1].count), tone: 'text-emerald-400' },
              { label: 'Web disabled', value: num(chips[2].count), tone: chips[2].count ? 'text-slate-400' : undefined },
              { label: 'Featured', value: num(chips[3].count), tone: 'text-amber-300' },
              { label: 'Providers', value: num(providerCount), tone: 'text-indigo-300' },
              { label: 'Total plays', value: num(totalPlays) },
            ]}
          />
          {!loading && list.length === 0 ? (
            <TabEmpty
              icon={Gamepad2}
              title="No games yet"
              action={<Button icon={Plus} onClick={openCreate}>Add game</Button>}
            />
          ) : (
            <DataTable
              stickyHeader
              columns={columns}
              rows={rows}
              mobileCard={mobileCard}
              loading={loading}
              searchable
              searchKeys={['name', 'slug', 'provider_name', 'category']}
              searchPlaceholder="Search games…"
              toolbar={<StatusChips items={chips} value={view} onChange={setView} />}
              noun="game"
              pageSize={15}
              emptyIcon={Gamepad2}
              emptyMessage="No games match"
              filterSubtitle="Combine category and provider"
            />
          )}
        </div>
        {showOrder && (
          <div role="tabpanel" hidden={tab !== 'order'}>
            <GameOrderPanel enabled={orderOpened} />
          </div>
        )}
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add game' : 'Edit game'}
        size="lg"
        footer={(
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button form="game-form" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save game'}</Button>
          </div>
        )}
      >
        <form id="game-form" onSubmit={save} className="space-y-3">
          <FormBox icon={Tag} title="Identity">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name">
                <Input value={form.name} onChange={set('name')} required />
              </Field>
              <Field label="Slug">
                <Input value={form.slug} onChange={set('slug')} className="font-mono" required />
              </Field>
              <Field label="Category">
                <Select value={form.category_id} onChange={set('category_id')} required>
                  <option value="" disabled>Select a category</option>
                  {activeCategories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Provider">
                <Select value={form.provider_id} onChange={set('provider_id')}>
                  <option value="">No provider</option>
                  {providers?.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </Select>
              </Field>
            </div>
          </FormBox>

          <FormBox icon={Plug} title="Integration">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Game key (UID)">
                <Input value={form.game_uid} onChange={set('game_uid')} placeholder="Aggregator game UID" className="font-mono" />
              </Field>
              <Field label="Game type">
                <Input value={form.game_type} onChange={set('game_type')} placeholder="e.g. Slot Game, CasinoTable" />
              </Field>
            </div>
          </FormBox>

          <FormBox icon={SlidersHorizontal} title="Limits & order">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="RTP %">
                <Input type="number" step="0.01" value={form.rtp} onChange={set('rtp')} />
              </Field>
              <Field label="Sort order">
                <Input type="number" value={form.sort_order} onChange={set('sort_order')} />
              </Field>
              <Field label="Min bet">
                <Input type="number" value={form.min_bet} onChange={set('min_bet')} />
              </Field>
              <Field label="Max bet">
                <Input type="number" value={form.max_bet} onChange={set('max_bet')} />
              </Field>
            </div>
          </FormBox>

          <ImageUploadField
            label="Image"
            value={form.thumbnail_url}
            onChange={(url) => setForm({ ...form, thumbnail_url: url })}
            placeholder="https://…/game.png"
          />
          <div className="grid gap-2 sm:grid-cols-3">
            <ToggleRow checked={form.is_featured} onChange={(v) => setForm({ ...form, is_featured: v })} label="Featured" />
            <ToggleRow checked={form.is_active} onChange={(v) => setForm({ ...form, is_active: v })} label="Launch enabled" />
            <ToggleRow checked={form.is_provably_fair} onChange={(v) => setForm({ ...form, is_provably_fair: v })} label="Provably fair" />
          </div>
        </form>
      </Modal>
    </AdminShell>
  );
}
