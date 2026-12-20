'use client';

/**
 * Web order — the order games appear on the player site.
 *
 * Drag a row by its handle, type a new position into the number box, or use
 * the row's quick moves (top / up / down / bottom). Nothing is written until
 * Save; rows that moved are marked with their old position so the operator can
 * see exactly what will change.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronsDown,
  ChevronsUp,
  GripVertical,
  Image as ImageIcon,
  RotateCcw,
  Save,
  Search,
} from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import { Button, Card, ErrorState, toast } from '@/components/admin/AdminShell';
import { useBackofficeData } from '@/components/admin/Backoffice';

/** Move `id` so it sits at `index` in the full list. */
function moveTo(list, id, index) {
  const from = list.findIndex((g) => g.id === id);
  if (from < 0) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(index, next.length)), 0, item);
  return next;
}

export function GameOrderPanel({ enabled = true }) {
  const { data, loading, error, reload } = useBackofficeData(
    '/api/v1/admin/bo/game-order',
    {},
    { page: 0, pageSize: 500, enabled },
  );

  const [order, setOrder] = useState([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragId, setDragId] = useState(null);
  const [drop, setDrop] = useState(null); // { id, after }

  useEffect(() => {
    if (data?.rows) setOrder(data.rows);
  }, [data]);

  // Where each game sat when loaded, to flag what moved.
  const original = useMemo(() => {
    const m = new Map();
    (data?.rows ?? []).forEach((g, i) => m.set(g.id, i));
    return m;
  }, [data]);

  const changed = order.filter((g, i) => original.get(g.id) !== i).length;
  const dirty = changed > 0;

  // Don't lose an unsaved order to an accidental tab close or reload.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const term = query.trim().toLowerCase();
  const visible = term
    ? order.filter((g) =>
        `${g.name ?? g.label} ${g.provider ?? ''}`.toLowerCase().includes(term),
      )
    : order;

  const indexOf = (id) => order.findIndex((g) => g.id === id);
  const place = (id, index) => setOrder((o) => moveTo(o, id, index));

  // Up/down step past the neighbouring *visible* game, so they behave the
  // same whether or not a search is narrowing the list.
  const step = (id, dir) => {
    const v = visible.findIndex((g) => g.id === id);
    const neighbour = visible[v + dir];
    if (!neighbour) return;
    place(id, indexOf(neighbour.id));
  };

  const onDrop = (targetId, after) => {
    if (dragId == null || dragId === targetId) return;
    const from = indexOf(dragId);
    let to = indexOf(targetId);
    if (from < to) to -= 1;
    place(dragId, to + (after ? 1 : 0));
  };

  const save = async () => {
    setBusy(true);
    try {
      await adminApi('/api/v1/admin/bo/game-order/save', {
        method: 'PUT',
        body: JSON.stringify({ game_ids: order.map((g) => g.id) }),
      });
      toast.success('Web order saved');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const discard = () => setOrder(data?.rows ?? []);

  if (error) return <ErrorState message={error} onRetry={reload} />;

  const total = order.length;
  const truncated = (data?.total ?? 0) > total;

  return (
    <div className="space-y-4">
      {/* Toolbar — stays in view while scrolling a long list */}
      <Card className="sticky top-2 z-20 p-3 shadow-lg shadow-slate-950/40">
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-3">
          <div className="relative w-full min-w-0 sm:w-auto sm:min-w-[200px] sm:max-w-xs sm:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find a game or provider…"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-sm text-slate-200 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <p className="text-xs text-slate-500">
            {term ? `${visible.length} of ${total} shown · ` : `${total} games · `}
            Position 1 shows first on the site.
          </p>
          <div className="grid grid-cols-2 items-center gap-2 sm:ml-auto sm:flex">
            {dirty && (
              <>
                <span className="col-span-2 rounded-full bg-amber-500/15 px-2.5 py-1 text-center text-xs font-semibold text-amber-300">
                  {changed} moved · unsaved
                </span>
                <Button variant="secondary" size="sm" icon={RotateCcw} className="py-2 sm:py-1.5" onClick={discard}>
                  Discard
                </Button>
              </>
            )}
            <Button size="sm" icon={Save} busy={busy} disabled={!dirty} className={`py-2 sm:py-1.5 ${dirty ? '' : 'col-span-2'}`} onClick={save}>
              Save order
            </Button>
          </div>
        </div>
      </Card>

      {truncated && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-300">
          Only the first {total} of {data.total} games are loaded. Games past that keep their
          current place.
        </p>
      )}

      <Card className="overflow-hidden">
        {loading && !order.length ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-800/60" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-slate-500">
            {term ? 'No games match your search.' : 'No active games to order.'}
          </p>
        ) : (
          <ul onDragEnd={() => { setDragId(null); setDrop(null); }}>
            {visible.map((g, v) => {
              const index = indexOf(g.id);
              const was = original.get(g.id);
              const moved = was !== undefined && was !== index;
              const isDrop = drop?.id === g.id && dragId !== g.id;
              return (
                <li
                  key={g.id}
                  draggable
                  onDragStart={(e) => {
                    setDragId(g.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    const r = e.currentTarget.getBoundingClientRect();
                    const after = e.clientY > r.top + r.height / 2;
                    if (drop?.id !== g.id || drop.after !== after) setDrop({ id: g.id, after });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    onDrop(g.id, drop?.after);
                    setDragId(null);
                    setDrop(null);
                  }}
                  className={`group relative flex items-center gap-2 border-b sm:gap-3 border-slate-800/80 px-3 py-2 transition-colors last:border-b-0 ${
                    dragId === g.id ? 'opacity-40' : moved ? 'bg-indigo-500/[0.06]' : 'hover:bg-slate-800/40'
                  }`}
                >
                  {isDrop && (
                    <span
                      className={`pointer-events-none absolute inset-x-2 h-0.5 rounded bg-indigo-400 ${
                        drop.after ? '-bottom-px' : '-top-px'
                      }`}
                    />
                  )}

                  <span
                    className="hidden cursor-grab text-slate-600 transition group-hover:text-slate-400 active:cursor-grabbing sm:inline"
                    title="Drag to reorder"
                  >
                    <GripVertical className="h-4 w-4" />
                  </span>

                  <PositionInput
                    value={index + 1}
                    max={total}
                    onCommit={(n) => place(g.id, n - 1)}
                  />

                  <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-md border border-slate-700 bg-slate-950">
                    {g.thumbnail_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={g.thumbnail_url} alt="" loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <ImageIcon className="h-4 w-4 text-slate-600" />
                    )}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-slate-100">
                      {g.name ?? g.label}
                    </span>
                    <span className="block truncate text-xs text-slate-500">
                      {g.provider || 'No provider'}
                      {moved && (
                        <span className="ml-2 text-indigo-300">was #{was + 1}</span>
                      )}
                    </span>
                  </span>

                  {/* Phones: 2×2 block so the name keeps its width; desktop: one row, dimmed until hover */}
                  <span className="grid shrink-0 grid-cols-2 gap-0.5 sm:flex sm:items-center sm:opacity-60 sm:transition sm:group-hover:opacity-100">
                    <IconBtn title="Move to top" icon={ChevronsUp} disabled={index === 0} onClick={() => place(g.id, 0)} />
                    <IconBtn title="Move up" icon={ArrowUp} disabled={v === 0} onClick={() => step(g.id, -1)} />
                    <IconBtn title="Move down" icon={ArrowDown} disabled={v === visible.length - 1} onClick={() => step(g.id, 1)} />
                    <IconBtn title="Move to bottom" icon={ChevronsDown} disabled={index === total - 1} onClick={() => place(g.id, total - 1)} />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}

function IconBtn({ icon: Icon, title, disabled, onClick }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="grid h-7 w-7 place-items-center rounded-md text-slate-400 sm:h-8 sm:w-8 transition hover:bg-slate-800 hover:text-white disabled:pointer-events-none disabled:opacity-25"
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}

/** Position box: type a number and press Enter (or leave the box) to jump there. */
function PositionInput({ value, max, onCommit }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);

  const commit = () => {
    const n = parseInt(draft, 10);
    if (Number.isFinite(n) && n >= 1 && n !== value) onCommit(Math.min(n, max));
    else setDraft(String(value));
  };

  return (
    <input
      inputMode="numeric"
      value={draft}
      title="Type a position and press Enter"
      aria-label="Position"
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(String(value));
          e.currentTarget.blur();
        }
      }}
      className="w-12 shrink-0 rounded-md border border-transparent bg-slate-950/60 px-1 py-1 text-center text-xs font-semibold tabular-nums text-slate-300 transition hover:border-slate-700 focus:border-indigo-500 focus:outline-none"
    />
  );
}
