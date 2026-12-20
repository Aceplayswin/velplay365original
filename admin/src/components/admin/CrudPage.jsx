'use client';

/**
 * A search-plus-create screen for the simple configuration lists.
 *
 * The reference splits several of these across separate "Register X" and
 * "X List" pages. Here they collapse into one: the list is the page, and
 * creating or editing happens in a modal over it.
 *
 * `formFields` entries:
 *   { name, label, type?, default?, required?, placeholder?, hint?, full?, key?, showWhen? }
 *   type: 'text' (default) | 'number' | 'select' (+options) | 'toggle' |
 *         'textarea' (+rows) | 'image' (URL-or-upload picker) | 'section'
 *         (a full-width heading with no value — groups the fields after it) |
 *         'hidden' (renders nothing; always submits the constant `value`, so a
 *         screen can pin a column the operator should not have to think about)
 *   showWhen(form): render the field only while it returns true. A value
 *     typed under one branch of a conditional form must not survive a switch to
 *     another branch, so hidden text fields are submitted as '' (the API stores
 *     NULL) rather than whatever was last typed.
 *   key: React key for when the same `name` appears under several showWhen
 *     branches with different labels; only one branch is visible at a time, so
 *     they still share a single form value.
 *
 * Optional layout props (UI only — fetching and saving are unchanged):
 *   summary(rows, total) → SummaryStrip cells; default Total / Active / Inactive
 *     (Active / Inactive count the rows on screen, from the status column).
 *   statusFilter: { name, items: [{ key, label, dot? }] } → StatusChips in the
 *     table header that set one server filter directly (key '' = all).
 *   mobileCard(row, { openEdit }) → custom phone card (default: built from columns).
 *   itemLabel: singular noun for the edit modal title ("payment method").
 *   Clicking a row opens Edit.
 */

import { useMemo, useState } from 'react';
import { PlusCircle, Pencil, Inbox } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  AdminShell,
  Button,
  Field,
  ImageUploadField,
  Input,
  Select,
  Textarea,
  Toggle,
  toast,
  CardDetails,
  CardAction,
} from '@/components/admin/AdminShell';
import {
  FilterPanel,
  ResultTable,
  useBackofficeData,
} from '@/components/admin/Backoffice';
import { Modal } from '@/components/admin/AdminShell';
import { SummaryStrip, StatusChips } from '@/components/admin/DetailUI';
import { ToggleRow } from '@/components/admin/SettingsUI';

const isInput = (f) => f.type !== 'section' && f.type !== 'hidden';
const isHidden = (f) => f.type === 'hidden';
const isVisible = (f, form) => (typeof f.showWhen === 'function' ? f.showWhen(form) : true);
// Literal class names so Tailwind keeps them.
// 3 cells use 3 columns on phones too, so no cell is left alone on a row.
const SUMMARY_COLS = { 1: 'grid-cols-1', 2: 'sm:grid-cols-2', 3: 'grid-cols-3', 4: 'sm:grid-cols-4' };
const fieldKey = (f) => f.key ?? f.name ?? `section-${f.label}`;

