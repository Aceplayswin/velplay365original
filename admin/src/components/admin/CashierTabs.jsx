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

import { Info, RotateCcw } from 'lucide-react';
import PlayerPicker from '@/components/admin/PlayerPicker';
import { DateRangeInput, inr } from '@/components/admin/AdminShell';
import { PeriodSelect, StatusChips } from '@/components/admin/DetailUI';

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

// Local calendar day as YYYY-MM-DD (the API's date filter format).
const isoDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Period dropdown choices; "Today" is the screens' default. */
export function cashierPeriods() {
  const now = new Date();
  const today = isoDay(now);
  const back = (n) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - n));
  return [
    { label: 'Today', from: today, to: today },
    { label: 'Yesterday', from: back(1), to: back(1) },
    { label: 'Last 7 days', from: back(6), to: today },
    { label: 'Last 30 days', from: back(29), to: today },
    { label: 'This month', from: isoDay(new Date(now.getFullYear(), now.getMonth(), 1)), to: today },
    { label: 'All time', from: '', to: '' },
  ];
}

const STATUS_DOT = { pending: 'bg-amber-400', approved: 'bg-emerald-400', rejected: 'bg-rose-400' };

/**
 * The one filter bar of the Deposits / Withdrawals screens (FILTER BAR
 * STANDARD in memory.md), above the cards:
 *   search box (filters the table as you type + picks a player for the cards)
 *   → status chips with counts → page selects (`children`) → period → dates → reset.
 * `onReset` is passed only when there is something to reset.
 */
