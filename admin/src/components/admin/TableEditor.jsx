'use client';

// System > Database: one table as an editable spreadsheet.
//
// Pages through GET /admin/data/table/<key>/grid, which serves raw values (ISO
// dates, TRUE/FALSE, exact decimals), says which columns can be edited, and
// which table each id column points at. Work stays in the browser until Save
// sends it all to POST /admin/data/table/<key>/save, which saves the whole
// batch or none of it:
//
// * cell edits, marked amber;
// * new rows: "Add row" puts a green row at the top. Columns left alone take
//   their defaults; ids and dates fill themselves. The panel above the sheet
//   names the tables its id columns point at;
// * deletes: "Delete row" first asks GET .../references which tables still
//   point at the row. If those rows only lose the link, or keep it as history,
//   the row can be marked (red, struck through). If they would be deleted too,
//   are protected, or would point at nothing, the delete is blocked, and each
//   place opens that table filtered to those rows so the admin can clear them.
//
// A value a column will not take, an id that names no row, or a cell someone
// else changed meanwhile comes back marked red and listed above the sheet,
// with a link to the table to fix it in, and nothing is written. After a new
// player is saved the sheet offers to add the wallet and settings rows the app
// expects beside it.
//
// Tables opened from here stack on top of this one (the Database page keeps
// the stack); closing one comes back here with this sheet's work intact.
//
// Excel keys: arrows move, Enter / F2 / double-click (or a click on the
// selected cell) edits, typing replaces, Delete clears, Esc cancels, Tab moves
// right, Ctrl+S saves, Ctrl+C copies the cell.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, ChevronLeft, ChevronRight, Download,
  ExternalLink, Eye, Filter, Link2, Loader2, Lock, Plus, RotateCcw, Save, Search, Table2,
  Trash2, Undo2, X,
} from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  Button, ErrorState, Input, Modal, confirmDialog, toast,
} from '@/components/admin/AdminShell';

const PAGE_SIZES = [50, 100, 250, 500];
const NUMERIC = new Set(['int', 'decimal', 'float']);
const TEXT = new Set(['text', 'longtext']);
const KIND_LABEL = {
  int: 'whole number', decimal: 'decimal', float: 'number', bool: 'TRUE / FALSE',
  datetime: 'date & time (YYYY-MM-DD HH:MM:SS, IST)', date: 'date (YYYY-MM-DD)',
  time: 'time (HH:MM:SS)', json: 'JSON', text: 'text', longtext: 'long text',
  binary: 'binary', label: 'looked-up name',
};

// What deleting a row does to the rows pointing at it (core/data_relations.py).
const EFFECTS = {
  deleted: {
    badge: 'Deleted too',
    tone: 'bg-rose-500/15 text-rose-200 ring-rose-500/30',
    text: () => 'would be deleted along with it',
  },
  refused: {
    badge: 'Protected',
    tone: 'bg-rose-500/15 text-rose-200 ring-rose-500/30',
    text: () => 'the database will not delete it while these exist',
  },
  broken: {
    badge: 'Left broken',
    tone: 'bg-rose-500/15 text-rose-200 ring-rose-500/30',
    text: () => 'would point at a row that no longer exists',
  },
  cleared: {
    badge: 'Emptied',
    tone: 'bg-amber-500/15 text-amber-200 ring-amber-500/30',
    text: (p) => `${p.column} is emptied`,
  },
  kept: {
    badge: 'Kept as history',
    tone: 'bg-slate-700/40 text-slate-300 ring-slate-600/40',
    text: () => 'keep the old id as a record',
  },
};

