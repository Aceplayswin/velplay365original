'use client';

// Database — every database table, foreign keys resolved to readable columns.
//
// Each table opens in TableEditor, a spreadsheet over its rows. The Database
// grants decide what an account can do there: add rows ("Create"), change
// cells ("Edit") and delete rows ("Delete"), saved straight to the table; without
// them the sheet is read-only. Tables also download as CSV or Excel. Secret
// columns (passwords, tokens, keys) never leave the API.
//
// A sheet can open another table on top of itself: the rows still pointing at
// a row it wants to delete, the table an id points at, or a new row the app
// expects beside one just added. This page keeps those sheets as a stack;
// closing the top one returns to the one below with its unsaved work intact.

import { useMemo, useRef, useState } from 'react';
import { Eye, Search, ShieldCheck, Table2, X } from 'lucide-react';
import { API_URL } from '@/services/tenant';
import {
  AdminShell, Card, toast, useAdminData,
} from '@/components/admin/AdminShell';
import { SummaryStrip, StatusChips } from '@/components/admin/DetailUI';
import { TableEditor } from '@/components/admin/TableEditor';
import {
  FormatActions, Metric, OpenCard, SkeletonGrid, exportStamp, useExportDownload,
} from '@/components/admin/ExportCards';

// The audit, game-callback and login logs moved from MySQL to log files
// (api/core/file_log_store.py) and their tables were dropped. The API catalog
// still lists them, always empty, so they are left out here.
const RETIRED_TABLES = new Set([
  'affiliate_audit_logs',
  'agent_audit_logs',
  'game_callback_logs',
  'login_history',
]);

export default function AdminDatabasePage() {
  const { data: catalog, loading, reload } = useAdminData('/api/v1/admin/data/catalog');
  const { busy, grab } = useExportDownload();
  const [search, setSearch] = useState('');
  // Chips: all / tables with rows / empty tables.
  const [filter, setFilter] = useState('all');
  // Open sheets, bottom first: [{ id, table: catalog entry, view }]. Only the
  // last one is shown; the ones below keep their state until it closes.
  const [stack, setStack] = useState([]);
  const nextSheet = useRef(0);

  const downloadTable = (key, format) => grab(
    `table:${key}:${format}`,
    `${API_URL}/api/v1/admin/data/table/${key}/export?format=${format}`,
    `${key}-${exportStamp()}.${format}`,
  );

  const tables = useMemo(
    () => (catalog?.tables ?? []).filter((t) => !RETIRED_TABLES.has(t.table)),
    [catalog],
  );
  const byKey = useMemo(() => new Map(tables.map((t) => [t.key, t])), [tables]);

  const viewTable = (t, view = null) => {
    nextSheet.current += 1;
    setStack((s) => [...s, { id: nextSheet.current, table: t, view }]);
  };
  // From inside a sheet: open another table on top of it.
  const openFromSheet = (key, view) => {
    const t = byKey.get(key);
    if (!t) {
      toast.error('That table is not available here.');
      return;
    }
    viewTable(t, view);
  };
  const closeSheet = (id) => setStack((s) => s.slice(0, s.findIndex((e) => e.id === id)));
  const visibleTables = useMemo(() => {
    const q = search.trim().toLowerCase();
    let out = tables;
    if (filter === 'rows') out = out.filter((t) => (t.rows ?? 0) > 0);
    if (filter === 'empty') out = out.filter((t) => !(t.rows ?? 0));
    if (!q) return out;
    return out.filter(
      (t) => t.label.toLowerCase().includes(q)
        || t.key.toLowerCase().includes(q)
        || t.table.toLowerCase().includes(q),
    );
  }, [tables, search, filter]);
  const tablesWithRows = useMemo(() => tables.filter((t) => (t.rows ?? 0) > 0).length, [tables]);
  const totalRows = useMemo(
    () => tables.reduce((sum, t) => sum + (t.rows ?? 0), 0),
    [tables],
  );

  const dash = (v) => (v == null ? '—' : v.toLocaleString('en-IN'));

  return (
    <AdminShell title="Database" subtitle="View, edit or download every table">
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip
          cols="sm:grid-cols-2"
          cells={[
            { label: 'Tables', value: dash(catalog ? tables.length : null) },
            { label: 'Rows in DB', value: dash(catalog ? totalRows : null) },
          ]}
        />

        {/* One-row toolbar: row-count chips + search */}
        <Card className="p-2">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
            <StatusChips
              value={filter}
              onChange={setFilter}
              items={[
                { key: 'all', label: 'All', count: tables.length },
                { key: 'rows', label: 'With rows', count: tablesWithRows, dot: 'bg-emerald-400' },
                { key: 'empty', label: 'Empty', count: tables.length - tablesWithRows, dot: 'bg-slate-500' },
              ]}
            />
            <label className="flex h-11 w-full items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-950 px-3 transition focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 sm:h-10 lg:w-80">
              <Search className="h-4 w-4 shrink-0 text-slate-500" />
              <input
                className="min-w-0 flex-1 bg-transparent text-base text-white placeholder-slate-500 focus:outline-none sm:text-sm"
                placeholder="Find a table…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearch('')}
                  className="grid h-6 w-6 shrink-0 place-items-center rounded text-slate-500 transition hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </label>
          </div>
          <p className="mt-2 hidden items-center gap-1.5 px-1 text-xs text-slate-500 sm:flex">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            Secrets are never exported
          </p>
        </Card>

        {loading ? (
          <SkeletonGrid />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleTables.map((t) => (
              <OpenCard key={t.key} onOpen={() => viewTable(t)} className="p-3.5 sm:p-4">
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-800 text-slate-400">
                    <Table2 className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words text-sm font-semibold text-white">{t.label}</h3>
                    <p className="break-all font-mono text-[0.7rem] text-slate-500">{t.table}</p>
                  </div>
                  <Eye className="h-4 w-4 shrink-0 text-slate-600 transition group-hover:text-indigo-300" />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                  <Metric label="Rows" value={t.rows.toLocaleString()} />
                  <Metric label="Columns" value={t.columns} />
                </div>
                <FormatActions
                  className="mt-auto pt-3"
                  busy={busy}
                  csvId={`table:${t.key}:csv`}
                  xlsxId={`table:${t.key}:xlsx`}
                  onCsv={() => downloadTable(t.key, 'csv')}
                  onXlsx={() => downloadTable(t.key, 'xlsx')}
                />
              </OpenCard>
            ))}
            {visibleTables.length === 0 && (
              <Card className="p-8 text-center text-sm text-slate-500 sm:col-span-2 xl:col-span-3">
                {search ? `No table matches “${search}”.` : 'No tables here.'}
              </Card>
            )}
          </div>
        )}
      </div>

      {stack.map((sheet, i) => (
        <TableEditor
          key={sheet.id}
          table={sheet.table}
          view={sheet.view}
          active={i === stack.length - 1}
          parentLabel={i > 0 ? stack[i - 1].table.label : null}
          busy={busy}
          downloads={[
            { id: `table:${sheet.table.key}:csv`, label: 'CSV', run: () => downloadTable(sheet.table.key, 'csv') },
            { id: `table:${sheet.table.key}:xlsx`, label: 'Excel', run: () => downloadTable(sheet.table.key, 'xlsx') },
          ]}
          onClose={() => closeSheet(sheet.id)}
          onOpenTable={openFromSheet}
          // Row counts on the cards follow what was added or deleted.
          onSaved={() => reload({ silent: true })}
        />
      ))}
    </AdminShell>
  );
}
