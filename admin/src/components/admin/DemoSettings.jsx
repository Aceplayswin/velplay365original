'use client';

// Settings ▸ Demo — the demo environment's state and controls.
//
// Demo play lives in a database of its own (api/core/demo_environment.py). This
// panel shows that database's state, the copy of live's catalog it holds, the
// demo totals, and the controls to refresh, clean up or reset it. The /demo
// pages are the matching live console pages answered from the demo database.
// The /api/v1/admin/demo/* control endpoints never need the demo header, so
// this works from a live page.

import Link from 'next/link';
import { useState } from 'react';
import Swal from 'sweetalert2';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowRightLeft,
  ArrowUpFromLine,
  CheckCircle2,
  Coins,
  Database,
  Eraser,
  FileSpreadsheet,
  FlaskConical,
  Gamepad2,
  Gift,
  History,
  LayoutDashboard,
  RefreshCw,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  Wrench,
} from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  Button,
  Card,
  ErrorState,
  Select,
  StatCard,
  confirmDialog,
  fmtDateTime,
  inr,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';

const SECTIONS = [
  { href: '/demo/dashboard', label: 'Dashboard', hint: 'Charts and totals', icon: LayoutDashboard },
  { href: '/demo/users', label: 'Users', hint: 'Demo accounts, balances, status', icon: Users },
  { href: '/demo/bet-history', label: 'Bet History', hint: 'Sessions and rounds', icon: History },
  { href: '/demo/transactions', label: 'Transactions', hint: 'Every demo money movement', icon: ArrowRightLeft },
  { href: '/demo/deposits', label: 'Deposits', hint: 'Confirm or reject', icon: ArrowDownToLine },
  { href: '/demo/withdrawals', label: 'Withdrawals', hint: 'Approve or reject', icon: ArrowUpFromLine },
  { href: '/demo/bonuses', label: 'Bonuses', hint: 'Grant and revoke', icon: Gift },
  { href: '/demo/reports', label: 'Reports', hint: 'Export demo data', icon: FileSpreadsheet },
  { href: '/demo/database', label: 'Database', hint: 'Every demo table', icon: Database },
];

const STATE_LABEL = {
  ready: { text: 'Ready', tone: 'text-emerald-300 bg-emerald-500/10 ring-emerald-500/30', icon: CheckCircle2 },
  missing: { text: 'Not set up', tone: 'text-amber-300 bg-amber-500/10 ring-amber-500/30', icon: Wrench },
  empty: { text: 'Not set up', tone: 'text-amber-300 bg-amber-500/10 ring-amber-500/30', icon: Wrench },
  foreign: { text: 'Refused', tone: 'text-rose-300 bg-rose-500/10 ring-rose-500/30', icon: AlertTriangle },
  error: { text: 'Error', tone: 'text-rose-300 bg-rose-500/10 ring-rose-500/30', icon: AlertTriangle },
  disabled: { text: 'Off', tone: 'text-slate-300 bg-slate-500/10 ring-slate-500/30', icon: AlertTriangle },
};

