'use client';

import { Fragment, useState } from 'react';
import { Search, ChevronRight, ChevronDown } from 'lucide-react';
import { fmtDateShort, inr, label } from '../../../../lib/format';

const STATUS_STYLES = {
  active:  'bg-emerald-50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-900/30',
  dormant: 'bg-amber-50 dark:bg-amber-950/20 text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-900/30',
  blocked: 'bg-red-50 dark:bg-red-950/20 text-red-700 dark:text-red-400 border-red-200 dark:border-red-900/30',
};

// Qualification as shown on each row. `gated` false means the programme has no
// deposit rules, so a first deposit is all it takes.
const QUAL = {
  qualified: { text: 'Qualified', cls: 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-950/20 dark:border-emerald-900/30', bar: 'bg-emerald-500' },
  in_progress: { text: 'In progress', cls: 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-400 dark:bg-sky-950/20 dark:border-sky-900/30', bar: 'bg-sky-500' },
  not_started: { text: 'No deposit yet', cls: 'text-slate-600 bg-slate-50 border-slate-200 dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700', bar: 'bg-slate-400' },
  awaiting_deposit: { text: 'Awaiting deposit', cls: 'text-slate-600 bg-slate-50 border-slate-200 dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700', bar: 'bg-slate-400' },
  expired: { text: 'Expired', cls: 'text-rose-700 bg-rose-50 border-rose-200 dark:text-rose-400 dark:bg-rose-950/20 dark:border-rose-900/30', bar: 'bg-rose-500' },
  below_minimum: { text: 'Below CPA minimum', cls: 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-950/20 dark:border-amber-900/30', bar: 'bg-amber-500' },
};

function QualificationCell({ q, open, onToggle }) {
  if (!q) return <span className="text-slate-400">—</span>;
  const meta = QUAL[q.status] || QUAL.not_started;
  return (
    <div className="min-w-[150px] space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${meta.cls}`}>{meta.text}</span>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onToggle(); }}
          className="flex items-center gap-0.5 rounded-md border border-slate-200 px-1 text-[10px] font-bold text-sky-600 dark:border-slate-700"
          title="Show qualification details"
        >
          {Math.round(q.progress_pct)}%
          {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </button>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div className={`h-full rounded-full ${meta.bar}`} style={{ width: `${Math.min(q.progress_pct, 100)}%` }} />
      </div>
    </div>
  );
}

function QualificationTracker({ q }) {
  const items = [
    ['Deposited', inr(q.deposited)],
    q.gated ? ['Target', inr(q.target_amount)] : ['CPA minimum', inr(q.target_amount)],
    q.gated && ['Still needed', inr(q.remaining_amount)],
    q.gated && ['Deposits used', q.deposit_limit ? `${q.deposit_count} of ${q.deposit_limit}` : q.deposit_count],
    q.gated && q.remaining_deposits != null && ['Deposits left', q.remaining_deposits],
    q.gated && q.period_days > 0 && ['Window', `${q.period_days} days`],
    q.days_left != null && ['Days left', q.days_left],
    ['Qualified on', q.qualified_at ? fmtDateShort(q.qualified_at) : '—'],
    ['CPA paid', q.cpa_paid ? 'Yes' : 'No'],
  ].filter(Boolean);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-lg border border-slate-200 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-900">
          <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400">{k}</div>
          <div className={`mt-0.5 font-mono text-sm font-black ${k === 'Days left' && Number(v) <= 3 ? 'text-rose-500' : 'text-slate-800 dark:text-slate-100'}`}>{v}</div>
        </div>
      ))}
      {q.gated && (
        <p className="col-span-2 self-center text-[11px] text-slate-500 sm:col-span-5">
          Commission for this player starts once their deposits add up to {inr(q.target_amount)}
          {q.deposit_limit ? ` within their first ${q.deposit_limit} deposit(s)` : ''}
          {q.period_days ? `, inside ${q.period_days} days of signing up` : ''}.
        </p>
      )}
    </div>
  );
}

/** Money cell: the players' totals while they are this affiliate's. */
function Amount({ value, tone = 'text-slate-700 dark:text-slate-300' }) {
  return <td className={`p-4 font-semibold tabular-nums ${tone}`}>{inr(value)}</td>;
}

/**
 * The affiliate's players. Each row is a username, when they signed up, and
 * what they deposited, withdrew, staked and won while the affiliate's, beside
 * the affiliate's own commission and the player's qualification. The server
 * sends nothing else about the player: no name, contact, wallet or bonus.
 */