/** Spreadsheet column name: 0 -> A, 25 -> Z, 26 -> AA. */
function columnLetter(index) {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

const isBlank = (v) => v === '' || v === null || v === undefined;
const norm = (v) => (v === null || v === undefined ? '' : String(v));
const sameValue = (a, b) => norm(a) === norm(b);
const editKey = (pk, col) => `${pk}\u0001${col}`;
const fmtNumber = (n) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function isTrue(v) {
  return v === true || String(v).toLowerCase() === 'true';
}

/** What a cell shows: TRUE / FALSE for booleans, the raw text otherwise. */
function display(column, value) {
  if (isBlank(value)) return '';
  if (column?.kind === 'bool') return isTrue(value) ? 'TRUE' : 'FALSE';
  return String(value);
}

function compareCells(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

/**
 * @param table        the catalog entry: { key, label, table, rows, columns }
 * @param view         how it was opened: { filter: [{ column, value }] } to show
 *                     only the rows holding those values, { prefill: { column:
 *                     value } } to start with a new row holding them
 * @param downloads    [{ id, label, run }] — the card's CSV / Excel downloads
 * @param busy         id of the download in flight, from the page
 * @param active       false while another table is open on top of this one
 * @param parentLabel  the table this one was opened from, if any
 * @param onOpenTable  (key, view) => open another table on top
 * @param onSaved      after a save, so the page can refresh its row counts
 */
export function TableEditor({
  table, view = null, downloads = [], busy, active = true, parentLabel = null,
  onClose, onOpenTable, onSaved,
}) {
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(100);
  // Only rows holding these values; "Show all rows" clears it.
  const [serverFilter, setServerFilter] = useState(() => view?.filter ?? []);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState(null); // { col, dir: 1 | -1 }
  const [selected, setSelected] = useState(null); // { pk, col }
  const [editing, setEditing] = useState(null); // { pk, col, seed }
  const [edits, setEdits] = useState({}); // editKey -> { pk, col, column, old, value }
  const [cellErrors, setCellErrors] = useState({}); // editKey -> message
  const [newRows, setNewRows] = useState([]); // [{ pk: 'new:1', n: '+1', cells, isNew }]
  const [deleting, setDeleting] = useState({}); // String(pk) -> { pk, n, places }
  const [check, setCheck] = useState(null); // { pk, n, loading?, error?, data?, refused? }
  const [problems, setProblems] = useState([]); // a refused save: [{ pk, column, message, place }]
  const [needs, setNeeds] = useState([]); // rows saved new rows still need beside them
  const [saving, setSaving] = useState(false);
  // Ctrl+S pressed inside a cell editor: save once that cell is committed.
  const [saveAfterCommit, setSaveAfterCommit] = useState(false);
  const gridRef = useRef(null);
  const confirming = useRef(false);
  const newSeq = useRef(0);

  const filterQuery = useMemo(
    () => serverFilter
      .map((f) => `&f.${encodeURIComponent(f.column)}=${encodeURIComponent(norm(f.value))}`)
      .join(''),
    [serverFilter],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    adminApi(`/api/v1/admin/data/table/${table.key}/grid?offset=${offset}&limit=${limit}${filterQuery}`)
      .then((res) => alive && setData(res))
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [table.key, offset, limit, filterQuery, reloadKey]);

  const columns = useMemo(() => data?.columns ?? [], [data]);
  const columnIndex = useMemo(() => new Map(columns.map((c, i) => [c.name, i])), [columns]);
  const canEdit = Boolean(data?.canEdit);
  const canCreate = Boolean(data?.canCreate);
  const canDelete = Boolean(data?.canDelete);
  const canChange = canEdit || canCreate || canDelete;
  const pkName = data?.pk ?? 'id';

  // Header is row 1 of the file, so the first data row is row 2.
  const rows = useMemo(
    () => (data?.rows ?? []).map((r, i) => ({ ...r, n: data.offset + i + 2 })),
    [data],
  );
  const rowByPk = useMemo(
    () => new Map([...newRows, ...rows].map((r) => [String(r.pk), r])),
    [rows, newRows],
  );
  const newPks = useMemo(() => new Set(newRows.map((r) => r.pk)), [newRows]);

  const editList = useMemo(() => Object.values(edits), [edits]);
  const cellEdits = useMemo(() => editList.filter((e) => !newPks.has(e.pk)), [editList, newPks]);
  const editCount = cellEdits.length;
  const rowsTouched = useMemo(() => new Set(cellEdits.map((e) => String(e.pk))).size, [cellEdits]);
  const newCount = newRows.length;
  const deleteCount = Object.keys(deleting).length;
  const pending = editCount + newCount + deleteCount;
  const errorCount = Object.keys(cellErrors).length;

  // Filter and sort the loaded rows, so a row does not jump away while it is
  // being edited. New rows stay on top.
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let out = q
      ? rows.filter((r) => r.cells.some((v) => norm(v).toLowerCase().includes(q)))
      : rows;
    if (sort) {
      const { col, dir } = sort;
      out = [...out].sort((a, b) => {
        const va = a.cells[col];
        const vb = b.cells[col];
        if (isBlank(va) || isBlank(vb)) return isBlank(va) - isBlank(vb);
        return compareCells(va, vb) * dir;
      });
    }
    return out;
  }, [rows, filter, sort]);
  const gridRows = useMemo(() => [...newRows, ...visible], [newRows, visible]);

  const valueAt = useCallback((row, col) => {
    const k = editKey(row.pk, col);
    return k in edits ? edits[k].value : row.cells[col];
  }, [edits]);

  const cellEditable = (row, col) => {
    const column = columns[col];
    if (!row || !column) return false;
    if (row.isNew) return canCreate && column.insertable;
    if (deleting[String(row.pk)]) return false;
    return canEdit && column.editable;
  };

  const rowLabel = (pk) => {
    const row = rowByPk.get(String(pk));
    return row?.isNew ? `New row ${row.n}` : `${pkName} ${pk}`;
  };

  // The table an id cell points at; for a typed link, the one its type column names.
  const refFor = (column, row) => {
    const refs = column?.references;
    if (!refs?.length || !row) return null;
    if (!refs.some((r) => r.when)) return refs[0];
    return refs.find((r) => {
      const i = columnIndex.get(r.when.column);
      return i != null && sameValue(valueAt(row, i), r.when.value);
    }) ?? null;
  };

  const setEdit = useCallback((row, col, value) => {
    const column = columns[col];
    const old = row.cells[col];
    const k = editKey(row.pk, col);
    setEdits((prev) => {
      const next = { ...prev };
      if (sameValue(old, value)) delete next[k];
      else next[k] = { pk: row.pk, col, column: column.name, old, value };
      return next;
    });
    setCellErrors((prev) => {
      if (!(k in prev)) return prev;
      const next = { ...prev };
      delete next[k];
      return next;
    });
  }, [columns]);

  const focusGrid = () => requestAnimationFrame(() => gridRef.current?.focus({ preventScroll: true }));

  const pendingText = () => [
    editCount && `${plural(editCount, 'cell change')}`,
    newCount && plural(newCount, 'new row'),
    deleteCount && `${plural(deleteCount, 'row')} marked for deletion`,
  ].filter(Boolean).join(', ');

  // Ask before throwing away unsaved work. Resolves true to go ahead.
  const okToDiscard = async () => {
    if (!pending) return true;
    if (confirming.current) return false;
    confirming.current = true;
    try {
      return await confirmDialog({
        title: 'Discard unsaved changes?',
        text: `${pendingText()} on this table ${pending === 1 ? 'has' : 'have'} not been saved and will be lost.`,
        confirmText: 'Discard',
        danger: true,
      });
    } finally {
      confirming.current = false;
    }
  };

  const clearAll = () => {
    setEdits({});
    setCellErrors({});
    setEditing(null);
    setNewRows([]);
    setDeleting({});
    setCheck(null);
    setProblems([]);
  };

  // Drop one row's edits and the problems reported on it.
  const forgetRow = (pk) => {
    const prefix = `${pk}\u0001`;
    const keep = ([k]) => !k.startsWith(prefix);
    setEdits((prev) => Object.fromEntries(Object.entries(prev).filter(keep)));
    setCellErrors((prev) => Object.fromEntries(Object.entries(prev).filter(keep)));
    setProblems((prev) => prev.filter((p) => String(p.pk) !== String(pk)));
  };

  const guardedClose = async () => {
    if (await okToDiscard()) onClose();
  };

  const goTo = async (nextOffset, nextLimit = limit) => {
    if (!(await okToDiscard())) return;
    clearAll();
    setSelected(null);
    setLimit(nextLimit);
    setOffset(nextOffset);
  };

  const showAllRows = async () => {
    if (!(await okToDiscard())) return;
    clearAll();
    setSelected(null);
    setOffset(0);
    setServerFilter([]);
  };

  const discard = async () => {
    if (!(await okToDiscard())) return;
    clearAll();
    setReloadKey((k) => k + 1); // show what the table holds now
  };

  const openTable = (key, nextView = null) => {
    setEditing(null);
    onOpenTable?.(key, nextView);
  };

  // The rows pointing at row `value`, through one place from the delete check.
  const openPlace = (place, value) => openTable(place.key, {
    filter: [
      { column: place.column, value },
      ...(place.when ? [{ column: place.when.column, value: place.when.value }] : []),
    ],
  });

  // --- new rows ------------------------------------------------------------

  const addRow = (values = null) => {
    if (!data) return;
    if (!canCreate) {
      toast.error(data.createBlockedReason || 'You cannot add rows here.');
      return;
    }
    newSeq.current += 1;
    const pk = `new:${newSeq.current}`;
    const cells = columns.map((c) => c.default ?? null);
    setNewRows((prev) => [...prev, { pk, n: `+${newSeq.current}`, cells, isNew: true }]);
    if (values) {
      setEdits((prev) => {
        const next = { ...prev };
        columns.forEach((c, i) => {
          if (Object.prototype.hasOwnProperty.call(values, c.name) && !sameValue(cells[i], values[c.name])) {
            next[editKey(pk, i)] = { pk, col: i, column: c.name, old: cells[i], value: values[c.name] };
          }
        });
        return next;
      });
    }
    // Start on the first column the admin has to fill.
    const given = (c) => Boolean(values) && Object.prototype.hasOwnProperty.call(values, c.name);
    const first = columns.findIndex((c) => c.insertable && c.required && !given(c));
    const fallback = columns.findIndex((c) => c.insertable && !given(c));
    setSelected({ pk, col: Math.max(first >= 0 ? first : fallback, 0) });
    focusGrid();
  };

  const removeNewRow = (pk) => {
    setNewRows((prev) => prev.filter((r) => r.pk !== pk));
    forgetRow(pk);
    setSelected(null);
  };

  // Opened from "Add in Wallets": start with a new row holding those values.
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !data || !view?.prefill) return;
    prefilled.current = true;
    addRow(view.prefill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // --- deletes ---------------------------------------------------------------

  const keepRow = (pk) => {
    setDeleting((prev) => {
      const next = { ...prev };
      delete next[String(pk)];
      return next;
    });
    setProblems((prev) => prev.filter((p) => String(p.pk) !== String(pk)));
    setCheck((c) => (c && String(c.pk) === String(pk) ? null : c));
  };

  const markDeleted = (pk, n, places) => {
    forgetRow(pk); // its edits would be lost with it
    setDeleting((prev) => ({ ...prev, [String(pk)]: { pk, n, places: places ?? [] } }));
    setCheck(null);
    focusGrid();
  };

  // Ask which tables still point at row `pk` and show the answer.
  const runCheck = async (pk, n) => {
    const mine = (c) => c && String(c.pk) === String(pk);
    setCheck({ pk, n, loading: true });
    try {
      const res = await adminApi(
        `/api/v1/admin/data/table/${table.key}/references?pk=${encodeURIComponent(pk)}`,
      );
      setCheck((c) => (mine(c) ? { pk, n, data: res } : c));
    } catch (e) {
      setCheck((c) => (mine(c) ? { pk, n, error: e.message } : c));
    }
  };

  const requestDelete = (row) => {
    if (!row || saving) return;
    if (row.isNew) {
      removeNewRow(row.pk);
      return;
    }
    if (deleting[String(row.pk)]) {
      keepRow(row.pk);
      return;
    }
    if (!canDelete) {
      toast.error(data?.deleteBlockedReason || 'You cannot delete rows here.');
      return;
    }
    setEditing(null);
    runCheck(row.pk, row.n);
  };

  // --- save ----------------------------------------------------------------

  const save = async () => {
    if (!pending || saving || confirming.current) return;
    const changes = cellEdits.map((e) => ({ pk: e.pk, column: e.column, old: e.old, value: e.value }));
    const inserts = newRows.map((r) => ({
      tempId: r.pk,
      values: Object.fromEntries(editList.filter((e) => e.pk === r.pk).map((e) => [e.column, e.value])),
    }));
    const marked = Object.values(deleting);
    const emptied = marked.flatMap((d) => d.places.filter((p) => p.effect === 'cleared'));
    const lines = [
      editCount && `${plural(editCount, 'cell')} changed in ${plural(rowsTouched, 'row')}`,
      newCount && `${plural(newCount, 'new row')} added`,
      deleteCount && `${plural(deleteCount, 'row')} deleted`,
    ].filter(Boolean);
    const emptiedText = emptied.length
      ? ` Deleting also empties ${emptied.map((p) => `${p.table}.${p.column} on ${plural(p.count, 'row')}`).join(', ')}.`
      : '';

    confirming.current = true;
    let go = false;
    try {
      go = await confirmDialog({
        title: `Save to ${data?.table ?? table.table}?`,
        text: `${lines.join(', ')}.${emptiedText} This goes straight to the database and skips the ledger, so balances and reports will not adjust around it.`,
        confirmText: deleteCount ? 'Save and delete' : 'Save changes',
        icon: deleteCount ? 'warning' : 'question',
        danger: deleteCount > 0,
      });
    } finally {
      confirming.current = false;
    }
    if (!go) return;

    setSaving(true);
    setEditing(null);
    try {
      const res = await adminApi(`/api/v1/admin/data/table/${table.key}/save`, {
        method: 'POST',
        body: JSON.stringify({ changes, inserts, deletes: marked.map((d) => d.pk) }),
      });
      const done = [
        res.saved && plural(res.saved, 'change'),
        res.added?.length && `${plural(res.added.length, 'row')} added`,
        res.deleted && `${plural(res.deleted, 'row')} deleted`,
      ].filter(Boolean).join(' · ');
      toast.success(done ? `Saved: ${done}` : 'Saved');
      clearAll();
      setSelected(null);
      setNeeds(res.needs ?? []);
      setReloadKey((k) => k + 1);
      onSaved?.();
    } catch (e) {
      const cells = e.data?.cells ?? [];
      const blocked = e.data?.places ?? [];
      const marks = {};
      cells.forEach((c) => {
        const col = c.column != null ? columnIndex.get(c.column) : undefined;
        if (col != null) marks[editKey(c.pk, col)] = c.message;
      });
      setCellErrors(marks);
      // A blocked delete is shown with its places in the delete panel, not twice.
      const blockedPks = new Set(blocked.map((b) => String(b.pk)));
      setProblems(cells.filter((c) => !(c.column == null && blockedPks.has(String(c.pk)))));
      if (blocked.length) {
        const first = blocked[0];
        setCheck({
          pk: first.pk,
          n: rowByPk.get(String(first.pk))?.n,
          data: { places: first.places, blocked: true },
          refused: true,
        });
      }
      const at = cells.find((c) => c.column != null && columnIndex.has(c.column) && rowByPk.has(String(c.pk)));
      if (at) setSelected({ pk: rowByPk.get(String(at.pk)).pk, col: columnIndex.get(at.column) });
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  // Ctrl+S anywhere in the editor (only the one on top); a warning before
  // leaving the page with unsaved work.
  const saveRef = useRef(save);
  saveRef.current = save;
  const activeRef = useRef(active);
  activeRef.current = active;
  useEffect(() => {
    const onKey = (e) => {
      if (!activeRef.current) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    if (!saveAfterCommit) return;
    setSaveAfterCommit(false);
    saveRef.current();
  }, [saveAfterCommit]);
  useEffect(() => {
    if (!pending) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);

  // Back on top after a table opened from here was closed: the admin may have
  // changed rows there, so reload (unless this sheet has unsaved work), check
  // again what still points at the row being deleted, and drop the rows a new
  // row needed once they exist.
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const needsRef = useRef(needs);
  needsRef.current = needs;
  const recheckRef = useRef(null);
  recheckRef.current = check && !check.loading && !check.refused
    ? () => runCheck(check.pk, check.n)
    : null;
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) {
      if (!pendingRef.current) setReloadKey((k) => k + 1);
      recheckRef.current?.();
      needsRef.current.forEach((need) => {
        adminApi(`/api/v1/admin/data/table/${need.key}/grid?limit=1&f.${encodeURIComponent(need.column)}=${encodeURIComponent(need.value)}`)
          .then((res) => {
            if (res.total > 0) setNeeds((prev) => prev.filter((n) => n !== need));
          })
          .catch(() => {});
      });
    }
    wasActive.current = active;
  }, [active]);

  // Keep the selected cell on screen as it moves.
  useEffect(() => {
    if (!selected || !gridRef.current) return;
    const el = gridRef.current.querySelector(
      `[data-cell="${CSS.escape(editKey(selected.pk, selected.col))}"]`,
    );
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  const startEdit = (pk, col, seed = null) => {
    if (!cellEditable(rowByPk.get(String(pk)), col)) return;
    setSelected({ pk, col });
    setEditing({ pk, col, seed });
  };

  const move = (dRow, dCol) => {
    if (!selected || !gridRows.length) return;
    const at = gridRows.findIndex((r) => String(r.pk) === String(selected.pk));
    const r = Math.min(Math.max((at < 0 ? 0 : at) + dRow, 0), gridRows.length - 1);
    const c = Math.min(Math.max(selected.col + dCol, 0), columns.length - 1);
    setSelected({ pk: gridRows[r].pk, col: c });
  };

  const commitEdit = (value, dRow = 0, dCol = 0) => {
    if (!editing) return;
    const row = rowByPk.get(String(editing.pk));
    if (row) setEdit(row, editing.col, value);
    setEditing(null);
    if (dRow || dCol) move(dRow, dCol);
    focusGrid();
  };

  const cancelEdit = () => {
    setEditing(null);
    focusGrid();
  };

  const onGridKey = (e) => {
    if (editing || !selected) return;
    const row = rowByPk.get(String(selected.pk));
    const editable = cellEditable(row, selected.col);
    const { key } = e;
    const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (arrows[key]) {
      e.preventDefault();
      move(...arrows[key]);
    } else if (key === 'Tab') {
      e.preventDefault();
      move(0, e.shiftKey ? -1 : 1);
    } else if (key === 'Enter' || key === 'F2') {
      e.preventDefault();
      if (editable) startEdit(selected.pk, selected.col);
      else if (key === 'Enter') move(1, 0);
    } else if ((key === 'Delete' || key === 'Backspace') && editable) {
      e.preventDefault();
      setEdit(row, selected.col, TEXT.has(columns[selected.col].kind) ? '' : null);
    } else if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'c' && row) {
      navigator.clipboard?.writeText(norm(valueAt(row, selected.col))).catch(() => {});
    } else if (key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && editable) {
      e.preventDefault();
      startEdit(selected.pk, selected.col, key);
    }
  };

  // Ascending, then descending, then back to the table's own order.
  const toggleSort = (col) => setSort((s) => {
    if (s?.col !== col) return { col, dir: 1 };
    return s.dir === 1 ? { col, dir: -1 } : null;
  });

  const selectedRow = selected ? rowByPk.get(String(selected.pk)) : null;
  const selectedColumn = selectedRow ? columns[selected.col] : null;
  const selectedValue = selectedRow ? valueAt(selectedRow, selected.col) : null;
  const selectedKey = selectedRow ? editKey(selected.pk, selected.col) : null;
  const selectedRef = selectedRow ? refFor(selectedColumn, selectedRow) : null;
  const formulaEditable = Boolean(
    selectedRow && cellEditable(selectedRow, selected.col)
      && selectedColumn.kind !== 'bool' && !selectedColumn.choices,
  );

  // The Delete button follows the selected row.
  let deleteAction;
  if (selectedRow?.isNew) {
    deleteAction = { label: 'Remove new row', icon: Trash2, disabled: false, title: 'Take this unsaved row out' };
  } else if (selectedRow && deleting[String(selectedRow.pk)]) {
    deleteAction = { label: 'Keep row', icon: Undo2, disabled: false, title: 'Do not delete this row' };
  } else {
    deleteAction = {
      label: 'Delete row',
      icon: Trash2,
      disabled: !canDelete || !selectedRow,
      title: !canDelete
        ? data?.deleteBlockedReason
        : selectedRow ? `Delete ${rowLabel(selectedRow.pk)} when you save` : 'Select a cell in the row to delete',
    };
  }

  // Excel's status bar: count, and sum / average for numeric columns.
  const stats = useMemo(() => {
    if (!selected || !columns[selected.col]) return null;
    const values = gridRows.map((r) => valueAt(r, selected.col)).filter((v) => !isBlank(v));
    const numeric = NUMERIC.has(columns[selected.col].kind);
    const nums = numeric ? values.map(Number).filter(Number.isFinite) : [];
    const sum = nums.reduce((s, v) => s + v, 0);
    return { count: values.length, nums: nums.length, sum, avg: nums.length ? sum / nums.length : 0 };
  }, [selected, gridRows, columns, valueAt]);

  const filtered = serverFilter.length > 0;
  const first = (data?.offset ?? offset) + 1;
  const last = (data?.offset ?? offset) + rows.length;
  const total = data?.total ?? table.rows;
  let rangeLabel = filtered ? 'No matching rows' : 'No rows';
  if (rows.length) {
    rangeLabel = `Rows ${first.toLocaleString()}–${last.toLocaleString()}`;
    if (total != null) rangeLabel += ` of ${total.toLocaleString()}${filtered ? ' matching' : ''}`;
  }

  let hint = data?.editBlockedReason || 'View only.';
  if (canEdit) hint = 'Double-click a cell to edit. Columns with a lock (ids, created dates, looked-up names) cannot be changed.';
  else if (canChange) hint = `${data?.editBlockedReason || ''} Rows can still be added or deleted where your role allows.`.trim();

  return (
    <Modal
      open={active}
      onClose={guardedClose}
      size="2xl"
      title={table.label}
      subtitle={`${data?.table ?? table.table} · ${columns.length || table.columns} columns${parentLabel ? ` · opened from ${parentLabel}` : ''}`}
      leading={parentLabel ? (
        <button
          type="button"
          onClick={guardedClose}
          title={`Back to ${parentLabel}`}
          aria-label={`Back to ${parentLabel}`}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-800 text-slate-300 ring-1 ring-inset ring-slate-700 transition hover:bg-slate-700 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
      ) : (
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
          <Table2 className="h-4 w-4" />
        </span>
      )}
    >
      {/* Toolbar: filter · formula bar · downloads. Phones stack. */}
      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-stretch">
        <div className="relative w-full shrink-0 lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          {/* Inline padding: Input's own `sm:px-3.5` would beat a pl-9 class. */}
          <Input
            style={{ paddingLeft: '2.25rem' }}
            className="h-10"
            placeholder="Filter rows on this page…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>

        {/* Formula bar: the selected cell's address and value; editable for
            text-like cells, so long text and JSON have room. */}
        <div className="flex min-h-10 min-w-0 flex-1 items-stretch overflow-hidden rounded-lg border border-slate-800 bg-slate-950 text-xs focus-within:border-indigo-500">
          <span className="flex w-16 shrink-0 items-center justify-center border-r border-slate-800 font-mono font-semibold text-slate-300">
            {selectedRow ? `${columnLetter(selected.col)}${selectedRow.n}` : '—'}
          </span>
          <span className="flex items-center border-r border-slate-800 px-2.5 font-serif italic text-slate-500">
            fx
          </span>
          {formulaEditable ? (
            <textarea
              key={selectedKey}
              rows={1}
              value={norm(selectedValue)}
              onChange={(e) => setEdit(selectedRow, selected.col, e.target.value)}
              onKeyDown={(e) => {
                const multiline = selectedColumn.kind === 'longtext' || selectedColumn.kind === 'json';
                if (e.key === 'Escape' || (e.key === 'Enter' && !(multiline && e.shiftKey))) {
                  e.preventDefault();
                  e.stopPropagation();
                  focusGrid();
                }
              }}
              aria-label={`Edit ${selectedColumn.name}`}
              className="max-h-24 min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-slate-100 placeholder-slate-600 focus:outline-none"
              placeholder={selectedRow.isNew && selectedColumn.autoFill
                ? selectedColumn.autoFill
                : selectedColumn.nullable ? 'Empty (NULL)' : 'Empty'}
            />
          ) : (
            <div className="flex max-h-24 min-w-0 flex-1 select-text items-center overflow-y-auto break-all px-3 py-2">
              {selectedRow ? (
                isBlank(selectedValue)
                  ? (
                    <span className="italic text-slate-600">
                      {selectedRow.isNew && selectedColumn.autoFill ? selectedColumn.autoFill : selectedValue === null ? 'NULL' : 'Empty'}
                    </span>
                  )
                  : <span className="text-slate-200">{display(selectedColumn, selectedValue)}</span>
              ) : (
                <span className="text-slate-500">
                  {canEdit ? 'Click a cell to see it · double-click to edit' : 'Click a cell to see its full value'}
                </span>
              )}
            </div>
          )}
        </div>

        {downloads.length > 0 && (
          <div className={`grid shrink-0 gap-2 ${downloads.length > 1 ? 'grid-cols-2' : 'grid-cols-1'} lg:flex`}>
            {downloads.map((d) => (
              <Button
                key={d.id}
                size="sm"
                variant="secondary"
                icon={Download}
                busy={busy === d.id}
                onClick={d.run}
                className="h-10 justify-center whitespace-nowrap"
              >
                {d.label}
              </Button>
            ))}
          </div>
        )}
      </div>

      {/* Action bar: what is unsaved (or what this account can do), row
          actions, Save. */}
      {data && (
        <div
          className={`mb-3 flex flex-col gap-2 rounded-lg border px-3 py-2 sm:min-h-12 sm:flex-row sm:items-center sm:justify-between sm:py-1.5 ${
            pending ? 'border-amber-500/30 bg-amber-500/10' : 'border-slate-800 bg-slate-900/40'
          }`}
        >
          <p className="flex min-w-0 items-center gap-2 text-xs">
            {pending > 0 ? (
              <>
                <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
                <span className="text-amber-100">
                  <span className="font-semibold">Unsaved:</span>{' '}
                  {[
                    editCount && `${plural(editCount, 'cell change')} in ${plural(rowsTouched, 'row')}`,
                    newCount && plural(newCount, 'new row'),
                    deleteCount && `${plural(deleteCount, 'row')} to delete`,
                  ].filter(Boolean).join(' · ')}
                  {errorCount > 0 && (
                    <span className="text-rose-300">{' · '}{plural(errorCount, 'cell')} need fixing</span>
                  )}
                </span>
              </>
            ) : (
              <span className="flex items-center gap-1.5 text-slate-500">
                {canEdit ? <Lock className="h-3.5 w-3.5 shrink-0" /> : <Eye className="h-3.5 w-3.5 shrink-0" />}
                {hint}
              </span>
            )}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
            {canChange && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={Plus}
                  disabled={!canCreate || saving || loading}
                  title={canCreate ? 'Add a new row at the top of the sheet' : data.createBlockedReason}
                  onClick={() => addRow()}
                  className="h-9 whitespace-nowrap"
                >
                  Add row
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={deleteAction.icon}
                  disabled={deleteAction.disabled || saving || Boolean(check?.loading)}
                  title={deleteAction.title}
                  onClick={() => requestDelete(selectedRow)}
                  className="h-9 whitespace-nowrap"
                >
                  {deleteAction.label}
                </Button>
              </>
            )}
            {pending > 0 && (
              <>
                <Button size="sm" variant="secondary" icon={RotateCcw} disabled={saving} onClick={discard} className="h-9">
                  Discard
                </Button>
                <Button size="sm" icon={Save} busy={saving} onClick={save} className="h-9 whitespace-nowrap" title="Ctrl+S">
                  Save changes
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {check && (
        <DeleteCheck
          check={check}
          pkName={pkName}
          onCancel={() => {
            setCheck(null);
            focusGrid();
          }}
          onMark={() => markDeleted(check.pk, check.n, check.data?.places)}
          onKeep={() => keepRow(check.pk)}
          onOpen={(place) => openPlace(place, check.pk)}
        />
      )}

      {problems.length > 0 && (
        <ProblemsPanel
          problems={problems}
          rowLabel={rowLabel}
          onSelect={(p) => {
            const row = rowByPk.get(String(p.pk));
            if (!row) return;
            const col = p.column != null ? columnIndex.get(p.column) : undefined;
            setSelected({ pk: row.pk, col: col ?? 0 });
            focusGrid();
          }}
          onOpen={(place) => openTable(place.key)}
          onDismiss={() => setProblems([])}
        />
      )}

      {needs.length > 0 && (
        <NeedsPanel
          needs={needs}
          onAdd={(need) => openTable(need.key, { prefill: { [need.column]: need.value } })}
          onDismiss={() => setNeeds([])}
        />
      )}

      {newCount > 0 && data && (
        <NewRowLinks columns={columns} companions={data.companions ?? []} onOpen={(key) => openTable(key)} />
      )}

      {filtered && (
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-1 text-indigo-200">
            <Filter className="h-3.5 w-3.5 shrink-0" />
            <span className="break-all">
              Only rows where{' '}
              {serverFilter.map((f) => `${f.column} = ${isBlank(f.value) ? 'NULL' : f.value}`).join(' and ')}
            </span>
          </span>
          <button
            type="button"
            onClick={showAllRows}
            className="text-slate-400 underline-offset-2 transition hover:text-white hover:underline"
          >
            Show all rows
          </button>
        </div>
      )}

      {/* Grid */}
      {error && !data ? (
        <ErrorState message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : (
        <div className="relative">
          <div
            ref={gridRef}
            tabIndex={0}
            onKeyDown={onGridKey}
            className="max-h-[calc(90dvh-22rem)] min-h-[12rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 outline-none [color-scheme:dark] focus-visible:border-slate-700 sm:max-h-[calc(90vh-20rem)] lg:max-h-[calc(90vh-17rem)] [&::-webkit-scrollbar-corner]:bg-slate-950"
          >
            <table className="border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 top-0 z-30 h-6 min-w-[3rem] border-b border-r border-slate-800 bg-slate-900" />
                  {columns.map((_, c) => (
                    <th
                      key={c}
                      className={`sticky top-0 z-20 h-6 border-b border-r border-slate-800 px-2 text-center font-medium ${
                        selected?.col === c ? 'bg-indigo-950 text-indigo-200' : 'bg-slate-900 text-slate-500'
                      }`}
                    >
                      {columnLetter(c)}
                    </th>
                  ))}
                </tr>
                <tr>
                  <th className="sticky left-0 top-6 z-30 border-b border-r border-slate-700 bg-slate-900 px-2 text-right font-normal tabular-nums text-slate-500">
                    1
                  </th>
                  {columns.map((column, c) => {
                    const locked = canEdit && !column.editable;
                    const refs = column.references;
                    const requiredHere = newCount > 0 && column.required;
                    return (
                      <th
                        key={column.name}
                        className="sticky top-6 z-20 border-b border-r border-slate-700 bg-slate-800 p-0 text-left"
                      >
                        <button
                          type="button"
                          onClick={() => toggleSort(c)}
                          title={[
                            KIND_LABEL[column.kind] ?? column.kind,
                            refs && `points at ${refs.map((r) => (r.when ? `${r.table} when ${r.when.column} is ${r.when.value}` : r.table)).join(' or ')}`,
                            locked && `Locked: ${column.lockedReason}`,
                            requiredHere && 'Required for new rows',
                            newCount > 0 && column.autoFill && column.kind !== 'label' && `New rows: ${column.autoFill}`,
                            'Click to sort this page',
                          ].filter(Boolean).join(' · ')}
                          className={`flex w-full items-center gap-1 whitespace-nowrap px-2.5 py-1.5 font-semibold transition hover:bg-slate-700/60 ${
                            locked ? 'text-slate-400' : 'text-white'
                          }`}
                        >
                          {locked && <Lock className="h-3 w-3 shrink-0 text-slate-500" />}
                          {column.name}
                          {requiredHere && <span className="text-rose-300">*</span>}
                          {refs && <Link2 className="h-3 w-3 shrink-0 text-indigo-300/70" />}
                          {sort?.col === c && (sort.dir === 1
                            ? <ArrowUp className="h-3 w-3 text-indigo-300" />
                            : <ArrowDown className="h-3 w-3 text-indigo-300" />)}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {gridRows.map((row) => {
                  const marked = !row.isNew && Boolean(deleting[String(row.pk)]);
                  const rowSelected = String(selected?.pk) === String(row.pk);
                  let headTone = 'bg-slate-900 text-slate-500';
                  if (rowSelected) headTone = 'bg-indigo-950 text-indigo-200';
                  else if (row.isNew) headTone = 'bg-emerald-950 text-emerald-300';
                  else if (marked) headTone = 'bg-rose-950 text-rose-300';
                  return (
                    <tr key={row.pk} className="group">
                      <th
                        scope="row"
                        onClick={() => setSelected({ pk: row.pk, col: selected?.col ?? 0 })}
                        title={row.isNew ? 'New row: added when you save' : marked ? 'Deleted when you save' : undefined}
                        className={`sticky left-0 z-10 cursor-pointer whitespace-nowrap border-b border-r border-slate-800 px-2 text-right font-normal tabular-nums ${headTone}`}
                      >
                        {marked ? (
                          <span className="inline-flex items-center gap-1">
                            <Trash2 className="h-3 w-3" />
                            {row.n}
                          </span>
                        ) : row.n}
                      </th>
                      {columns.map((column, c) => {
                        const k = editKey(row.pk, c);
                        const isSelected = rowSelected && selected?.col === c;
                        const isEditing = editing && String(editing.pk) === String(row.pk) && editing.col === c;
                        const changed = k in edits;
                        const problem = cellErrors[k];
                        const value = changed ? edits[k].value : row.cells[c];
                        const text = display(column, value);
                        const editableHere = cellEditable(row, c);
                        const locked = !editableHere && !marked && (row.isNew ? canCreate : canEdit);
                        const auto = row.isNew && isBlank(value) && column.autoFill && column.kind !== 'label';
                        const missing = row.isNew && column.required && isBlank(value);
                        let tone = locked
                          ? 'text-slate-500 group-hover:bg-slate-900/70'
                          : 'text-slate-300 group-hover:bg-slate-900/70';
                        if (problem) tone = 'bg-rose-500/15 text-rose-100';
                        else if (marked) tone = 'bg-rose-500/5 text-rose-300/70 line-through';
                        else if (row.isNew) tone = changed ? 'bg-emerald-500/15 text-emerald-50' : 'bg-emerald-500/5 text-slate-300';
                        else if (changed) tone = 'bg-amber-500/10 text-amber-100';
                        return (
                          <td
                            key={column.name}
                            data-cell={k}
                            title={problem || (text.length > 40 ? text : undefined)}
                            onClick={() => {
                              if (isSelected && !isEditing) startEdit(row.pk, c);
                              else setSelected({ pk: row.pk, col: c });
                            }}
                            onDoubleClick={() => startEdit(row.pk, c)}
                            className={`relative max-w-[18rem] cursor-cell border-b border-r border-slate-800/80 px-2.5 py-1 ${
                              isEditing ? 'overflow-visible whitespace-nowrap' : 'truncate'
                            } ${
                              NUMERIC.has(column.kind) ? 'text-right tabular-nums' : ''
                            } ${tone} ${
                              missing && !problem ? 'shadow-[inset_0_0_0_1px_rgba(244,63,94,0.45)]' : ''
                            } ${
                              isSelected ? 'outline outline-2 -outline-offset-2 outline-indigo-400' : ''
                            }`}
                          >
                            {((changed && !row.isNew) || problem) && (
                              <span
                                aria-hidden
                                className={`absolute right-0 top-0 h-0 w-0 border-l-[6px] border-t-[6px] border-l-transparent ${
                                  problem ? 'border-t-rose-400' : 'border-t-amber-400'
                                }`}
                              />
                            )}
                            {isEditing ? (
                              <CellEditor
                                column={column}
                                value={value}
                                seed={editing.seed}
                                onCommit={commitEdit}
                                onCancel={cancelEdit}
                                onSaveShortcut={(next) => {
                                  commitEdit(next);
                                  setSaveAfterCommit(true);
                                }}
                              />
                            ) : auto ? (
                              <span className="italic text-slate-600">{column.autoFill}</span>
                            ) : missing ? (
                              <span className="italic text-rose-300/60">required</span>
                            ) : text}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
                {data && gridRows.length === 0 && (
                  <tr>
                    <td
                      colSpan={columns.length + 1}
                      className="px-4 py-10 text-center text-sm text-slate-500"
                    >
                      {rows.length
                        ? `No rows on this page match “${filter.trim()}”.`
                        : filtered ? 'No rows hold these values any more.' : 'This table has no rows.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {(loading || saving) && (
            <div className="absolute inset-0 grid place-items-center rounded-lg bg-slate-950/60">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
            </div>
          )}
        </div>
      )}

      {/* Status bar + paging */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 break-words">
          <span className="font-semibold text-slate-300">{rangeLabel}</span>
          {filter.trim() && rows.length > 0 && (
            <span>{visible.length.toLocaleString()} shown after filter</span>
          )}
          {selectedColumn && (
            <span className="text-slate-500">
              <span className="text-slate-300">{selectedColumn.name}</span>
              {' · '}{KIND_LABEL[selectedColumn.kind] ?? selectedColumn.kind}
              {canEdit && !selectedColumn.editable && !selectedRow?.isNew && <>{' · '}locked: {selectedColumn.lockedReason}</>}
              {stats && (
                <>
                  {' · '}Count: <span className="text-slate-300">{stats.count.toLocaleString()}</span>
                  {stats.nums > 0 && (
                    <>
                      {' · '}Sum: <span className="text-slate-300">{fmtNumber(stats.sum)}</span>
                      {' · '}Average: <span className="text-slate-300">{fmtNumber(stats.avg)}</span>
                    </>
                  )}
                </>
              )}
            </span>
          )}
          {selectedRef && !isBlank(selectedValue) && (
            <button
              type="button"
              onClick={() => openTable(selectedRef.key, { filter: [{ column: selectedRef.column, value: selectedValue }] })}
              className="inline-flex items-center gap-1 text-indigo-300 transition hover:text-indigo-200"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open {selectedRef.table} row {String(selectedValue)}
            </button>
          )}
          {selectedKey && cellErrors[selectedKey] && (
            <span className="flex items-center gap-1 text-rose-300">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {cellErrors[selectedKey]}
            </span>
          )}
        </div>
        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:items-center">
          <select
            value={limit}
            onChange={(e) => goTo(0, Number(e.target.value))}
            className="h-9 min-w-0 rounded-lg border border-slate-700 bg-slate-900 pl-3 pr-7 text-xs font-medium text-slate-200 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
          </select>
          <Button
            size="sm"
            variant="secondary"
            icon={ChevronLeft}
            className="h-9 justify-center"
            disabled={loading || saving || offset === 0}
            onClick={() => goTo(Math.max(0, offset - limit))}
          >
            Prev
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="h-9 justify-center"
            disabled={loading || saving || !data?.hasMore}
            onClick={() => goTo(offset + limit)}
          >
            Next
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function CloseButton({ onClick, label = 'Dismiss' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white"
    >
      <X className="h-3.5 w-3.5" />
    </button>
  );
}

// One table still pointing at a row: what deleting the row does to it, and a
// way to open those rows.
function PlaceItem({ place, onOpen }) {
  const effect = EFFECTS[place.effect] ?? EFFECTS.broken;
  return (
    <li className="flex flex-col gap-2 px-2.5 py-2 sm:flex-row sm:items-center">
      <span className={`inline-flex w-fit shrink-0 items-center rounded px-1.5 py-0.5 text-[0.65rem] font-semibold uppercase tracking-wide ring-1 ring-inset ${effect.tone}`}>
        {effect.badge}
      </span>
      <span className="min-w-0 flex-1 break-words text-slate-300">
        <span className="font-semibold text-white">{place.label}</span>
        <span className="font-mono text-slate-500"> {place.table}.{place.column}</span>
        {place.when && <span className="text-slate-500"> where {place.when.column} = {place.when.value}</span>}
        {' · '}{plural(place.count, 'row')}
        {' · '}{effect.text(place)}
      </span>
      <Button
        size="sm"
        variant="secondary"
        icon={ExternalLink}
        onClick={onOpen}
        title={`Open ${place.table} showing only these rows`}
        className="h-8 shrink-0 self-start sm:self-auto"
      >
        Open
      </Button>
    </li>
  );
}

// Asked before a row is marked for deletion, and shown again if a save is
// refused because the row is still in use.
function DeleteCheck({ check, pkName, onCancel, onMark, onKeep, onOpen }) {
  const places = check.data?.places ?? [];
  const blocking = places.filter((p) => p.blocking);
  const blocked = blocking.length > 0;
  const who = `${pkName} ${check.pk}`;

  let title = `Delete ${who}?`;
  let text = places.length
    ? 'Other tables point at this row, but deleting it leaves them in order:'
    : 'Nothing else in the database points at this row. It is deleted when you save.';
  if (check.loading) {
    title = `Checking what still uses ${who}…`;
    text = 'Looking through every table that can point at this row.';
  } else if (check.error) {
    title = `Could not check ${who}`;
    text = check.error;
  } else if (blocked) {
    title = check.refused ? `The save was refused: ${who} is still in use` : `${who} cannot be deleted yet`;
    text = `It is still used in ${plural(blocking.length, 'place')}. Open each one and delete those rows or point them at another row, then delete this one.`;
  }

  return (
    <section
      aria-live="polite"
      className={`mb-3 rounded-lg border px-3 py-3 text-xs ${
        blocked || check.error ? 'border-rose-500/30 bg-rose-500/10' : 'border-slate-700 bg-slate-900/60'
      }`}
    >
      <div className="flex items-start gap-2.5">
        {check.loading
          ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-slate-400" />
          : <Trash2 className={`mt-0.5 h-4 w-4 shrink-0 ${blocked || check.error ? 'text-rose-300' : 'text-slate-400'}`} />}
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-white">{title}</p>
          <p className="mt-0.5 text-slate-400">{text}</p>
          {!check.loading && places.length > 0 && (
            <ul className="mt-2 divide-y divide-slate-800/80 overflow-hidden rounded-md border border-slate-800 bg-slate-950/60">
              {places.map((p) => (
                <PlaceItem
                  key={`${p.table}.${p.column}.${p.when?.value ?? ''}`}
                  place={p}
                  onOpen={() => onOpen(p)}
                />
              ))}
            </ul>
          )}
        </div>
        <CloseButton onClick={onCancel} label="Close" />
      </div>
      {!check.loading && (
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {check.refused && (
            <Button size="sm" variant="secondary" icon={Undo2} onClick={onKeep}>
              Keep this row
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={onCancel}>
            {blocked || check.error ? 'Close' : 'Cancel'}
          </Button>
          {!blocked && !check.error && (
            <Button size="sm" variant="danger" icon={Trash2} onClick={onMark}>
              Mark for deletion
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

// A refused save: every problem, with the table to fix it in where one applies.
function ProblemsPanel({ problems, rowLabel, onSelect, onOpen, onDismiss }) {
  const shown = problems.slice(0, 8);
  return (
    <section aria-live="polite" className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-3 text-xs">
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-white">
            Nothing was saved. {plural(problems.length, 'thing')} to fix first:
          </p>
          <ul className="mt-2 space-y-1.5">
            {shown.map((p) => (
              <li key={`${p.pk}-${p.column}-${p.message}`} className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                <button
                  type="button"
                  onClick={() => onSelect(p)}
                  className="min-w-0 flex-1 break-words text-left text-rose-100 transition hover:text-white"
                >
                  <span className="font-semibold">{rowLabel(p.pk)}</span>
                  {p.column && <span className="font-mono text-rose-200/80"> · {p.column}</span>}
                  {' — '}{p.message}
                </button>
                {p.place && (
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={ExternalLink}
                    onClick={() => onOpen(p.place)}
                    className="h-8 shrink-0 self-start sm:self-auto"
                  >
                    Open {p.place.table}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {problems.length > shown.length && (
            <p className="mt-1.5 text-rose-200/70">
              …and {plural(problems.length - shown.length, 'more')}, marked red in the sheet.
            </p>
          )}
        </div>
        <CloseButton onClick={onDismiss} />
      </div>
    </section>
  );
}

// After saving new rows: the rows the app expects beside them (a new player's
// wallet and settings), each with a shortcut that opens that table with a new
// row already pointing back here.
function NeedsPanel({ needs, onAdd, onDismiss }) {
  return (
    <section aria-live="polite" className="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-3 text-xs">
      <div className="flex items-start gap-2.5">
        <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-white">Saved. The new rows still need these rows to work:</p>
          <ul className="mt-2 space-y-1.5">
            {needs.map((n) => (
              <li key={`${n.pk}-${n.table}-${n.column}`} className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
                <span className="min-w-0 flex-1 break-words text-emerald-50">
                  <span className="font-semibold">{n.label}</span>
                  {' — a row with '}
                  <span className="font-mono">{n.column} = {n.value}</span>
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={Plus}
                  onClick={() => onAdd(n)}
                  className="h-8 shrink-0 self-start sm:self-auto"
                >
                  Add in {n.table}
                </Button>
              </li>
            ))}
          </ul>
        </div>
        <CloseButton onClick={onDismiss} />
      </div>
    </section>
  );
}

// While there are new rows: the tables their id columns point at (each id
// must already exist there), and the rows a new row needs beside it.
function NewRowLinks({ columns, companions, onOpen }) {
  const linked = columns.filter((c) => c.insertable && c.references?.length);
  if (!linked.length && !companions.length) return null;
  const when = companions[0]?.when;
  return (
    <section className="mb-3 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2.5 text-xs text-slate-400">
      <div className="flex items-start gap-2.5">
        <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
        <div className="min-w-0 flex-1 space-y-1.5">
          {linked.length > 0 && (
            <>
              <p>
                <span className="font-semibold text-slate-200">New rows point at other tables.</span>
                {' '}Each id must already exist there. Open a table to look one up, or add the row there first.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {linked.flatMap((c) => c.references.map((r) => (
                  <button
                    key={`${c.name}-${r.table}-${r.when?.value ?? ''}`}
                    type="button"
                    onClick={() => onOpen(r.key)}
                    title={`Open ${r.table}`}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-[0.7rem] text-slate-300 transition hover:border-indigo-500/50 hover:text-white"
                  >
                    {c.name}
                    {c.required && <span className="text-rose-300">*</span>}
                    <span className="text-slate-600">→</span>
                    {r.table}
                    {r.when && <span className="text-slate-500">({r.when.column}={r.when.value})</span>}
                    <ExternalLink className="h-3 w-3 text-slate-500" />
                  </button>
                )))}
              </div>
            </>
          )}
          {companions.length > 0 && (
            <p>
              Each new row{when ? ` with ${when.column} = ${when.value}` : ''} also needs a row in
              {' '}{companions.map((c) => c.table).join(' and ')}. After saving you get a button to add them.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

// The in-cell editor: a dropdown for TRUE/FALSE and choice columns, a text
// box for everything else. Keys stop here so the grid does not also act on
// them (and Esc does not close the modal).
function CellEditor({ column, value, seed, onCommit, onCancel, onSaveShortcut }) {
  const inputRef = useRef(null);
  const done = useRef(false);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    // Typing into a cell replaces it (caret at the end); Enter / F2 / a
    // double-click keeps the value and selects it, as Excel does.
    if (el.tagName === 'INPUT') {
      if (seed != null) el.setSelectionRange(el.value.length, el.value.length);
      else el.select();
    } else {
      try {
        el.showPicker?.();
      } catch {
        // Older browsers, or no user gesture: the focused dropdown still works.
      }
    }
  }, [seed]);

  const finish = (next, dRow = 0, dCol = 0) => {
    if (done.current) return;
    done.current = true;
    onCommit(next, dRow, dCol);
  };
  const cancel = () => {
    if (done.current) return;
    done.current = true;
    onCancel();
  };

  const box = 'absolute inset-y-0 left-0 z-10 h-full w-[max(100%,14rem)] border-2 border-indigo-400 bg-slate-950 px-2 text-xs text-white focus:outline-none';

  if (column.kind === 'bool' || column.choices) {
    const options = column.kind === 'bool'
      ? [[true, 'TRUE'], [false, 'FALSE']]
      : column.choices;
    const current = options.findIndex(([v]) => sameValue(v, value));
    return (
      <select
        ref={inputRef}
        className={box}
        defaultValue={current >= 0 ? String(current) : ''}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => finish(e.target.value === '' ? null : options[Number(e.target.value)][0])}
        onBlur={cancel}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            e.preventDefault();
            cancel();
          }
        }}
      >
        {(column.nullable || current < 0) && <option value="">{column.nullable ? 'NULL (empty)' : '—'}</option>}
        {options.map(([v, label], i) => (
          <option key={String(v)} value={String(i)}>
            {column.kind === 'bool' || String(v) === String(label) ? label : `${v} — ${label}`}
          </option>
        ))}
      </select>
    );
  }

  return (
    <input
      ref={inputRef}
      className={box}
      defaultValue={seed != null ? seed : norm(value)}
      maxLength={column.maxLength || undefined}
      placeholder={column.nullable ? 'NULL' : ''}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          if (!done.current) {
            done.current = true;
            onSaveShortcut(e.target.value);
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          finish(e.target.value, 1, 0);
        } else if (e.key === 'Tab') {
          e.preventDefault();
          finish(e.target.value, 0, e.shiftKey ? -1 : 1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          cancel();
        }
      }}
    />
  );
}