export function CashierFilterBar({
  player,
  onPlayer,
  onTerm,
  searchPlaceholder,
  tab,
  onTab,
  counts,
  dateFrom,
  dateTo,
  onDates,
  onReset,
  children,
}) {
  return (
    <div className="mb-3 rounded-xl border border-slate-800 bg-slate-900 p-2 sm:mb-5">
      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center 2xl:flex-nowrap">
        <div className="min-w-0 lg:flex-[1_1_12rem]">
          <PlayerPicker
            label={null}
            value={player}
            onChange={onPlayer}
            onTermChange={onTerm}
            placeholder={searchPlaceholder}
          />
        </div>
        <StatusChips
          items={CASHIER_TABS.map(([key, label]) => ({
            key,
            label,
            count: cashierTabCount(counts, key),
            dot: STATUS_DOT[key],
          }))}
          value={tab}
          onChange={onTab}
        />
        {children}
        <PeriodSelect
          options={cashierPeriods()}
          from={dateFrom}
          to={dateTo}
          onChange={({ from, to }) => onDates(from, to)}
        />
        {/* Dates + Reset stay together on one line; Reset is an icon button
            from sm up so the whole bar fits one row on desktop. */}
        <div className="flex min-w-0 items-center gap-2 lg:flex-none">
          <DateRangeInput
            className="min-w-0 flex-1"
            from={dateFrom}
            to={dateTo}
            fromMax={dateTo || undefined}
            toMin={dateFrom || undefined}
            onFromChange={(e) => onDates(e.target.value, dateTo)}
            onToChange={(e) => onDates(dateFrom, e.target.value)}
          />
          {onReset && (
            <button
              type="button"
              onClick={onReset}
              title="Reset to everyone, today"
              aria-label="Reset filters"
              className="inline-flex h-[46px] shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 text-sm font-semibold text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 sm:h-[42px] sm:w-[42px] sm:px-0"
            >
              <RotateCcw className="h-4 w-4" />
              <span className="sm:hidden">Reset</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Phone card for a Deposits / Withdrawals row, built from the page's own
 * columns so it always shows what the table shows: user and status on top, the
 * amount prominent, every other column as a label/value pair, and the
 * Approve / Reject actions full width at the bottom.
 */
export function cashierMobileCard(columns) {
  const byKey = Object.fromEntries(columns.map((c) => [c.key, c]));
  // Shown in the card's header area rather than the detail list.
  const TOP = ['username', 'status', 'amount', 'actions', 'cashier_category', 'id', 'created_at'];
  const rest = columns.filter((c) => !TOP.includes(c.key) && c.label);
  const render = (key, row, i) => byKey[key]?.render?.(row, i);
  // A detail is listed only when the row actually holds a value for it, so
  // the card never fills with "—" placeholders.
  const hasValue = (row, key) => {
    const v = row[key];
    return v !== null && v !== undefined && String(v).trim() !== '';
  };
  return (row, i) => {
    const actions = render('actions', row, i);
    const details = rest.filter((c) => hasValue(row, c.key));
    return (
      <>
        {/* Who · status */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 text-sm">{render('username', row, i)}</div>
          <div className="shrink-0">{render('status', row, i)}</div>
        </div>

        {/* Amount · category */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          {byKey.amount && (
            <div className="font-display text-xl font-bold tabular-nums">{render('amount', row, i)}</div>
          )}
          {byKey.cashier_category && <div className="text-xs">{render('cashier_category', row, i)}</div>}
        </div>

        {/* Reference line: transaction id and when it was raised */}
        {(byKey.id || byKey.created_at) && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
            {byKey.id && (
              <span className="inline-flex items-center gap-1 font-mono">
                #{render('id', row, i)}
              </span>
            )}
            {byKey.id && byKey.created_at && <span className="text-slate-700">•</span>}
            {byKey.created_at && <span>{render('created_at', row, i)}</span>}
          </div>
        )}

        {details.length > 0 && (
          <dl className="mt-2.5 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/50 px-3">
            {details.map((c) => (
              <div key={c.key} className="flex items-start justify-between gap-3 py-2">
                <dt className="shrink-0 pt-px text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {c.label}
                </dt>
                <dd className="min-w-0 break-words text-right text-xs text-slate-200 [&>*]:justify-end">
                  {c.render ? c.render(row, i) : row[c.key]}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {actions ? (
          <div className="mt-3 [&>div]:grid [&>div]:grid-cols-2 [&>div]:gap-2 [&_button]:w-full [&_button]:py-2.5">
            {actions}
          </div>
        ) : null}
      </>
    );
  };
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
 * Full-width totals bar under a cashier list (DataTable `summaryBar`).
 * `pageRows` are the rows on screen and `allRows` every row the search and
 * filters kept; `counted` keeps the rows that may be added at all (Deposits
 * leaves out manual adjustments). `note` is a short caveat line.
 */
export function CashierTotalBar({
  pageRows,
  allRows,
  tab,
  noun,
  tone = 'text-emerald-400',
  counted = () => true,
  note,
}) {
  const listed = allRows.filter(counted);
  const page = cashierTotalRows(pageRows.filter(counted), tab);
  const all = cashierTotalRows(listed, tab);
  const word = tab === 'pending' || tab === 'rejected' ? tab : 'approved';
  const notAdded = listed.length - all.length;
  const multiPage = allRows.length > pageRows.length;
  const tiles = [
    { label: multiPage ? 'Total · this page' : 'Total', value: inr(sumAmount(page)), cls: tone },
    multiPage && { label: 'Total · all pages', value: inr(sumAmount(all)), cls: 'text-white' },
    { label: `${word} ${noun}s`, value: all.length.toLocaleString('en-IN'), cls: 'text-white' },
    notAdded > 0 && {
      label: 'Pending / rejected not added',
      value: notAdded.toLocaleString('en-IN'),
      cls: 'text-amber-300',
    },
  ].filter(Boolean);
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-2 sm:p-2.5">
      <div className="flex flex-wrap gap-2">
        {tiles.map((t) => (
          <div
            key={t.label}
            className="min-w-0 flex-[1_1_9rem] rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 sm:flex-[1_1_11rem] sm:px-4 sm:py-2.5"
          >
            <p className="truncate text-[11px] font-medium uppercase tracking-wider text-slate-500">{t.label}</p>
            <p className={`mt-0.5 break-all text-base font-bold tabular-nums sm:text-lg ${t.cls}`}>{t.value}</p>
          </div>
        ))}
      </div>
      {note && (
        <p className="mt-2 flex items-center gap-1.5 px-1 text-xs text-slate-500">
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {note}
        </p>
      )}
    </div>
  );
}

// Status colour per tab: a dot beside the label, and the count's tint when
// that status still needs attention (anything pending).
const TAB_DOT = {
  pending: 'bg-amber-400',
  approved: 'bg-emerald-400',
  rejected: 'bg-rose-400',
};

export default function CashierTabs({ tab, onChange, counts }) {
  return (
    <div
      role="tablist"
      aria-label="Request status"
      className="mb-3 grid w-full grid-cols-4 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 sm:mb-4"
    >
      {CASHIER_TABS.map(([key, label]) => {
        const active = tab === key;
        const count = cashierTabCount(counts, key);
        const attention = key === 'pending' && count > 0;
        return (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(key)}
            className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-semibold transition sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm md:justify-between ${
              active
                ? 'bg-indigo-600 text-white shadow-sm shadow-black/30'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            <span className="flex min-w-0 items-center gap-1.5 sm:gap-2">
              {TAB_DOT[key] && (
                <span
                  aria-hidden
                  className={`hidden h-1.5 w-1.5 shrink-0 rounded-full min-[400px]:block sm:h-2 sm:w-2 ${active ? 'bg-white' : TAB_DOT[key]}`}
                />
              )}
              <span className="truncate">{label}</span>
            </span>
            {/* A count of 0 is worth showing — "nothing to action" is the
                answer an operator opening this screen is looking for. */}
            {count != null && (
              <span
                className={`grid h-5 min-w-[1.25rem] shrink-0 place-items-center rounded-full px-1.5 text-[10px] font-bold tabular-nums sm:text-[11px] ${
                  active
                    ? 'bg-white/20 text-white'
                    : attention
                      ? 'bg-amber-500/15 text-amber-300 ring-1 ring-inset ring-amber-500/30'
                      : 'bg-slate-800 text-slate-500'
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