export default function ReferralTable({ players, search, onSearchChange, onSelect, toolbar, cycleMode = false }) {
  const [openId, setOpenId] = useState(null);
  const columns = 13;

  return (
    <div className="space-y-3">
      {/* Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-xs w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search by username…"
            aria-label="Search players by username"
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 transition-colors"
          />
        </div>
        {toolbar}
      </div>

      {/* Table */}
      <div className="glass rounded-2xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-800/80 shadow-sm dark:shadow-none overflow-hidden transition-colors duration-300">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-950/40 border-b border-slate-200/40 dark:border-slate-800/60 text-slate-500 dark:text-slate-400 font-bold uppercase tracking-wider text-[10px]">
                <th className="p-4">Username</th>
                <th className="p-4">Source</th>
                <th className="p-4">Signup date</th>
                <th className="p-4">First deposit</th>
                <th className="p-4">Qualification</th>
                <th className="p-4">Total deposit</th>
                <th className="p-4">Total withdrawal</th>
                <th className="p-4">Total stakes</th>
                <th className="p-4">Total winnings</th>
                <th className="p-4">Commission</th>
                <th className="p-4">Of which pending</th>
                <th className="p-4">Status</th>
                <th className="p-4 w-8"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {players.map((p) => {
                const signedUp = fmtDateShort(p.signed_up_at);
                const since = fmtDateShort(p.attributed_at);
                const totals = p.totals || {};
                // Commission is the affiliate's own; a sub-affiliate's player has none to show.
                const commission = cycleMode && p.earned != null
                  ? (p.earned || 0) + (p.pending || 0)
                  : p.lifetime_commission;
                return (
                  <Fragment key={p.id}>
                    <tr
                      onClick={() => onSelect(p)}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 cursor-pointer transition-colors group"
                    >
                      <td className="p-4">
                        <span className="font-bold text-slate-900 dark:text-slate-100">{p.username}</span>
                        {p.source_link_name && (
                          <span className="block text-[10px] text-slate-400 dark:text-slate-500 mt-0.5">via {p.source_link_name}</span>
                        )}
                      </td>
                      <td className="p-4">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                          {p.source?.type === 'sub' ? p.source.affiliate_name : 'Direct link'}
                        </span>
                        <span className="block text-[10px] text-slate-400">
                          {p.source?.type === 'sub' ? p.source.affiliate_code : (p.source_link_name || '—')}
                        </span>
                      </td>
                      <td className="p-4 text-slate-600 dark:text-slate-300 font-medium">
                        {signedUp}
                        {/* Staff assigned an existing player: totals count from then. */}
                        {since !== signedUp && (
                          <span className="block text-[10px] font-normal text-slate-400">Yours since {since}</span>
                        )}
                      </td>
                      <td className="p-4 text-slate-600 dark:text-slate-300 font-medium">{p.ftd_at ? fmtDateShort(p.ftd_at) : '—'}</td>
                      <td className="p-4">
                        <QualificationCell
                          q={p.qualification}
                          open={openId === p.id}
                          onToggle={() => setOpenId(openId === p.id ? null : p.id)}
                        />
                      </td>
                      <Amount value={totals.deposits} tone="text-slate-800 dark:text-slate-200" />
                      <Amount value={totals.withdrawals} tone="text-rose-600 dark:text-rose-400" />
                      <Amount value={totals.stakes} />
                      <Amount value={totals.wins} />
                      <td className="p-4 font-bold text-brand-600 dark:text-brand-400 font-display">
                        {commission == null ? <span className="font-normal text-slate-400">—</span> : inr(commission)}
                      </td>
                      <td className="p-4 font-semibold text-amber-600 dark:text-amber-400">{p.pending == null ? '—' : inr(p.pending)}</td>
                      <td className="p-4">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border capitalize ${STATUS_STYLES[p.status]}`}>
                          {p.status}
                        </span>
                        {p.lifecycle && (
                          <span className="block mt-1 text-[10px] font-semibold uppercase text-slate-400">{label(p.lifecycle)}</span>
                        )}
                      </td>
                      <td className="p-4">
                        <ChevronRight className="w-4 h-4 text-slate-300 dark:text-slate-600 group-hover:text-brand-500 transition-colors" />
                      </td>
                    </tr>
                    {openId === p.id && p.qualification && (
                      <tr className="bg-slate-50/70 dark:bg-slate-950/40">
                        <td colSpan={columns} className="p-4">
                          <QualificationTracker q={p.qualification} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {players.length === 0 && (
                <tr><td colSpan={columns} className="p-8 text-center text-sm text-slate-400 dark:text-slate-500">No players match your filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
