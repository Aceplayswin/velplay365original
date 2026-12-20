'use client';

import { useMemo, useState } from 'react';
import { HelpCircle, Plus, Pencil, Trash2, ArrowUp, ArrowDown } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  AdminShell,
  DataTable,
  StatusBadge,
  Button,
  Modal,
  Field,
  Input,
  Textarea,
  toast,
  useAdminData,
  CardAction,
} from '@/components/admin/AdminShell';
import { SummaryStrip, StatusChips } from '@/components/admin/DetailUI';
import { ToggleRow } from '@/components/admin/SettingsUI';

const emptyFaq = {
  question: '',
  answer: '',
  sort_order: 0,
  status: 'active',
};

export default function AdminFaqsPage() {
  const { data: faqs, loading, reload } = useAdminData('/api/v1/admin/faqs');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyFaq);
  const [busy, setBusy] = useState(false);
  // id of the FAQ whose order is being changed, so its arrows disable while the
  // swap is in flight and we avoid double-submits.
  const [reordering, setReordering] = useState(null);

  // The API already returns FAQs in display order (sort_order, id); keep a stable
  // copy so the up/down arrows operate on exactly what's on screen.
  const ordered = useMemo(
    () =>
      [...(faqs ?? [])].sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (a.id ?? 0) - (b.id ?? 0),
      ),
    [faqs],
  );

  const save = async (e) => {
    e.preventDefault();
    if (!form.question.trim()) {
      toast.error('A question is required');
      return;
    }
    if (!form.answer.trim()) {
      toast.error('An answer is required');
      return;
    }
    setBusy(true);
    try {
      if (editing === 'new') {
        await adminApi('/api/v1/admin/faqs/create', { method: 'POST', body: JSON.stringify(form) });
        toast.success('FAQ created');
      } else {
        await adminApi(`/api/v1/admin/faqs/${editing}`, { method: 'PATCH', body: JSON.stringify(form) });
        toast.success('FAQ updated');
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
    if (!window.confirm('Delete this FAQ? This cannot be undone.')) return;
    try {
      await adminApi(`/api/v1/admin/faqs/${id}`, { method: 'DELETE' });
      toast.success('FAQ deleted');
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  // Move a FAQ one place up (-1) or down (+1). Because saved sort_order values may
  // be duplicated, we re-number the whole list sequentially and only persist the
  // rows whose position actually changed — deterministic regardless of prior state.
  const move = async (index, dir) => {
    const target = index + dir;
    if (target < 0 || target >= ordered.length) return;

    const next = [...ordered];
    [next[index], next[target]] = [next[target], next[index]];

    const updates = next
      .map((f, i) => ({ id: f.id, sort_order: i, prev: f.sort_order ?? 0 }))
      .filter((u) => u.sort_order !== u.prev);

    setReordering(next[target].id);
    try {
      await Promise.all(
        updates.map((u) =>
          adminApi(`/api/v1/admin/faqs/${u.id}`, {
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
    setForm(emptyFaq);
    setEditing('new');
  };

  const openEdit = (r) => {
    setForm({
      question: r.question || '',
      answer: r.answer || '',
      sort_order: r.sort_order ?? 0,
      status: r.status,
    });
    setEditing(r.id);
  };

  // Status chips filter the list on screen; position and arrows still work on
  // the full order.
  const [status, setStatus] = useState('all');
  const counts = useMemo(() => {
    const active = ordered.filter((f) => f.status === 'active').length;
    return { all: ordered.length, active, draft: ordered.length - active };
  }, [ordered]);
  const shown = useMemo(
    () =>
      status === 'all'
        ? ordered
        : ordered.filter((f) => (status === 'active' ? f.status === 'active' : f.status !== 'active')),
    [ordered, status],
  );

  const isBusy = reordering !== null;
  const posOf = (r) => ordered.findIndex((f) => f.id === r.id);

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
      key: 'question',
      label: 'Question',
      render: (r) => (
        <div className="flex min-w-0 max-w-[640px] items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-300 ring-1 ring-inset ring-indigo-500/20">
            <HelpCircle className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold text-white">{r.question}</p>
            <p className="mt-0.5 line-clamp-1 text-xs text-slate-400">{r.answer}</p>
          </div>
        </div>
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
      Add FAQ
    </Button>
  );

  return (
    <AdminShell
      title="FAQs"
      subtitle="Frequently asked questions on the site"
      actions={<div className="hidden sm:flex">{addButton}</div>}
    >
      <div className="space-y-3 sm:space-y-4">
        <div className="sm:hidden">{addButton}</div>

        <SummaryStrip
          cols="grid-cols-3"
          cells={[
            { label: 'FAQs', value: counts.all },
            { label: 'Active', value: counts.active, tone: 'text-emerald-400' },
            { label: 'Draft', value: counts.draft, tone: 'text-slate-400' },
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
                <div className="flex items-start gap-3">
                  <span className="grid h-7 min-w-[1.75rem] shrink-0 place-items-center rounded-md bg-slate-800 px-1.5 text-xs font-bold text-slate-300">
                    {index + 1}
                  </span>
                  <p className="min-w-0 flex-1 break-words text-sm font-semibold leading-snug text-white">{r.question}</p>
                  <div className="shrink-0">
                    <StatusBadge status={r.status} />
                  </div>
                </div>

                {r.answer && (
                  <p className="mt-2 line-clamp-3 break-words rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2 text-xs leading-relaxed text-slate-400">
                    {r.answer}
                  </p>
                )}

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
          searchKeys={['question', 'answer']}
          searchPlaceholder="Search FAQs…"
          noun="FAQ"
          emptyIcon={HelpCircle}
          emptyMessage={status === 'all' ? 'No FAQs yet' : `No ${status} FAQs`}
        />
      </div>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add FAQ' : 'Edit FAQ'}
        size="lg"
        footer={
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">
            <Button variant="secondary" onClick={() => setEditing(null)} className="justify-center">Cancel</Button>
            <Button form="faq-form" type="submit" disabled={busy} className="justify-center">{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        }
      >
        <form id="faq-form" onSubmit={save} className="grid min-w-0 gap-4">
          <Field label="Question" hint={`${form.question.length}/300`}>
            <Input
              value={form.question}
              onChange={(e) => setForm({ ...form, question: e.target.value })}
              placeholder="e.g. How do I withdraw my winnings?"
              maxLength={300}
            />
          </Field>
          <Field label="Answer">
            <Textarea
              rows={6}
              value={form.answer}
              onChange={(e) => setForm({ ...form, answer: e.target.value })}
              placeholder="Answer shown when expanded…"
            />
          </Field>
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
