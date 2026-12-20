'use client';

// On-screen viewer for any export on the Reports screen.
//
// Pages through the API's /preview endpoint, which serves the same rows the
// download holds, and lays them out the way the workbook opens in Excel:
// lettered columns, numbered rows, the bold header as row 1. A row keeps its
// number from the file even when this page is sorted or filtered, so "row 57"
// here is row 57 in the downloaded sheet.

import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Loader2, Search,
} from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import { Button, ErrorState, Input, Modal } from '@/components/admin/AdminShell';

const PAGE_SIZES = [50, 100, 250, 500];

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

// Dates arrive already formatted ("12 Jan 2026 10:00 AM"), so a string sort
// would order them by day of the month. Sort those on a numeric key instead.
const MONTHS = {
  Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6,
  Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12,
};
const DATE_CELL = /^(\d{2}) ([A-Z][a-z]{2}) (\d{4})(?: (\d{2}):(\d{2}) ([AP]M))?$/;

function sortKey(value) {
  if (typeof value !== 'string') return value;
  const m = DATE_CELL.exec(value);
  if (!m || !MONTHS[m[2]]) return value;
  const [, day, mon, year, hh = '12', mm = '00', half = 'AM'] = m;
  const hour = (Number(hh) % 12) + (half === 'PM' ? 12 : 0);
  return Number(year) * 1e8 + MONTHS[mon] * 1e6 + Number(day) * 1e4 + hour * 100 + Number(mm);
}

function compareCells(a, b) {
  const ka = sortKey(a);
  const kb = sortKey(b);
  if (typeof ka === 'number' && typeof kb === 'number') return ka - kb;
  return String(ka).localeCompare(String(kb), undefined, { numeric: true, sensitivity: 'base' });
}

const isBlank = (v) => v === '' || v === null || v === undefined;
const fmtNumber = (n) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });

/**
 * @param title, subtitle  modal heading
 * @param path        preview endpoint, query string included; offset/limit are appended
 * @param total       row count when the caller already knows it (raw tables)
 * @param downloads   [{ id, label, run }] — the same downloads the card offers
 * @param busy        id of the download in flight, from the page's own state
 */
