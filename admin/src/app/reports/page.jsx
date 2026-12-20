'use client';

// Reports — the curated Excel extracts (players, money, play, bonuses).
//
// Every report can be opened in SheetViewer, which pages through the same rows
// on screen before anyone downloads them. The raw tables live on their own
// page, System > Database (app/database/page.jsx).

import { useState } from 'react';
import { Download, Eye, FileSpreadsheet, UserRound, X } from 'lucide-react';
import { API_URL } from '@/services/tenant';
import { AdminShell, Card, DateRangeInput, useAdminData } from '@/components/admin/AdminShell';
import { SheetViewer } from '@/components/admin/SheetViewer';
import {
  ActionButton, OpenCard, SkeletonGrid, exportStamp, useExportDownload,
} from '@/components/admin/ExportCards';

const DESCRIPTIONS = {
  users: 'Every registered player with balance, deposits, withdrawals, bets and P/L.',
  transactions: 'All money movements — deposits, withdrawals, bonuses, settlements.',
  deposits:
    'Payment deposits and every manual adjustment, each with its category and the admin responsible. Excel adds a Totals sheet keeping payment and manual totals apart.',
  withdrawals: 'Payout requests with method, payout details and approval status.',
  'manual-adjustments':
    'Every manual add or deduct with the admin responsible and the balance before and after, split into Real Money and Bonus Money columns.',
  'bet-history': 'Play sessions per player: provider, stakes, payouts, wallet and result.',
  rounds: 'Individual game rounds, including unsettled ones, with the provider.',
  bonuses: 'Issued bonuses with wagering progress.',
  affiliates: 'Affiliate accounts, referral totals and current commission balances.',
  'affiliate-commissions': 'Every affiliate commission entry with approval and payout status.',
  casino: 'Casino rounds only, with game, category and provider.',
  providers: 'Each provider and game, with bet, win and the win or loss. Provider name, slug and status stay on every row.',
  sports: 'Sportsbook bets with event, market, odds, provider and result.',
};

function preset(days) {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - days);
  return [from.toISOString().slice(0, 10), to.toISOString().slice(0, 10)];
}

const PRESETS = [
  ['7D', 'Last 7 days', 7],
  ['30D', 'Last 30 days', 30],
  ['90D', 'Last 90 days', 90],
];

export default function AdminReportsPage() {
  const { data: kinds, loading } = useAdminData('/api/v1/admin/reports');
  const { busy, grab } = useExportDownload();
  const [range, setRange] = useState({ from: '', to: '' });
  const [player, setPlayer] = useState('');
  // What SheetViewer is showing: { title, subtitle, path, downloads }.
  const [viewing, setViewing] = useState(null);

  const filterQuery = () => {
    const params = new URLSearchParams();
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    const p = player.trim();
    if (p) params.set('memberId', p);
    return params;
  };

  const downloadReport = (kind) => {
    const p = player.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 40);
    return grab(
      `report:${kind}`,
      `${API_URL}/api/v1/admin/reports/${kind}/export?${filterQuery()}`,
      p ? `${kind}-${p}-${exportStamp()}.xlsx` : `${kind}-${exportStamp()}.xlsx`,
    );
  };

  // The viewer takes the filters as they stand when it opens, and its
  // download button is bound to the same ones, so the file holds exactly the
  // rows that were on screen.
  const viewReport = (k) => {
    const p = player.trim();
    const span = range.from || range.to
      ? `${range.from || 'the beginning'} → ${range.to || 'today'}`
      : 'All time';
    setViewing({
      title: k.label,
      subtitle: p ? `${span} · filtered to "${p}"` : span,
      path: `/api/v1/admin/reports/${k.kind}/preview?${filterQuery()}`,
      downloads: [
        { id: `report:${k.kind}`, label: 'Download Excel', run: () => downloadReport(k.kind) },
      ],
    });
  };

  // Which preset chip, if any, matches the current range.
  const activePreset = (() => {
    if (!range.from && !range.to) return 'all';
    const hit = PRESETS.find(([, , days]) => {
      const [from, to] = preset(days);
      return from === range.from && to === range.to;
    });
    return hit ? hit[0] : null;
  })();

  return (
    <AdminShell title="Reports" subtitle="View on screen or download">
      <div className="space-y-3 sm:space-y-4">
        {/* Filters in one row: player + date range + quick presets */}
        <Card className="p-2">
          <div className="flex flex-col gap-2 xl:flex-row xl:items-center">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-950 px-3 transition focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20 sm:h-10">
              <UserRound className="h-4 w-4 shrink-0 text-slate-500" />
              <span className="hidden shrink-0 text-[11px] font-semibold uppercase tracking-wider text-slate-500 sm:inline">
                Player
              </span>
              <span className="hidden h-4 w-px shrink-0 bg-slate-700 sm:block" />
              <input
                className="min-w-0 flex-1 bg-transparent text-base text-white placeholder-slate-500 focus:outline-none sm:text-sm"
                placeholder="ID, username, phone or name"
                value={player}
                onChange={(e) => setPlayer(e.target.value)}
              />
              {player && (
                <button
                  type="button"
                  aria-label="Clear player"
                  onClick={() => setPlayer('')}
                  className="grid h-6 w-6 shrink-0 place-items-center rounded text-slate-500 transition hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </label>

            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
              <DateRangeInput
                label="Period"
                from={range.from}
                to={range.to}
                onFromChange={(e) => setRange({ ...range, from: e.target.value })}
                onToChange={(e) => setRange({ ...range, to: e.target.value })}
                fromMax={range.to || undefined}
                toMin={range.from || undefined}
                className="sm:flex-1 xl:flex-none"
              />

              <div className="grid shrink-0 grid-cols-4 gap-1 rounded-lg border border-slate-800 bg-slate-950 p-1 sm:flex">
                {PRESETS.map(([key, title, days]) => (
                  <button
                    key={key}
                    type="button"
                    title={title}
                    onClick={() => {
                      const [from, to] = preset(days);
                      setRange({ from, to });
                    }}
                    className={`h-8 rounded-md px-3 text-xs font-semibold transition ${
                      activePreset === key
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    {key}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setRange({ from: '', to: '' })}
                  className={`h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition ${
                    activePreset === 'all'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  All
                </button>
              </div>
            </div>
          </div>
        </Card>

        {loading ? (
          <SkeletonGrid />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
            {(kinds ?? []).map((k) => {
              const id = `report:${k.kind}`;
              return (
                <OpenCard key={k.kind} onOpen={() => viewReport(k)} className="p-4">
                  <div className="flex items-start gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                      <FileSpreadsheet className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="break-words font-semibold text-white">{k.label}</h3>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-500">
                        {DESCRIPTIONS[k.kind] ?? 'Excel export'}
                      </p>
                    </div>
                    <Eye className="h-4 w-4 shrink-0 text-slate-600 transition group-hover:text-indigo-300" />
                  </div>
                  <div className="mt-auto pt-4">
                    <ActionButton
                      primary
                      icon={Download}
                      busy={busy === id}
                      busyLabel="Preparing…"
                      onClick={() => downloadReport(k.kind)}
                    >
                      Download Excel
                    </ActionButton>
                  </div>
                </OpenCard>
              );
            })}
          </div>
        )}
      </div>

      {viewing && (
        <SheetViewer
          key={viewing.path}
          {...viewing}
          busy={busy}
          onClose={() => setViewing(null)}
        />
      )}
    </AdminShell>
  );
}
