'use client';

/**
 * Shared building blocks for the reference-parity backoffice screens.
 *
 * Nearly every reference screen is the same shape: a "filter panel" of inputs
 * above a results table, with Search / Cancel. `SearchPage` renders that shape
 * against the existing admin theme, so the pages themselves only declare their
 * own fields and columns.
 *
 * Everything visual here composes the primitives already exported by
 * AdminShell — no new colours, radii or spacing are introduced.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Hash, ListFilter, Loader2, Search, X, Inbox } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  AdminShell,
  Button,
  Card,
  DataTable,
  ErrorState,
  Field,
  Input,
  Select,
  inr,
  fmtDate,
} from '@/components/admin/AdminShell';

/* ----------------------------- query helpers ---------------------------- */

/** Drop blank values so an untouched filter never narrows the query. */
export function toQuery(filters = {}, extra = {}) {
  const params = new URLSearchParams();
  Object.entries({ ...filters, ...extra }).forEach(([key, value]) => {
    if (value === '' || value === null || value === undefined) return;
    params.set(key, String(value));
  });
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Fetch a backoffice endpoint whenever `applied` filters or paging change.
 *
 * Responses are guarded by request sequence: a slow earlier request that
 * resolves after a newer one is discarded rather than overwriting fresher
 * rows.
 */
export function useBackofficeData(path, applied, { page = 0, pageSize = 25, enabled = true } = {}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(Boolean(enabled));
  const [error, setError] = useState(null);
  const seq = useRef(0);

  const query = useMemo(
    () => toQuery(applied, { limit: pageSize, offset: page * pageSize }),
    [applied, page, pageSize],
  );

  const load = useCallback(() => {
    if (!enabled) return;
    const ticket = ++seq.current;
    setLoading(true);
    setError(null);
    adminApi(`${path}${query}`)
      .then((res) => {
        if (ticket !== seq.current) return; // a newer request is in flight
        setData(res);
      })
      .catch((e) => {
        if (ticket !== seq.current) return;
        setError(e.message);
      })
      .finally(() => {
        if (ticket === seq.current) setLoading(false);
      });
  }, [path, query, enabled]);

  useEffect(() => {
    load();
  }, [load]);

  return { data, loading, error, reload: load, setData };
}

/* ------------------------------ filter panel ---------------------------- */

/**
 * The reference "filter panel": a responsive grid of inputs with Search and
 * Cancel. `fields` describes the inputs so a page never repeats the wiring.
 */
const FIELD_ICON = { select: ListFilter, date: Calendar, number: Hash };

/**
 * Compact search bar for short filter sets (up to three fields): each field is
 * one bordered control with its label and an icon inside, and Search / Clear
 * share its height at the end of the row. Stacks on phones.
 */
function InlineFilterBar({ fields, values, onChange, onClear, busy }) {
  const control =
    'h-full min-w-0 flex-1 bg-transparent py-2.5 pr-3 text-base text-white outline-none placeholder-slate-500 [color-scheme:dark] sm:text-sm';
  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-stretch">
      <div className={`grid min-w-0 flex-1 gap-2 ${fields.length > 1 ? 'sm:grid-cols-2' : ''} ${fields.length > 2 ? 'lg:grid-cols-3' : ''}`}>
        {fields.map((f) => {
          const Icon = FIELD_ICON[f.type] ?? Search;
          return (
            <label
              key={f.name}
              className="flex min-w-0 items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-950 pl-3 transition focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 hover:border-slate-600"
            >
              <Icon className="h-4 w-4 shrink-0 text-slate-500" />
              <span className="shrink-0 whitespace-nowrap text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {f.label}
              </span>
              <span className="h-5 w-px shrink-0 bg-slate-800" aria-hidden />
              {f.type === 'select' ? (
                <select
                  value={values[f.name] ?? ''}
                  onChange={(e) => onChange(f.name, e.target.value)}
                  className={`${control} cursor-pointer font-medium`}
                >
                  {(f.options ?? []).map((o) => (
                    <option key={o.value} value={o.value} className="bg-slate-900">
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={f.type ?? 'text'}
                  placeholder={f.placeholder}
                  value={values[f.name] ?? ''}
                  onChange={(e) => onChange(f.name, e.target.value)}
                  className={control}
                  {...(f.inputProps ?? {})}
                />
              )}
            </label>
          );
        })}
      </div>
      <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex">
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-indigo-500 bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
          Search
        </button>
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
          Clear
        </button>
      </div>
    </div>
  );
}

export function FilterPanel({ fields, values, onChange, onSearch, onClear, busy, children }) {
  const submit = (e) => {
    e.preventDefault();
    onSearch?.();
  };

  // A short filter set becomes a one-row search bar; longer sets keep the
  // labelled grid with the buttons underneath.
  if (fields.length <= 3 && !children) {
    return (
      <Card className="p-2 sm:p-2.5">
        <form onSubmit={submit}>
          <InlineFilterBar fields={fields} values={values} onChange={onChange} onClear={onClear} busy={busy} />
        </form>
      </Card>
    );
  }

  return (
    <Card className="p-3.5 sm:p-5">
      <form onSubmit={submit}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
          {fields.map((f) => (
            <Field key={f.name} label={f.label} className={f.span ? 'sm:col-span-2' : ''}>
              {f.type === 'select' ? (
                <Select
                  value={values[f.name] ?? ''}
                  onChange={(e) => onChange(f.name, e.target.value)}
                >
                  {(f.options ?? []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              ) : (
                <Input
                  type={f.type ?? 'text'}
                  placeholder={f.placeholder}
                  value={values[f.name] ?? ''}
                  onChange={(e) => onChange(f.name, e.target.value)}
                  {...(f.inputProps ?? {})}
                />
              )}
            </Field>
          ))}
        </div>

        {children}

        <div className="mt-4 grid grid-cols-2 gap-2 sm:mt-5 sm:flex sm:flex-wrap sm:items-center">
          <Button type="submit" icon={Search} busy={busy}>
            Search
          </Button>
          <Button type="button" variant="secondary" icon={X} onClick={onClear}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** A date-range pair rendered as one field, as the reference "Period" control. */
export function periodFields(fromName = 'dateFrom', toName = 'dateTo', label = 'Period') {
  return [
    { name: fromName, label: `${label} from`, type: 'date' },
    { name: toName, label: `${label} to`, type: 'date' },
  ];
}

/* ------------------------------ results table --------------------------- */

/**
 * Server-paged results table.
 *
 * DataTable pages client-side over the rows it is given; here the server has
 * already paged, so its own pagination is switched off and the page controls
 * below drive the request instead.
 */
export function ResultTable({
  title,
  columns,
  rows,
  loading,
  error,
  onRetry,
  total = 0,
  page = 0,
  pageSize = 25,
  onPageChange,
  emptyMessage = 'No Records Found',
  emptyHint,
  actions,
  note,
  // Optional phone layout for each row (see DataTable's mobileCard).
  mobileCard,
  // Optional row click (DataTable ignores clicks on buttons / inputs).
  onRowClick,
  emptyIcon = Inbox,
  // Fixed headings (+ totals row) with the rows scrolling inside, like /users.
  // On by default: every ResultTable is a full-page list.
  stickyHeader = true,
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);

  return (
    <Card className="overflow-hidden">
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3.5 sm:px-5 sm:py-4">
          <div>
            <h2 className="font-display text-sm font-bold text-white">{title}</h2>
            {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
          </div>
          {actions}
        </div>
      )}

      {error ? (
        <div className="p-3 sm:p-5">
          <ErrorState message={error} onRetry={onRetry} />
        </div>
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={rows ?? []}
            loading={loading}
            embedded
            mobileCard={mobileCard}
            onRowClick={onRowClick}
            stickyHeader={stickyHeader}
            paginate={false}
            serialNumber={false}
            emptyMessage={emptyMessage}
            emptyHint={emptyHint}
            emptyIcon={emptyIcon}
          />

          {/* Server-side pager. Hidden while a single page covers everything. */}
          {total > pageSize && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-4 py-3 sm:gap-3 sm:px-5">
              <p className="text-xs text-slate-500">
                Showing {from}–{to} of {total}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page === 0 || loading}
                  onClick={() => onPageChange?.(page - 1)}
                >
                  Previous
                </Button>
                <span className="text-xs text-slate-400">
                  Page {page + 1} of {pages}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page + 1 >= pages || loading}
                  onClick={() => onPageChange?.(page + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}

          {total > 0 && total <= pageSize && (
            <div className="border-t border-slate-800 px-4 py-3 sm:px-5">
              <p className="text-xs text-slate-500">Total Records : ({total})</p>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/* ------------------------------- whole page ----------------------------- */

/**
 * A complete reference screen: filter panel, optional summary, results table.
 *
 * The reference splits some flows across several pages (search on one, create
 * on another). Here they collapse into one screen — `actions` carries the
 * create button and the page renders its own modal.
 */
export function SearchPage({
  title,
  subtitle,
  path,
  fields,
  columns,
  initialFilters = {},
  pageSize = 25,
  tableTitle,
  emptyMessage,
  emptyHint,
  actions,
  summary,
  note,
  transform,
  children,
  headerActions,
}) {
  const blank = useMemo(
    () => fields.reduce((acc, f) => ({ ...acc, [f.name]: '' }), { ...initialFilters }),
    // Field lists are declared inline per page and never change at runtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [draft, setDraft] = useState(blank);
  const [applied, setApplied] = useState(blank);
  const [page, setPage] = useState(0);

  const { data, loading, error, reload } = useBackofficeData(path, applied, {
    page,
    pageSize,
  });

  const setField = (name, value) => setDraft((d) => ({ ...d, [name]: value }));

  const search = () => {
    setPage(0); // a new filter set always starts from the first page
    setApplied(draft);
  };

  const clear = () => {
    setDraft(blank);
    setApplied(blank);
    setPage(0);
  };

  const rows = transform ? transform(data) : data?.rows;

  return (
    <AdminShell title={title} subtitle={subtitle} actions={headerActions}>
      <div className="space-y-3 sm:space-y-5">
        <FilterPanel
          fields={fields}
          values={draft}
          onChange={setField}
          onSearch={search}
          onClear={clear}
          busy={loading}
        />

        {summary?.(data)}

        <ResultTable
          title={tableTitle ?? title}
          columns={columns}
          rows={rows}
          loading={loading}
          error={error}
          onRetry={reload}
          total={data?.total ?? 0}
          page={page}
          pageSize={pageSize}
          onPageChange={setPage}
          emptyMessage={emptyMessage}
          emptyHint={emptyHint}
          actions={actions}
          note={note}
        />

        {children}
      </div>
    </AdminShell>
  );
}

/* ------------------------------ shared columns -------------------------- */

export const col = {
  date: (key = 'date', label = 'Date') => ({
    key,
    label,
    render: (r) => fmtDate(r[key]),
  }),
  money: (key, label) => ({
    key,
    label,
    render: (r) => inr(r[key]),
  }),
  /** Money that reads green when positive and red when negative. */
  signed: (key, label) => ({
    key,
    label,
    render: (r) => (
      <span className={Number(r[key]) >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
        {inr(r[key])}
      </span>
    ),
  }),
  text: (key, label) => ({
    key,
    label,
    render: (r) => r[key] ?? '—',
  }),
  number: (key, label) => ({
    key,
    label,
    render: (r) => Number(r[key] ?? 0).toLocaleString('en-IN'),
  }),
  percent: (key, label) => ({
    key,
    label,
    render: (r) => `${Number(r[key] ?? 0)}%`,
  }),
};