function ago(iso) {
  if (!iso) return 'never';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function Row({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="min-w-0 text-right text-slate-200">{children}</span>
    </div>
  );
}

function Mono({ children }) {
  return <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-amber-200">{children}</code>;
}

export function DemoPanel() {
  const { data: status, loading, error, reload } = useAdminData('/api/v1/admin/demo/status');
  const [busy, setBusy] = useState(null);
  const [cleanupHours, setCleanupHours] = useState('24');

  const run = async (key, path, body, success) => {
    setBusy(key);
    try {
      const res = await adminApi(path, { method: 'POST', body: JSON.stringify(body ?? {}) });
      toast.success(typeof success === 'function' ? success(res) : success);
      reload();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  const setup = () =>
    run('setup', '/api/v1/admin/demo/setup', {}, 'Demo database is ready');

  const sync = () =>
    run('sync', '/api/v1/admin/demo/sync', {}, (res) => {
      const rows = Object.values(res?.catalog?.tables ?? {}).reduce((a, b) => a + b, 0);
      return `Copied ${rows.toLocaleString('en-IN')} catalog rows from live`;
    });

  const cleanup = async () => {
    const hours = Number(cleanupHours);
    const ok = await confirmDialog({
      title: 'Delete expired guest sessions?',
      text: `Guest demo sessions that ended more than ${hours} hour(s) ago are deleted with all their play. Demo accounts created in the console are kept.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    run('cleanup', '/api/v1/admin/demo/cleanup', { olderThanHours: hours }, (res) =>
      `Deleted ${res?.deleted ?? 0} expired guest session(s)`,
    );
  };

  const reset = async () => {
    const res = await Swal.fire({
      title: 'Reset all demo data?',
      html:
        'Every demo player and everything they did — balances, deposits, withdrawals, bets, bonuses — ' +
        'is deleted from the demo database. The live database is not touched.<br/><br/>Type <b>RESET</b> to confirm.',
      icon: 'warning',
      input: 'text',
      inputPlaceholder: 'RESET',
      showCancelButton: true,
      confirmButtonText: 'Reset demo data',
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#1e293b',
      preConfirm: (value) => {
        if ((value || '').trim().toUpperCase() !== 'RESET') {
          Swal.showValidationMessage('Type RESET to confirm');
          return false;
        }
        return value;
      },
    });
    if (!res.isConfirmed) return;
    run('reset', '/api/v1/admin/demo/reset', { confirm: 'RESET' }, (r) =>
      `Demo data reset (${(r?.rows ?? 0).toLocaleString('en-IN')} rows removed)`,
    );
  };

  const state = status?.state ?? 'disabled';
  const badge = STATE_LABEL[state] ?? STATE_LABEL.error;
  const BadgeIcon = badge.icon;
  const ready = state === 'ready';
  const canManage = Boolean(status?.canManage);
  const stats = status?.stats;
  const meta = status?.meta ?? {};

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-400">
          A separate database for demo play — demo players, their money and their bets, kept apart from live.
        </p>
        <div className="flex items-center gap-2">
          {ready && canManage && (
            <Button variant="secondary" size="sm" icon={RefreshCw} busy={busy === 'sync'} onClick={sync}>
              Sync from live
            </Button>
          )}
          <Link
            href="/demo/dashboard"
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400"
          >
            <FlaskConical className="h-3.5 w-3.5" /> Open demo console
          </Link>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={reload} className="mb-5" />}

      {loading && !status ? (
        <div className="grid gap-4 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-xl border border-slate-800 bg-slate-900" />
          ))}
        </div>
      ) : status && (
        <div className="space-y-5">
          {/* Environment */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-5 lg:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-lg bg-amber-500/10 text-amber-400 ring-1 ring-inset ring-amber-500/20">
                    <Database className="h-5 w-5" />
                  </span>
                  <div>
                    <p className="font-display text-base font-bold text-white">Demo database</p>
                    <p className="text-xs text-slate-500">
                      {status.database ? <Mono>{status.database}</Mono> : 'Not configured'}
                      <span className="mx-1.5 text-slate-700">·</span>
                      live is <Mono>{status.liveDatabase}</Mono>
                    </p>
                  </div>
                </div>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${badge.tone}`}>
                  <BadgeIcon className="h-3.5 w-3.5" /> {badge.text}
                </span>
              </div>

              {!ready && (
                <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-100">
                  {state === 'disabled' && (status.configError || 'Demo play is turned off.')}
                  {(state === 'missing' || state === 'empty') && (
                    <>
                      The demo database has not been created yet.
                      {status.autoSetup
                        ? ' It is created automatically the first time someone starts a demo, or set it up now.'
                        : ' Set it up now, or run '}
                      {!status.autoSetup && <Mono>python manage.py demo_db setup</Mono>}
                    </>
                  )}
                  {state === 'foreign' && (
                    <>
                      <Mono>{status.database}</Mono> already contains tables that are not a demo database, so it
                      will not be used. Point <Mono>MYSQL_DEMO_DATABASE</Mono> at a new, empty database.
                    </>
                  )}
                  {state === 'error' && (status.error || 'The demo database could not be read.')}
                  {canManage && (state === 'missing' || state === 'empty') && (
                    <div className="mt-3">
                      <Button size="sm" icon={Wrench} busy={busy === 'setup'} onClick={setup}>
                        Set up demo database
                      </Button>
                    </div>
                  )}
                </div>
              )}

              <div className="mt-4 grid gap-x-8 divide-y divide-slate-800 sm:grid-cols-2 sm:divide-y-0">
                <div className="divide-y divide-slate-800">
                  <Row label="Catalog copied from live">
                    <span title={meta.catalogSyncedAt ? fmtDateTime(meta.catalogSyncedAt) : undefined}>
                      {ago(meta.catalogSyncedAt)}
                    </span>
                    {status.catalogStale && ready && (
                      <span className="ml-2 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                        due
                      </span>
                    )}
                  </Row>
                  <Row label="Catalog rows">
                    {meta.catalogRows != null ? meta.catalogRows.toLocaleString('en-IN') : '—'}
                  </Row>
                  <Row label="Schema checked">{ago(meta.schemaSyncedAt)}</Row>
                </div>
                <div className="divide-y divide-slate-800">
                  <Row label="Demo game agency">
                    {status.demoAgencyConfigured ? (
                      <span className="text-emerald-300">Configured</span>
                    ) : (
                      <span className="text-amber-300" title="Set the GAME_DEMO_* variables on the API">
                        Not configured
                      </span>
                    )}
                  </Row>
                  <Row label="Demo ids start at">{Number(status.idOffset).toLocaleString('en-IN')}</Row>
                  <Row label="Created">{meta.createdAt ? fmtDateTime(meta.createdAt) : '—'}</Row>
                </div>
              </div>
            </Card>

            <Card className="p-5">
              <p className="flex items-center gap-2 font-display text-sm font-bold text-white">
                <ShieldCheck className="h-4 w-4 text-emerald-400" /> How it is kept apart
              </p>
              <ul className="mt-3 space-y-2 text-xs leading-relaxed text-slate-400">
                <li>
                  <span className="font-semibold text-slate-200">Only in demo:</span> demo players, wallets,
                  deposits, withdrawals, game sessions and rounds, bonuses granted, logs.
                </li>
                <li>
                  <span className="font-semibold text-slate-200">Copied from live:</span> games, providers,
                  categories, bonus campaigns, banners, FAQs, payment methods and platform settings — every{' '}
                  {Math.round((status.catalogMaxAge ?? 300) / 60)} min when demo is in use, or on <i>Sync from live</i>.
                  Change them in the live console.
                </li>
                <li>
                  <span className="font-semibold text-slate-200">Never mixed:</span> demo play runs on its own
                  game agency, and live reports, dashboards and balances cannot see demo data.
                </li>
              </ul>
            </Card>
          </div>

          {status.legacyLiveDemoAccounts > 0 && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                {status.legacyLiveDemoAccounts.toLocaleString('en-IN')} old guest demo account(s) are still in the
                live database from before demo play had its own. Live figures already leave them out. To remove
                them, run <Mono>python manage.py demo_db purge-live</Mono> to preview, then again with{' '}
                <Mono>--yes</Mono>.
              </div>
            </div>
          )}

          {ready && stats && (
            <>
              {/* Totals */}
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <StatCard
                  label="Demo players"
                  value={stats.players.toLocaleString('en-IN')}
                  icon={Users}
                  accent="amber"
                  hint={`${stats.activeGuests} guest(s) active · ${stats.newToday} new in 24h`}
                />
                <StatCard
                  label="Virtual balance held"
                  value={inr(stats.walletBalance)}
                  icon={Wallet}
                  accent="sky"
                  hint="Main + bonus, all demo wallets"
                />
                <StatCard
                  label="Deposits"
                  value={inr(stats.deposits.completed)}
                  icon={ArrowDownToLine}
                  accent="emerald"
                  hint={`${stats.deposits.count} total · ${stats.deposits.pending} pending`}
                />
                <StatCard
                  label="Withdrawals"
                  value={inr(stats.withdrawals.completed)}
                  icon={ArrowUpFromLine}
                  accent="rose"
                  hint={`${stats.withdrawals.count} total · ${stats.withdrawals.pending} pending`}
                />
                <StatCard
                  label="Total bet"
                  value={inr(stats.play.totalBet)}
                  icon={Coins}
                  accent="indigo"
                  hint={`${stats.play.rounds.toLocaleString('en-IN')} rounds · ${stats.play.sessions} sessions`}
                />
                <StatCard label="Total win" value={inr(stats.play.totalWin)} icon={TrendingUp} accent="emerald" />
                <StatCard
                  label="Demo GGR"
                  value={inr(stats.play.ggr)}
                  icon={Gamepad2}
                  accent={stats.play.ggr >= 0 ? 'emerald' : 'rose'}
                  hint="Bet minus win"
                />
                <StatCard
                  label="Pending rounds"
                  value={stats.play.pendingRounds.toLocaleString('en-IN')}
                  icon={History}
                  accent="amber"
                  hint={`${stats.guests} guest · ${stats.consoleAccounts} console account(s)`}
                />
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                {/* Sections */}
                <Card className="p-5 lg:col-span-2">
                  <p className="font-display text-sm font-bold text-white">Demo operations</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    The same screens as the live console, showing demo data only.
                  </p>
                  <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    {SECTIONS.map(({ href, label, hint, icon: Icon }) => (
                      <Link
                        key={href}
                        href={href}
                        className="group flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-950/40 p-3 transition hover:border-amber-500/40 hover:bg-amber-500/5"
                      >
                        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 group-hover:text-amber-400" />
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-slate-200 group-hover:text-white">{label}</span>
                          <span className="block truncate text-[11px] text-slate-500">{hint}</span>
                        </span>
                      </Link>
                    ))}
                  </div>
                </Card>

                {/* Maintenance */}
                <Card className="p-5">
                  <p className="font-display text-sm font-bold text-white">Maintenance</p>
                  {canManage ? (
                    <div className="mt-3 space-y-4 text-xs text-slate-400">
                      <div>
                        <p>Delete guest sessions that ended more than</p>
                        <div className="mt-2 flex items-center gap-2">
                          <Select
                            value={cleanupHours}
                            onChange={(e) => setCleanupHours(e.target.value)}
                            className="!w-auto"
                            aria-label="Age of expired guest sessions"
                          >
                            <option value="0">0 hours</option>
                            <option value="24">24 hours</option>
                            <option value="72">3 days</option>
                            <option value="168">7 days</option>
                            <option value="720">30 days</option>
                          </Select>
                          <Button variant="secondary" size="sm" icon={Eraser} busy={busy === 'cleanup'} onClick={cleanup}>
                            Clean up
                          </Button>
                        </div>
                      </div>
                      <div className="border-t border-slate-800 pt-4">
                        <p>Start over: delete every demo player and all demo activity. The catalog copy stays.</p>
                        <Button
                          variant="danger"
                          size="sm"
                          icon={Trash2}
                          busy={busy === 'reset'}
                          onClick={reset}
                          className="mt-2"
                        >
                          Reset demo data
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 text-xs text-slate-500">
                      Your role can view the demo environment but not sync, clean up or reset it.
                    </p>
                  )}
                </Card>
              </div>

              {/* Newest demo players */}
              <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
                  <p className="font-display text-sm font-bold text-white">Newest demo players</p>
                  <Link href="/demo/users" className="text-xs font-semibold text-amber-400 hover:text-amber-300">
                    All demo users →
                  </Link>
                </div>
                {stats.recentPlayers.length === 0 ? (
                  <div className="flex items-center gap-2 px-5 py-8 text-sm text-slate-500">
                    <FlaskConical className="h-4 w-4" /> No demo players yet. They appear here when someone
                    presses Play Demo on the site, or when you create one under Users.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-950/40 text-[10px] uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-5 py-2 font-semibold">Player</th>
                          <th className="px-5 py-2 font-semibold">Type</th>
                          <th className="px-5 py-2 font-semibold">Balance</th>
                          <th className="px-5 py-2 font-semibold">Created</th>
                          <th className="px-5 py-2 font-semibold">Session</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800">
                        {stats.recentPlayers.map((p) => (
                          <tr key={p.id} className="text-slate-300">
                            <td className="px-5 py-2.5">
                              <span className="font-medium text-white">{p.full_name || p.username}</span>
                              <span className="ml-2 font-mono text-[11px] text-slate-500">#{p.id}</span>
                            </td>
                            <td className="px-5 py-2.5 text-xs">{p.guest ? 'Guest' : 'Console account'}</td>
                            <td className="px-5 py-2.5">{inr(p.balance)}</td>
                            <td className="px-5 py-2.5 text-xs text-slate-400">{fmtDateTime(p.created_at)}</td>
                            <td className="px-5 py-2.5 text-xs">
                              {p.active ? (
                                <span className="text-emerald-300">{p.guest ? `Until ${fmtDateTime(p.expires_at)}` : 'No expiry'}</span>
                              ) : (
                                <span className="text-slate-500">Ended</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </>
          )}
        </div>
      )}
    </div>
  );
}
