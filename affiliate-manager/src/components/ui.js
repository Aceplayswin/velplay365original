'use client';

import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, RefreshCw } from 'lucide-react';

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-display text-2xl font-bold text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 text-slate-500">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function Card({ title, subtitle, children, className = '' }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-slate-200 bg-white ${className}`}>
      {title && (
        <header className="border-b border-slate-100 px-5 py-4">
          <h2 className="font-semibold text-slate-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </header>
      )}
      {children}
    </section>
  );
}

export function StatCard({ label, value, hint }) {
  return (
    <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="mt-1.5 break-words text-2xl font-semibold text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

const STATUS_STYLES = {
  good: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  warn: 'border-amber-200 bg-amber-50 text-amber-800',
  bad: 'border-red-200 bg-red-50 text-red-800',
  idle: 'border-slate-200 bg-slate-50 text-slate-600',
};

// Every value the affiliate, referral, ledger and payout status columns can hold.
// Anything else, such as a referral's `dormant`, shows as neutral.
const STATUS_KINDS = {
  approved: 'good',
  active: 'good',
  paid: 'good',
  requested: 'warn',
  pending: 'warn',
  suspended: 'bad',
  blocked: 'bad',
  rejected: 'bad',
  clawed_back: 'bad',
};

/** Always carries its word, so the state is never told by colour alone. */
export function StatusBadge({ status }) {
  const kind = STATUS_KINDS[status] || 'idle';
  const text = String(status || 'unknown').replace(/_/g, ' ');
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLES[kind]}`}>
      {text}
    </span>
  );
}

export function TierBadge({ tier }) {
  return (
    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700">
      {tier || '—'}
    </span>
  );
}

/** Loading, failed and empty, in one place. A failed load must not read as "no data". */
export function DataState({ loading, error, empty, onRetry, children, emptyTitle = 'Nothing here yet', emptyHint }) {
  if (loading) {
    return (
      <div className="space-y-3 p-5" aria-busy="true" aria-label="Loading">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-5 animate-pulse rounded bg-slate-100" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
        <AlertTriangle className="h-8 w-8 text-red-500" />
        <div>
          <p className="font-semibold text-slate-800">Could not load this</p>
          <p className="mt-1 text-slate-500">{error}</p>
        </div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-4 w-4" />
            Try again
          </button>
        )}
      </div>
    );
  }
  if (empty) {
    return (
      <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
        <Inbox className="h-8 w-8 text-slate-400" />
        <p className="font-medium text-slate-700">{emptyTitle}</p>
        {emptyHint && <p className="max-w-sm text-slate-500">{emptyHint}</p>}
      </div>
    );
  }
  return children;
}

/** Server-side pager. `page` is zero-based. */
export function Pagination({ page, total, perPage, onPage, noun = 'row' }) {
  if (total === 0) return null;
  const pages = Math.max(Math.ceil(total / perPage), 1);
  const first = page * perPage + 1;
  const last = Math.min((page + 1) * perPage, total);
  const button = 'rounded-lg border border-slate-300 p-2 text-slate-600 enabled:hover:bg-slate-50 disabled:opacity-40';

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-slate-500">
      <p>
        {first.toLocaleString('en-IN')}–{last.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}{' '}
        {noun}{total === 1 ? '' : 's'}
      </p>
      <div className="flex items-center gap-2">
        <button type="button" disabled={page === 0} onClick={() => onPage(page - 1)} className={button} aria-label="Previous page">
          <ChevronLeft className="h-4 w-4" />
        </button>
        <span className="tabular-nums">{page + 1} / {pages}</span>
        <button type="button" disabled={page >= pages - 1} onClick={() => onPage(page + 1)} className={button} aria-label="Next page">
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

/** Table cell classes. Numbers line up in columns, so they use tabular figures. */
const cell = 'px-4 py-3 first:pl-5 last:pr-5';
export const th = `${cell} whitespace-nowrap text-left text-xs font-medium text-slate-500`;
export const thNum = `${cell} whitespace-nowrap text-right text-xs font-medium text-slate-500`;
export const td = `${cell} text-slate-700`;
export const tdNum = `${cell} whitespace-nowrap text-right tabular-nums text-slate-700`;