export default function CrudPage({
  title,
  subtitle,
  path,
  createPath,
  filterFields = [],
  columns,
  formFields,
  tableTitle,
  createLabel = 'Add new',
  toRow,
  pageSize = 25,
  summary,
  statusFilter,
  mobileCard: customCard,
  itemLabel,
  emptyIcon = Inbox,
}) {
  const blankFilters = useMemo(
    () => filterFields.reduce((a, f) => ({ ...a, [f.name]: '' }), {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const blankForm = useMemo(
    () =>
      formFields.filter(isInput).reduce(
        (a, f) => ({ ...a, [f.name]: f.default ?? (f.type === 'toggle' ? true : '') }),
        {},
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [draft, setDraft] = useState(blankFilters);
  const [applied, setApplied] = useState(blankFilters);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(blankForm);
  const [busy, setBusy] = useState(false);

  const { data, loading, error, reload } = useBackofficeData(path, applied, {
    page,
    pageSize,
  });

  const openCreate = () => {
    setEditing(null);
    setForm(blankForm);
    setOpen(true);
  };

  const openEdit = (row) => {
    setEditing(row);
    setForm(toRow ? toRow(row) : { ...blankForm, ...row });
    setOpen(true);
  };

  const setValue = (name, value) => setForm((s) => ({ ...s, [name]: value }));

  // Everything currently on screen, plus '' for text-like fields that belong
  // only to hidden branches (a name shown under several branches counts as
  // visible if any of them is). Toggles keep their value either way.
  const buildPayload = () => {
    const inputs = formFields.filter(isInput);
    const visible = new Set(inputs.filter((f) => isVisible(f, form)).map((f) => f.name));
    const payload = { ...form };
    inputs.forEach((f) => {
      if (!visible.has(f.name) && f.type !== 'toggle') payload[f.name] = '';
    });
    // Pinned constants win over whatever an edited row supplied, which is the
    // point of them: the screen asserts the value on every save.
    formFields.filter(isHidden).forEach((f) => {
      payload[f.name] = f.value;
    });
    return payload;
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = JSON.stringify(buildPayload());
      if (editing) {
        await adminApi(`${path}/${editing.id}`, { method: 'PATCH', body });
        toast.success('Saved');
      } else {
        await adminApi(createPath, { method: 'POST', body });
        toast.success('Created');
      }
      setOpen(false);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Status filter chips write straight into the applied filters (no Search
  // click needed); the draft follows so Clear / Search stay in step.
  const setStatus = (key) => {
    setPage(0);
    setDraft((d) => ({ ...d, [statusFilter.name]: key }));
    setApplied((a) => ({ ...a, [statusFilter.name]: key }));
  };

  const allColumns = [
    ...columns,
    {
      key: 'actions',
      label: '',
      sortable: false,
      render: (r) => (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" icon={Pencil} onClick={() => openEdit(r)}>
            Edit
          </Button>
        </div>
      ),
    },
  ];

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;

  // Phone card: name (or first column) as the heading, the status column as
  // its badge, every other column in the shared details list, then Edit.
  const headCol = columns.find((c) => c.key === 'name') ?? columns.find((c) => c.key !== 'id') ?? columns[0];
  const statusCol = columns.find((c) => ['is_active', 'is_visible', 'status'].includes(c.key));
  const detailCols = columns.filter((c) => c !== headCol && c !== statusCol && c.label);
  const show = (c, r) => (c.render ? c.render(r) : r[c.key] ?? '—');
  const defaultCard = (r) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-all text-sm font-semibold text-white">{show(headCol, r)}</p>
        {statusCol && <div className="shrink-0">{show(statusCol, r)}</div>}
      </div>
      <CardDetails items={detailCols.map((c) => [c.label, show(c, r)])} />
      <div className="mt-3 grid grid-cols-1 gap-2">
        <CardAction icon={Pencil} onClick={() => openEdit(r)}>
          Edit
        </CardAction>
      </div>
    </>
  );
  const mobileCard = customCard ? (r) => customCard(r, { openEdit }) : defaultCard;

  // Summary strip: label + value only.
  const activeOnPage = statusCol ? rows.filter((r) => !!r[statusCol.key]).length : null;
  const summaryCells = summary
    ? summary(rows, total)
    : [
        { label: 'Total', value: total.toLocaleString('en-IN') },
        ...(statusCol
          ? [
              { label: 'Active', value: activeOnPage, tone: 'text-emerald-400' },
              { label: 'Inactive', value: rows.length - activeOnPage, tone: 'text-slate-400' },
            ]
          : []),
      ];

  /* ---------------------------- modal form ---------------------------- */

  // Split the flat field list into boxes: fields before the first section go
  // in an untitled box, each section opens a new titled box.
  const groups = [];
  formFields.forEach((f) => {
    if (f.type === 'section') groups.push({ section: f, fields: [] });
    else if (!isHidden(f)) {
      if (!groups.length) groups.push({ section: null, fields: [] });
      groups[groups.length - 1].fields.push(f);
    }
  });

  const renderField = (f, stretch = false) => {
    if (!isVisible(f, form)) return null;
    const span = f.full || stretch ? 'sm:col-span-2' : '';

    if (f.type === 'image') {
      // ImageUploadField renders its own <Field>; wrapping it again would nest
      // two <label>s and break the click target.
      return (
        <div key={fieldKey(f)} className={`min-w-0 ${span}`}>
          <ImageUploadField
            label={f.label}
            value={form[f.name] ?? ''}
            onChange={(url) => setValue(f.name, url)}
            placeholder={f.placeholder}
          />
          {f.hint && <span className="mt-1.5 block text-xs text-slate-500">{f.hint}</span>}
        </div>
      );
    }

    if (f.type === 'toggle') {
      return (
        // Lined up with the inputs beside it: an invisible label row on top
        // (same height as a Field label), the box at input height, and any
        // hint underneath like a Field hint, so a neighbour's hint never
        // pushes it out of line.
        <div key={fieldKey(f)} className={`min-w-0 self-start ${span}`}>
          <span aria-hidden className="mb-1.5 hidden text-xs font-semibold uppercase tracking-wider sm:invisible sm:block">
            &nbsp;
          </span>
          <div className="[&>div]:flex [&>div]:h-[46px] [&>div]:items-center [&>div]:py-0 sm:[&>div]:h-[42px]">
            <ToggleRow checked={!!form[f.name]} onChange={(v) => setValue(f.name, v)} label={f.label} />
          </div>
          {f.hint && <span className="mt-1.5 block text-xs text-slate-500">{f.hint}</span>}
        </div>
      );
    }

    return (
      <Field key={fieldKey(f)} label={f.label} hint={f.hint} className={`min-w-0 ${span}`}>
        {f.type === 'select' ? (
          <Select
            value={form[f.name] ?? ''}
            onChange={(e) => setValue(f.name, e.target.value)}
            required={f.required}
          >
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        ) : f.type === 'textarea' ? (
          <Textarea
            rows={f.rows ?? 3}
            placeholder={f.placeholder}
            value={form[f.name] ?? ''}
            onChange={(e) => setValue(f.name, e.target.value)}
            required={f.required}
          />
        ) : (
          <Input
            type={f.type ?? 'text'}
            placeholder={f.placeholder}
            value={form[f.name] ?? ''}
            onChange={(e) => setValue(f.name, e.target.value)}
            required={f.required}
          />
        )}
      </Field>
    );
  };

  const renderGroup = (g, i) => {
    const visible = g.fields.filter((f) => isVisible(f, form));
    if (!visible.length) return null;
    // No empty half-slots in the 2-column grid: a half-width field left alone
    // on its row (odd count, or followed by a full-width field) stretches to
    // the full row.
    const stretch = new Set();
    let open = null; // half field sitting alone in the left column
    visible.forEach((f) => {
      if (f.full) {
        if (open) stretch.add(open);
        open = null;
      } else {
        open = open ? null : f;
      }
    });
    if (open) stretch.add(open);
    return (
      <section
        key={g.section ? fieldKey(g.section) : `group-${i}`}
        className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/40 p-3 sm:p-4"
      >
        {g.section && (
          <div className="mb-3 border-b border-slate-800 pb-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">{g.section.label}</p>
            {g.section.hint && <p className="mt-0.5 text-xs text-slate-500">{g.section.hint}</p>}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">{visible.map((f) => renderField(f, stretch.has(f)))}</div>
      </section>
    );
  };

  const addButton = (
    <Button icon={PlusCircle} onClick={openCreate} className="w-full justify-center sm:w-auto">
      {createLabel}
    </Button>
  );

  return (
    <AdminShell
      title={title}
      subtitle={subtitle}
      actions={<div className="hidden sm:flex">{addButton}</div>}
    >
      <div className="space-y-3 sm:space-y-4">
        {/* Phone: the create button sits full-width at the top (header copy is sm+). */}
        <div className="sm:hidden">{addButton}</div>

        <SummaryStrip
          cells={summaryCells}
          cols={SUMMARY_COLS[Math.min(summaryCells.length, 4)]}
        />

        {filterFields.length > 0 && (
          <FilterPanel
            fields={filterFields}
            values={draft}
            onChange={(name, value) => setDraft((d) => ({ ...d, [name]: value }))}
            onSearch={() => {
              setPage(0);
              setApplied(draft);
            }}
            onClear={() => {
              setDraft(blankFilters);
              setApplied(blankFilters);
              setPage(0);
            }}
            busy={loading}
          />
        )}

        <ResultTable
          title={tableTitle ?? title}
          actions={
            statusFilter && (
              <StatusChips
                items={statusFilter.items}
                value={applied[statusFilter.name] ?? ''}
                onChange={setStatus}
              />
            )
          }
          columns={allColumns}
          rows={data?.rows}
          mobileCard={mobileCard}
          onRowClick={openEdit}
          loading={loading}
          error={error}
          onRetry={reload}
          total={total}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          emptyIcon={emptyIcon}
        />
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={editing ? `Edit ${itemLabel ?? title}` : createLabel}
        size="lg"
        footer={
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">
            <Button variant="secondary" onClick={() => setOpen(false)} className="justify-center">
              Cancel
            </Button>
            <Button form="crud-form" type="submit" busy={busy} className="justify-center">
              {editing ? 'Save changes' : 'Create'}
            </Button>
          </div>
        }
      >
        <form id="crud-form" onSubmit={submit} className="space-y-3 sm:space-y-4">
          {groups.map(renderGroup)}
        </form>
      </Modal>
    </AdminShell>
  );
}