export function SheetViewer({ title, subtitle, path, total, downloads = [], busy, onClose }) {
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(100);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState(null); // { col, dir: 1 | -1 }
  const [selected, setSelected] = useState(null); // { n, col }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const sep = path.includes('?') ? '&' : '?';
    adminApi(`${path}${sep}offset=${offset}&limit=${limit}`)
      .then((res) => {
        if (!active) return;
        setData(res);
        setSelected(null);
      })
      .catch((e) => active && setError(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [path, offset, limit, reloadKey]);

  const header = data?.header ?? [];

  // Header is row 1 of the file, so the first data row is row 2.
  const rows = useMemo(
    () => (data?.rows ?? []).map((cells, i) => ({ n: data.offset + i + 2, cells })),
    [data],
  );

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    let out = q
      ? rows.filter((r) => r.cells.some((v) => String(v ?? '').toLowerCase().includes(q)))
      : rows;
    if (sort) {
      const { col, dir } = sort;
      out = [...out].sort((a, b) => {
        const va = a.cells[col];
        const vb = b.cells[col];
        // Blanks stay at the bottom whichever way the column is sorted.
        if (isBlank(va) || isBlank(vb)) return isBlank(va) - isBlank(vb);
        return compareCells(va, vb) * dir;
      });
    }
    return out;
  }, [rows, filter, sort]);

  // Ascending, then descending, then back to the file's own order.
  const toggleSort = (col) => setSort((s) => {
    if (s?.col !== col) return { col, dir: 1 };
    return s.dir === 1 ? { col, dir: -1 } : null;
  });

  const selectedRow = selected ? rows.find((r) => r.n === selected.n) : null;
  const selectedValue = selectedRow ? selectedRow.cells[selected.col] : null;

  // Excel's status bar: count, and sum/average when the column is numeric.
  const stats = useMemo(() => {
    if (!selected) return null;
    const values = visible.map((r) => r.cells[selected.col]).filter((v) => !isBlank(v));
    const nums = values.filter((v) => typeof v === 'number');
    const sum = nums.reduce((s, v) => s + v, 0);
    return { count: values.length, nums: nums.length, sum, avg: nums.length ? sum / nums.length : 0 };
  }, [selected, visible]);

  const first = (data?.offset ?? offset) + 1;
  const last = (data?.offset ?? offset) + rows.length;
  const rangeLabel = rows.length
    ? `Rows ${first.toLocaleString()}–${last.toLocaleString()}${total != null ? ` of ${total.toLocaleString()}` : ''}`
    : 'No rows';

  return (
    <Modal
      open
      onClose={onClose}
      size="2xl"
      title={title}
      subtitle={subtitle}
      leading={(
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
          <FileSpreadsheet className="h-4 w-4" />
        </span>
      )}
    >
      {/* Toolbar — one row on desktop: filter · formula bar · downloads.
          Phones stack: filter, formula bar, then full-width download buttons. */}
      <div className="mb-3 flex flex-col gap-2 lg:flex-row lg:items-stretch">
        <div className="relative w-full shrink-0 lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          {/* Inline padding: Input's own `sm:px-3.5` would beat a pl-9 class
              from sm up and put the text under the icon. */}
          <Input
            style={{ paddingLeft: '2.25rem' }}
            className="h-10"
            placeholder="Filter rows on this page…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>

        {/* Formula bar: the selected cell's address and its full value. */}
        <div className="flex min-h-10 min-w-0 flex-1 items-stretch overflow-hidden rounded-lg border border-slate-800 bg-slate-950 text-xs">
          <span className="flex w-16 shrink-0 items-center justify-center border-r border-slate-800 font-mono font-semibold text-slate-300">
            {selected ? `${columnLetter(selected.col)}${selected.n}` : '—'}
          </span>
          <span className="flex items-center border-r border-slate-800 px-2.5 font-serif italic text-slate-500">
            fx
          </span>
          <div className="flex max-h-16 min-w-0 flex-1 select-text items-center overflow-y-auto break-all px-3 py-2">
            {selected
              ? <span className="text-slate-200">{String(selectedValue ?? '')}</span>
              : <span className="text-slate-500">Click a cell to see its full value</span>}
          </div>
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

      {/* Grid */}
      {error && !data ? (
        <ErrorState message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : (
        <div className="relative">
          <div className="max-h-[calc(90dvh-19rem)] min-h-[12rem] overflow-auto rounded-lg border border-slate-800 bg-slate-950 [color-scheme:dark] sm:max-h-[calc(90vh-17rem)] lg:max-h-[calc(90vh-14rem)] [&::-webkit-scrollbar-corner]:bg-slate-950">
            <table className="border-separate border-spacing-0 text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 top-0 z-30 h-6 min-w-[3rem] border-b border-r border-slate-800 bg-slate-900" />
                  {header.map((_, c) => (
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
                  {header.map((label, c) => (
                    <th
                      key={c}
                      className="sticky top-6 z-20 border-b border-r border-slate-700 bg-slate-800 p-0 text-left"
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(c)}
                        title="Sort this page by this column"
                        className="flex w-full items-center gap-1 whitespace-nowrap px-2.5 py-1.5 font-semibold text-white transition hover:bg-slate-700/60"
                      >
                        {label}
                        {sort?.col === c && (sort.dir === 1
                          ? <ArrowUp className="h-3 w-3 text-indigo-300" />
                          : <ArrowDown className="h-3 w-3 text-indigo-300" />)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.n} className="group">
                    <th
                      scope="row"
                      className={`sticky left-0 z-10 border-b border-r border-slate-800 px-2 text-right font-normal tabular-nums ${
                        selected?.n === row.n ? 'bg-indigo-950 text-indigo-200' : 'bg-slate-900 text-slate-500'
                      }`}
                    >
                      {row.n}
                    </th>
                    {row.cells.map((value, c) => {
                      const isSelected = selected?.n === row.n && selected.col === c;
                      const text = isBlank(value) ? '' : String(value);
                      return (
                        <td
                          key={c}
                          title={text.length > 40 ? text : undefined}
                          onClick={() => setSelected({ n: row.n, col: c })}
                          className={`max-w-[18rem] cursor-cell truncate border-b border-r border-slate-800/80 px-2.5 py-1 ${
                            typeof value === 'number' ? 'text-right tabular-nums' : ''
                          } ${
                            isSelected
                              ? 'bg-indigo-500/10 text-white outline outline-2 -outline-offset-2 outline-indigo-400'
                              : 'text-slate-300 group-hover:bg-slate-900/70'
                          }`}
                        >
                          {text}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {data && visible.length === 0 && (
                  <tr>
                    <td
                      colSpan={header.length + 1}
                      className="px-4 py-10 text-center text-sm text-slate-500"
                    >
                      {rows.length
                        ? `No rows on this page match “${filter.trim()}”.`
                        : 'No rows for these filters.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {loading && (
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
          {stats && (
            <span className="text-slate-500">
              {header[selected.col]}
              {' · '}Count: <span className="text-slate-300">{stats.count.toLocaleString()}</span>
              {stats.nums > 0 && (
                <>
                  {' · '}Sum: <span className="text-slate-300">{fmtNumber(stats.sum)}</span>
                  {' · '}Average: <span className="text-slate-300">{fmtNumber(stats.avg)}</span>
                </>
              )}
            </span>
          )}
        </div>
        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:items-center">
          <select
            value={limit}
            onChange={(e) => {
              setLimit(Number(e.target.value));
              setOffset(0);
            }}
            className="h-9 min-w-0 rounded-lg border border-slate-700 bg-slate-900 pl-3 pr-7 text-xs font-medium text-slate-200 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          >
            {PAGE_SIZES.map((n) => <option key={n} value={n}>{n} / page</option>)}
          </select>
          <Button
            size="sm"
            variant="secondary"
            icon={ChevronLeft}
            className="h-9 justify-center"
            disabled={loading || offset === 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}
          >
            Prev
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="h-9 justify-center"
            disabled={loading || !data?.hasMore}
            onClick={() => setOffset(offset + limit)}
          >
            Next
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </Modal>
  );
}
