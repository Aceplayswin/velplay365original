'use client';

import { useMemo, useState } from 'react';
import { Image as ImageIcon, Plus, Pencil, Trash2, ExternalLink, ArrowUp, ArrowDown } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  AdminShell,
  DataTable,
  StatusBadge,
  Button,
  Modal,
  toast,
  useAdminData,
  CardDetails,
  CardAction,
} from '@/components/admin/AdminShell';
import { SummaryStrip, StatusChips } from '@/components/admin/DetailUI';
import { ToggleRow } from '@/components/admin/SettingsUI';
import {
  CardFormFields,
  cardFieldsFromRow,
  emptyCardFields,
  isSplit,
  layoutColumn,
  validateCardFields,
} from '@/components/admin/SplitLayoutFields';

const emptyPoster = {
  ...emptyCardFields,
  sort_order: 0,
  status: 'active',
};

export default function AdminPromotionsPage() {
  const { data: posters, loading, reload } = useAdminData('/api/v1/admin/promotion-posters');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyPoster);
  const [busy, setBusy] = useState(false);
  // id of the promotion whose order is currently being changed, so we can disable
  // its arrows and avoid double-submits while the swap is in flight.
  const [reordering, setReordering] = useState(null);

  // The API already returns promotions in display order (sort_order, id); keep a
  // stable copy so the up/down arrows operate on exactly what's on screen.
  const ordered = useMemo(
    () =>
      [...(posters ?? [])].sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0),
      ),
    [posters],
  );

  const save = async (e) => {
    e.preventDefault();
    const problem = validateCardFields(form, 'promotion');
    if (problem) {
      toast.error(problem);
      return;
    }
    setBusy(true);
    try {
      if (editing === 'new') {
        await adminApi('/api/v1/admin/promotion-posters/create', { method: 'POST', body: JSON.stringify(form) });
        toast.success('Promotion created');
      } else {
        await adminApi(`/api/v1/admin/promotion-posters/${editing}`, { method: 'PATCH', body: JSON.stringify(form) });
        toast.success('Promotion updated');
      }
      setEditing(null);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id) => {
    if (!window.confirm('Delete this promotion? This cannot be undone.')) return;
    try {
      await adminApi(`/api/v1/admin/promotion-posters/${id}`, { method: 'DELETE' });
      toast.success('Promotion deleted');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  // Move a promotion one place up (-1) or down (+1). Because the
  // saved sort_order values may be duplicated (everything defaults to 0), we
  // re-number the whole list sequentially and only persist the two rows whose
  // position actually changed — deterministic regardless of prior values.
  const move = async (index, dir) => {
    const target = index + dir;
    if (target < 0 || target >= ordered.length) return;

    const next = [...ordered];
    [next[index], next[target]] = [next[target], next[index]];

    // New sequential order (0..n-1) for the reordered list.
    const updates = next
      .map((b, i) => ({ id: b.id, sort_order: i, prev: b.sort_order ?? 0 }))
      .filter((u) => u.sort_order !== u.prev);

    setReordering(next[target].id);
    try {
      await Promise.all(
        updates.map((u) =>
          adminApi(`/api/v1/admin/promotion-posters/${u.id}`, {
            method: 'PATCH',
            body: JSON.stringify({ sort_order: u.sort_order }),
          }),
        ),
      );
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setReordering(null);
    }
  };

  const openNew = () => {
    setForm(emptyPoster);
    setEditing('new');
  };

  const openEdit = (r) => {
    setForm({
      ...cardFieldsFromRow(r),
      sort_order: r.sort_order ?? 0,
      status: r.status,
    });
    setEditing(r.id);
  };

  // Status chips filter the list on screen; the position number and arrows
  // still work on the full order.
  const [status, setStatus] = useState('all');
  const counts = useMemo(() => {
    const c = { all: ordered.length, active: 0, draft: 0, linked: 0 };
    ordered.forEach((b) => {
      if (b.status === 'active') c.active += 1;
      else c.draft += 1;
      if (b.link_url) c.linked += 1;
    });
    return c;
  }, [ordered]);
  const shown = useMemo(
    () =>
      status === 'all'
        ? ordered
        : ordered.filter((b) => (status === 'active' ? b.status === 'active' : b.status !== 'active')),
    [ordered, status],
  );

  const isBusy = reordering !== null;
  const posOf = (r) => ordered.findIndex((b) => b.id === r.id);

  const arrowCls =
    'grid place-items-center rounded-md border border-slate-700 text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent';

  const columns = [
    {
      key: 'sort_order',
      label: '#',
      sortable: false,
      render: (r) => {
        const index = posOf(r);
        return (
          <div className="flex items-center gap-1.5">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-800 text-xs font-bold text-slate-200">
              {index + 1}
            </span>
            <button type="button" aria-label="Move up" title="Move up" disabled={isBusy || index === 0} onClick={() => move(index, -1)} className={`${arrowCls} h-8 w-7`}>
              <ArrowUp className="h-3.5 w-3.5" />
            </button>
            <button type="button" aria-label="Move down" title="Move down" disabled={isBusy || index === ordered.length - 1} onClick={() => move(index, 1)} className={`${arrowCls} h-8 w-7`}>
              <ArrowDown className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      },
    },
    {
      key: 'image_url',
      label: 'Poster',
      render: (r) => (
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid h-14 w-24 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-700 bg-slate-950">
            {r.image_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={r.image_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <ImageIcon className="h-4 w-4 text-slate-600" />
            )}
          </span>
          <div className="min-w-0">
            <p className="truncate font-semibold text-white">{r.title || <span className="text-slate-500">Untitled</span>}</p>
            {isSplit(r.layout) && r.description && (
              <p className="max-w-[300px] truncate text-xs text-slate-500">{r.description}</p>
            )}
          </div>
        </div>
      ),
    },
    layoutColumn,
    {
      key: 'link_url',
      label: 'Links to',
      render: (r) =>
        r.link_url ? (
          <a
            href={r.link_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-w-0 max-w-[220px] items-center gap-1 text-xs text-indigo-300 hover:underline"
          >
            <ExternalLink className="h-3 w-3 shrink-0" />
            <span className="truncate">{r.link_url}</span>
          </a>
        ) : (
          <span className="text-xs text-slate-500">Not clickable</span>
        ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'actions',
      label: '',
      sortable: false,
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          <Button variant="secondary" size="sm" icon={Pencil} onClick={() => openEdit(r)}>
            Edit
          </Button>
          <Button variant="secondary" size="sm" icon={Trash2} onClick={() => remove(r.id)} aria-label="Delete" title="Delete" />
        </div>
      ),
    },
  ];

  const addButton = (
    <Button icon={Plus} onClick={openNew} className="w-full justify-center sm:w-auto">
      Add promotion
    </Button>
  );

  return (
    <AdminShell
      title="Promotions"
      subtitle="Web /promotions page"
      actions={<div className="hidden sm:flex">{addButton}</div>}
    >
      <div className="space-y-3 sm:space-y-4">
        <div className="sm:hidden">{addButton}</div>

        <SummaryStrip
          cells={[
            { label: 'Promotions', value: counts.all },
            { label: 'Active', value: counts.active, tone: 'text-emerald-400' },
            { label: 'Draft', value: counts.draft, tone: 'text-slate-400' },
            { label: 'Clickable', value: counts.linked, tone: 'text-indigo-300' },
          ]}
        />

        <DataTable
          stickyHeader
          columns={columns}
          rows={shown}
          onRowClick={openEdit}
          toolbar={
            <StatusChips
              value={status}
              onChange={setStatus}
              items={[
                { key: 'all', label: 'All', count: counts.all },
                { key: 'active', label: 'Active', count: counts.active, dot: 'bg-emerald-400' },
                { key: 'draft', label: 'Draft', count: counts.draft, dot: 'bg-slate-500' },
              ]}
            />
          }
          mobileCard={(r) => {
            const index = posOf(r);
            return (
              <>
                {/* Poster preview, with its position on /promotions */}
                <div className="relative -mx-3 -mt-3 mb-3 aspect-[16/7] overflow-hidden rounded-t-xl border-b border-slate-800 bg-slate-950">
                  {r.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.image_url} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="grid h-full w-full place-items-center">
                      <ImageIcon className="h-6 w-6 text-slate-600" />
                    </span>
                  )}
                  <span className="absolute left-2 top-2 grid h-7 min-w-[1.75rem] place-items-center rounded-md bg-slate-950/80 px-1.5 text-xs font-bold text-white ring-1 ring-white/10 backdrop-blur">
                    {index + 1}
                  </span>
                </div>

                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold text-white">
                      {r.title || <span className="text-slate-500">Untitled</span>}
                    </p>
                    {isSplit(r.layout) && r.description && (
                      <p className="line-clamp-2 break-words text-xs text-slate-500">{r.description}</p>
                    )}
                  </div>
                  <div className="shrink-0">
                    <StatusBadge status={r.status} />
                  </div>
                </div>

                <CardDetails
                  items={[
                    ['Layout', layoutColumn.render(r)],
                    ['Links to', r.link_url ? <span className="break-all text-indigo-300">{r.link_url}</span> : 'Not clickable'],
                  ]}
                />

                <div className="mt-3 grid grid-cols-[auto_auto_1fr_1fr] gap-2">
                  <button type="button" aria-label="Move up" disabled={isBusy || index === 0} onClick={() => move(index, -1)} className={`${arrowCls} h-9 w-9 rounded-lg`}>
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button type="button" aria-label="Move down" disabled={isBusy || index === ordered.length - 1} onClick={() => move(index, 1)} className={`${arrowCls} h-9 w-9 rounded-lg`}>
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <CardAction icon={Pencil} onClick={() => openEdit(r)}>
                    Edit
                  </CardAction>
                  <CardAction icon={Trash2} tone="danger" onClick={() => remove(r.id)}>
                    Delete
                  </CardAction>
                </div>
              </>
            );
          }}
          loading={loading}
          searchable
          searchKeys={['title', 'description', 'link_url']}
          searchPlaceholder="Search promotions…"
          noun="promotion"
          emptyIcon={ImageIcon}
          emptyMessage={status === 'all' ? 'No promotions yet' : `No ${status} promotions`}
        />
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add promotion' : 'Edit promotion'}
        size="lg"
        footer={
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">
            <Button variant="secondary" onClick={() => setEditing(null)} className="justify-center">Cancel</Button>
            <Button form="promo-form" type="submit" disabled={busy} className="justify-center">{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        }
      >
        <form id="promo-form" onSubmit={save} className="grid min-w-0 gap-4">
          <CardFormFields
            form={form}
            setForm={setForm}
            noun="promotion"
            imageId="promo-image"
            imagePlaceholder="https://… (offer image)"
            linkLabel="Link URL (optional)"
          />
          <ToggleRow
            checked={form.status === 'active'}
            onChange={(v) => setForm({ ...form, status: v ? 'active' : 'draft' })}
            label={form.status === 'active' ? 'Active (visible on site)' : 'Draft (hidden)'}
            hint="Set order from the list"
          />
        </form>
      </Modal>
    </AdminShell>
  );
}
