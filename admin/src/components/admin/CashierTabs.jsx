'use client';

/**
 * All / Pending / Approved / Rejected switcher for the Deposits and Withdrawals
 * screens, and the other pieces both screens share: the player and date bar
 * and the list's Total.
 *
 * Both screens review the same kind of request and differ only in wording, so
 * the tab strip lives here rather than being copied into each page and drifting.
 * The same keys drive the Status select in each page's filter drawer, so the two
 * controls always agree.
 */

import { RotateCcw } from 'lucide-react';
import PlayerPicker from '@/components/admin/PlayerPicker';
import { Button, Field, Input, inr } from '@/components/admin/AdminShell';

export const CASHIER_TABS = [
  ['all', 'All'],
  ['pending', 'Pending'],
  ['approved', 'Approved'],
  ['rejected', 'Rejected'],
];

/** Status filter choices: same keys as the tabs, worded the way ops asked. */
export const CASHIER_STATUS_OPTIONS = [
  ['all', 'All'],
  ['approved', 'Success'],
  ['pending', 'Pending'],
  ['rejected', 'Rejected'],
];

/** Badge count for a tab; "All" is the sum since the counts endpoint is per-status. */
export function cashierTabCount(counts, key) {
  if (!counts) return undefined;
  if (key === 'all') {
    return (counts.pending ?? 0) + (counts.approved ?? 0) + (counts.rejected ?? 0);
  }
  return counts[key];
}

/**
 * Who and when the page covers: one player (or everyone) over a range of
 * request dates. The cards, the tab counts and the list all follow it.
 * `onReset` is passed only when there is something to reset.
 */
export function CashierRangeBar({
  player,
  onPlayer,
  dateFrom,
  dateTo,
  onDateFrom,
  onDateTo,
  onReset,
}) {
  return (
    <div className="mb-5 grid gap-3 rounded-xl border border-slate-800 bg-slate-900 p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
      <PlayerPicker value={player} onChange={onPlayer} />
      <Field label="From">
        <Input
          type="date"
          value={dateFrom}
          max={dateTo || undefined}
          onChange={(e) => onDateFrom(e.target.value)}
        />
      </Field>
      <Field label="To">
        <Input
          type="date"
          value={dateTo}
          min={dateFrom || undefined}
          onChange={(e) => onDateTo(e.target.value)}
        />
      </Field>
      {onReset ? (
        <Button variant="secondary" size="lg" icon={RotateCcw} onClick={onReset}>
          Reset
        </Button>
      ) : (
        <span aria-hidden className="hidden md:block" />
      )}
    </div>
  );
}

/**
 * The rows a list's Total adds up. On All and Approved only approved requests
 * count, so money still pending or turned down is never added to money that
 * moved; Pending and Rejected add their own rows.
 */
export function cashierTotalRows(rows, tab) {
  if (tab === 'pending' || tab === 'rejected') return rows;
  return rows.filter((r) => r.status === 'completed');
}

const sumAmount = (rows) =>
  Math.round(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0) * 100) / 100;

/**
 * Footer cell for a cashier list's Amount column. `pageRows` are the rows on
 * screen and `allRows` every row the search and filters kept; `counted` keeps
 * the rows that may be added at all (Deposits leaves out manual adjustments).
 */
export function CashierTotal({
  pageRows,
  allRows,
  tab,
  noun,
  tone = 'text-emerald-400',
  counted = () => true,
  children,
}) {
  const listed = allRows.filter(counted);
  const page = cashierTotalRows(pageRows.filter(counted), tab);
  const all = cashierTotalRows(listed, tab);
  const word = tab === 'pending' || tab === 'rejected' ? tab : 'approved';
  const notAdded = listed.length - all.length;
  return (
    <div>
      <span className={`font-bold ${tone}`}>{inr(sumAmount(page))}</span>
      {allRows.length > pageRows.length && (
        <p className="text-xs font-normal text-slate-500">
          {inr(sumAmount(all))} across all pages
        </p>
      )}
      <p className="text-xs font-normal text-slate-500">
        {all.length} {word} {all.length === 1 ? noun : `${noun}s`}
      </p>
      {notAdded > 0 && (
        <p className="text-xs font-normal text-slate-500">
          {notAdded} pending or rejected not added
        </p>
      )}
      {children}
    </div>
  );
}

export default function CashierTabs({ tab, onChange, counts }) {
  return (
    <div className="mb-4 flex w-fit gap-1 rounded-lg border border-slate-800 bg-slate-900 p-1">
      {CASHIER_TABS.map(([key, label]) => {
        const active = tab === key;
        const count = cashierTabCount(counts, key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onChange(key)}
            aria-current={active ? 'page' : undefined}
            className={`flex items-center gap-2 rounded-md px-4 py-1.5 text-sm font-medium transition ${
              active ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
            {/* A count of 0 is worth showing — "nothing to action" is the
                answer an operator opening this screen is looking for. */}
            {count != null && (
              <span
                className={`rounded px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                  active ? 'bg-indigo-500/40 text-white' : 'bg-slate-800 text-slate-400'
                }`}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
