'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, User, SlidersHorizontal, Network, Users, ChevronRight, Pause, Play, Trash2,
  ArrowLeftRight, Scale, Activity, KeyRound, Loader2, Wallet, Lock, Save, Contact,
} from 'lucide-react';
import {
  AdminShell,
  StatusBadge,
  Button,
  DataTable,
  Modal,
  ErrorState,
  confirmDialog,
  toast,
  fmtDate,
  inr,
  Field,
  Input,
  Select,
  Toggle,
  useAdminData,
} from '@/components/admin/AdminShell';
import { LevelBadge } from '@/components/admin/AgentLevel';
import { adminApi } from '@/services/adminApi';
import { MiniGrid, Panel, Row, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'terms', label: 'Terms & Position', short: 'Terms', icon: SlidersHorizontal },
  { id: 'downline', label: 'Downline', icon: Network, count: (d) => d.downline?.length },
  { id: 'players', label: 'Players', icon: Users, count: (d) => d.players?.length },
  { id: 'transfers', label: 'Transfers', icon: ArrowLeftRight, count: (d) => d.transfers?.length },
  { id: 'settlements', label: 'Settlements', short: 'Settle', icon: Scale, count: (d) => d.settlements?.length },
  { id: 'activity', label: 'Activity Log', short: 'Activity', icon: Activity, count: (d) => d.activity_log?.length },
];

const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';
const STATUS_DOT = { active: 'bg-emerald-400', suspended: 'bg-amber-400', locked: 'bg-rose-400', closed: 'bg-slate-500' };
const plTone = (v) => (Number(v) > 0 ? 'text-emerald-400' : Number(v) < 0 ? 'text-rose-400' : 'text-white');

/** Signed from the agent's own side: down is credit leaving them. */
function SignedAmount({ row }) {
  const out = row.direction === 'down';
  return (
    <span className={out ? 'font-semibold tabular-nums text-rose-400' : 'font-semibold tabular-nums text-emerald-400'}>
      {out ? '−' : '+'}{inr(row.amount)}
    </span>
  );
}

function Avatar({ name, size = 'h-9 w-9 text-xs', round = 'rounded-full' }) {
  return (
    <span className={`grid shrink-0 place-items-center ${round} bg-gradient-to-br from-indigo-500 to-violet-700 font-bold uppercase text-white ${size}`}>
      {initialsOf(name)}
    </span>
  );
}

/** Boxed on/off line for the Restrictions panels. */
function LockLine({ label, locked, onText = 'Locked', offText = 'Open' }) {
  return (
    <div className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm ${
      locked ? 'border-rose-500/30 bg-rose-500/[0.06]' : 'border-slate-800 bg-slate-950/50'
    }`}
    >
      <span className="min-w-0 text-slate-300">{label}</span>
      <span className={`shrink-0 text-xs font-bold ${locked ? 'text-rose-400' : 'text-emerald-400'}`}>{locked ? onText : offText}</span>
    </div>
  );
}

export default function AgentDetailPage() {
  const params = useParams();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('profile');
  const [busy, setBusy] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [password, setPassword] = useState('');

  const { data, loading, error, reload } = useAdminData(
    `/api/v1/admin/agents/${params.id}`,
    [params.id],
  );
  // Needed by the Terms tab to reparent, which is the one edit that has to know
  // about accounts other than this one.
  const { data: agents } = useAdminData('/api/v1/admin/agents?limit=500', []);

  const handleSuspend = async () => {
    const isSuspending = data.status === 'active';
    const ok = await confirmDialog({
      title: `${isSuspending ? 'Suspend' : 'Reactivate'} agent?`,
      text: isSuspending
        ? `${data.name} is signed out and neither they nor their downline can place new bets.`
        : `${data.name} regains access to the panel.`,
      confirmText: isSuspending ? 'Suspend' : 'Reactivate',
      danger: isSuspending,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/agents/${params.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: isSuspending ? 'suspended' : 'active' }),
      });
      toast.success(`Agent ${isSuspending ? 'suspended' : 'reactivated'}`);
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDelete = async () => {
    const ok = await confirmDialog({
      title: 'Delete agent?',
      text: `This permanently removes ${data.name} along with their transfer, `
        + 'settlement and audit history. It is refused while they hold a balance, '
        + 'carry open exposure, or have any downline left.',
      confirmText: 'Delete permanently',
      danger: true,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/agents/${params.id}`, { method: 'DELETE' });
      toast.success('Agent deleted');
      router.push('/agents');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitPassword = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/agents/${params.id}/password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      toast.success('Password reset — they must change it at next sign-in');
      setPasswordOpen(false);
      setPassword('');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const saveTerms = async (terms) => {
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/agents/${params.id}`, {
        method: 'PATCH',
        body: JSON.stringify(terms),
      });
      toast.success('Agent updated');
      reload();
    } catch (err) {
      // The API refuses a reparent that would loop the tree, and a level that
      // does not sit below the chosen parent.
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <AdminShell title="Agent">
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
        </div>
      </AdminShell>
    );
  }

  if (error || !data) {
    return (
      <AdminShell title="Agent">
        <ErrorState message={error || 'Agent not found'} onRetry={reload} />
      </AdminShell>
    );
  }

  const stats = data.stats || {};

  return (
    // AdminShell carries the console's auth guard, so this route is not
    // reachable by anyone who merely knows the URL.
    <AdminShell title={data.name} subtitle={`${data.code} · ${data.level_label}`}>
      <div className="flex min-w-0 flex-col gap-3 sm:gap-4">
        {/* Breadcrumb back pill */}
        <nav className="flex min-w-0">
          <Link
            href="/agents"
            className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 py-1.5 pl-2 pr-3 text-xs font-medium text-slate-400 transition hover:border-indigo-500/50 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
            Agents
            <ChevronRight className="h-3 w-3 shrink-0 text-slate-600" />
            <span className="truncate text-slate-200">{data.name}</span>
          </Link>
        </nav>

        {/* Identity header */}
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
          <div className="flex flex-col gap-4 bg-gradient-to-r from-indigo-600/20 via-violet-600/5 to-transparent p-4 sm:p-5 lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-4">
              <span className="relative shrink-0">
                <Avatar name={data.name} size="h-14 w-14 text-base shadow-lg shadow-indigo-900/40" round="rounded-2xl" />
                <span className={`absolute -bottom-1 -right-1 h-4 w-4 rounded-full ring-4 ring-slate-900 ${STATUS_DOT[data.status] || 'bg-slate-500'}`} />
              </span>
              <div className="min-w-0">
                <h1 className="flex flex-wrap items-center gap-2 font-display text-xl font-bold text-white sm:text-2xl">
                  <span className="min-w-0 break-words">{data.name}</span>
                  <StatusBadge status={data.status} />
                  <LevelBadge level={data.level} label={data.level_label} />
                </h1>
                <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-slate-400">
                  <span>{data.username || data.code}</span>
                  {data.email && <span className="break-all">· {data.email}</span>}
                  <span>
                    ·{' '}
                    {data.parent_name ? (
                      data.parent_agent_id ? (
                        <Link href={`/agents/${data.parent_agent_id}`} className="text-indigo-300 hover:underline">under {data.parent_name}</Link>
                      ) : `under ${data.parent_name}`
                    ) : 'root account'}
                  </span>
                </p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 lg:flex">
              <Button variant="secondary" icon={KeyRound} className="py-2" onClick={() => setPasswordOpen(true)}>
                <span className="sm:hidden">Password</span><span className="hidden sm:inline">Reset password</span>
              </Button>
              <Button variant="secondary" icon={data.status === 'active' ? Pause : Play} className="py-2" onClick={handleSuspend}>
                {data.status === 'active' ? 'Suspend' : 'Reactivate'}
              </Button>
              <Button variant="danger" icon={Trash2} className="py-2" onClick={handleDelete}>Delete</Button>
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-px border-t border-slate-800 bg-slate-800 sm:grid-cols-3 xl:grid-cols-6">
            {[
              ['Code', <span key="c" className="font-mono">{data.code}</span>],
              ['Balance', inr(data.balance)],
              ['Free of open bets', <span key="f" className="text-emerald-400">{inr(data.available_credit)}</span>],
              ['Net exposure', <span key="n" className="text-amber-400">{inr(stats.net_exposure)}</span>],
              ['Partnership', `${data.partnership}%`],
              ['Commission', `${data.commission_rate}%`],
            ].map(([label, value]) => (
              <div key={label} className="min-w-0 bg-slate-900 px-4 py-2.5">
                <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
                <dd className="mt-0.5 truncate text-sm font-semibold tabular-nums text-slate-100">{value}</dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Tabs: phones get a 12-col grid — 4 tabs on row one (span 3), 3 on row two
            (span 4) — so both rows fill the width; one segmented row on desktop. */}
        <div className="grid grid-cols-12 gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1.5 lg:flex">
          {TABS.map((tab, i) => {
            const count = tab.count?.(data);
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`${i < 4 ? 'col-span-3' : 'col-span-4'} flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-[11px] font-semibold transition lg:flex-1 lg:flex-row lg:gap-2 lg:px-2 lg:py-2.5 lg:text-sm ${
                  active ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                <tab.icon className="h-4 w-4 shrink-0" />
                <span className="truncate"><span className="lg:hidden">{tab.short || tab.label}</span><span className="hidden lg:inline">{tab.label}</span></span>
                {count > 0 && (
                  <span className={`hidden rounded-full px-1.5 text-[10px] font-bold tabular-nums lg:inline ${active ? 'bg-indigo-500 text-indigo-100' : 'bg-slate-800 text-slate-400'}`}>
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {activeTab === 'profile' && <ProfileTab data={data} stats={stats} />}

        {activeTab === 'terms' && (
          <TermsTab
            data={data}
            agents={agents?.records ?? []}
            levels={agents?.levels ?? []}
            onSave={saveTerms}
            busy={busy}
          />
        )}

        {activeTab === 'downline' && (
          data.downline?.length ? (
            <DataTable
              columns={[
                { key: 'name', label: 'Agent', render: (r) => (
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={r.name} />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{r.name}</p>
                      <p className="truncate text-xs text-slate-500">{r.username || r.code}</p>
                    </div>
                  </div>
                )},
                { key: 'level', label: 'Level', render: (r) => <LevelBadge level={r.level} label={r.level_label} /> },
                { key: 'partnership', label: 'Partnership', render: (r) => <span className="text-slate-300">{r.partnership}%</span> },
                { key: 'balance', label: 'Balance', render: (r) => <span className="font-semibold tabular-nums text-white">{inr(r.balance)}</span> },
                { key: 'exposure', label: 'Exposure', render: (r) => <span className="tabular-nums text-slate-400">{inr(r.exposure)}</span> },
                { key: 'players', label: 'Players', render: (r) => <span className="text-slate-300">{r.players}</span> },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              ]}
              rows={data.downline}
              onRowClick={(r) => router.push(`/agents/${r.id}`)}
              mobileCard={(r) => (
                <div className="min-w-0">
                  <div className="flex items-center gap-3">
                    <Avatar name={r.name} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-white">{r.name}</p>
                      <p className="truncate text-xs text-slate-500">{r.username || r.code}</p>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                  <MiniGrid
                    items={[
                      ['Level', r.level_label || r.level],
                      ['Partnership', `${r.partnership}%`],
                      ['Balance', inr(r.balance)],
                      ['Exposure', inr(r.exposure)],
                    ]}
                  />
                </div>
              )}
              searchable
              searchKeys={['name', 'username', 'code']}
              searchPlaceholder="Search downline…"
              noun="account"
              emptyIcon={Network}
              emptyMessage="No downline accounts"
            />
          ) : <TabEmpty icon={Network} title="No downline accounts" />
        )}

        {activeTab === 'players' && (
          data.players?.length ? (
            <DataTable
              columns={[
                { key: 'username', label: 'Player', render: (r) => (
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={r.name || r.username} />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{r.username}</p>
                      <p className="truncate text-xs text-slate-500">{r.name || '—'}</p>
                    </div>
                  </div>
                )},
                { key: 'balance', label: 'Wallet', render: (r) => <span className="font-semibold tabular-nums text-emerald-400">{inr(r.balance)}</span> },
                { key: 'exposure', label: 'Exposure', render: (r) => <span className="tabular-nums text-slate-400">{inr(r.exposure)}</span> },
                { key: 'joined_at', label: 'Joined', render: (r) => <span className="whitespace-nowrap text-slate-400">{fmtDate(r.joined_at)}</span> },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              ]}
              rows={data.players}
              mobileCard={(r) => (
                <div className="min-w-0">
                  <div className="flex items-center gap-3">
                    <Avatar name={r.name || r.username} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-white">{r.username}</p>
                      <p className="truncate text-xs text-slate-500">{r.name || '—'}</p>
                    </div>
                    <StatusBadge status={r.status} />
                  </div>
                  <MiniGrid
                    cols="grid-cols-3"
                    items={[
                      ['Wallet', inr(r.balance)],
                      ['Exposure', inr(r.exposure)],
                      ['Joined', fmtDate(r.joined_at)],
                    ]}
                  />
                </div>
              )}
              searchable
              searchKeys={['username', 'name']}
              searchPlaceholder="Search players…"
              noun="player"
              emptyIcon={Users}
              emptyMessage="No players on this account"
            />
          ) : <TabEmpty icon={Users} title="No players on this account" />
        )}

        {activeTab === 'transfers' && <TransfersTab rows={data.transfers ?? []} />}
        {activeTab === 'settlements' && <SettlementsTab rows={data.settlements ?? []} />}

        {activeTab === 'activity' && (
          data.activity_log?.length ? (
            <DataTable
              columns={[
                { key: 'created_at', label: 'Time', render: (r) => <span className="whitespace-nowrap text-slate-400">{fmtDate(r.created_at)}</span> },
                { key: 'actor_label', label: 'Actor', render: (r) => (
                  <span className="text-slate-300">{r.actor_label || '—'}</span>
                )},
                { key: 'action', label: 'Action', render: (r) => <span className="text-white">{r.action}</span> },
                { key: 'target_type', label: 'Target', render: (r) => (
                  <span className="text-sm text-amber-400">
                    {r.target_type ? `${r.target_type}:${r.target_id}` : '—'}
                  </span>
                )},
                { key: 'ip', label: 'IP Address', render: (r) => <span className="font-mono text-xs text-slate-400">{r.ip || '—'}</span> },
              ]}
              rows={data.activity_log}
              mobileCard={(r) => (
                <div className="min-w-0">
                  <div className="flex items-start gap-3">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                      <Activity className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium text-white">{r.action}</p>
                      <p className="truncate text-xs text-slate-500">{r.actor_label || '—'} · {fmtDate(r.created_at)}</p>
                    </div>
                  </div>
                  <MiniGrid
                    items={[
                      ['Target', r.target_type ? `${r.target_type}:${r.target_id}` : '—'],
                      ['IP', r.ip || '—'],
                    ]}
                  />
                </div>
              )}
              searchable
              searchKeys={['action', 'actor_label', 'target_type']}
              searchPlaceholder="Search activity…"
              noun="entry"
              emptyIcon={Activity}
              emptyMessage="No activity recorded yet"
            />
          ) : <TabEmpty icon={Activity} title="No activity recorded yet" />
        )}
      </div>

      <Modal
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        title="Reset password"
        footer={(
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">
            <Button variant="secondary" onClick={() => setPasswordOpen(false)}>Cancel</Button>
            <Button form="password-form" icon={KeyRound} type="submit" busy={busy}>Reset password</Button>
          </div>
        )}
      >
        <form id="password-form" onSubmit={submitPassword} className="space-y-4">
          <div className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <Avatar name={data.name} size="h-10 w-10 text-xs" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-white">{data.name}</p>
              <p className="truncate text-xs text-slate-500">{data.username || data.code}</p>
            </div>
            <LevelBadge level={data.level} label={data.level_label} />
          </div>
          <Field label="Temporary password" hint="They must choose their own at next sign-in">
            <Input
              type="text"
              required
              minLength={6}
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        </form>
      </Modal>
    </AdminShell>
  );
}

function ProfileTab({ data, stats }) {
  const tile = (label, value, tone = 'text-white', ring = '') => (
    <div key={label} className={`min-w-0 rounded-lg border bg-slate-950/50 px-3 py-2.5 ${ring || 'border-slate-800'}`}>
      <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className={`mt-0.5 truncate text-lg font-bold tabular-nums ${tone}`}>{value}</p>
    </div>
  );
  return (
    <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
      <Panel title="Account" icon={User}>
        <dl>
          <Row label="Username">{data.username || '—'}</Row>
          <Row label="Code"><span className="font-mono">{data.code}</span></Row>
          <Row label="Email"><span className="break-all">{data.email || '—'}</span></Row>
          <Row label="Phone">{data.phone || '—'}</Row>
          <Row label="Tree depth">Level {data.depth}</Row>
          <Row label="Joined">{fmtDate(data.joined_at)}</Row>
          <Row label="Last sign-in">{fmtDate(data.last_login_at)}</Row>
        </dl>
      </Panel>

      <Panel title="Credit & exposure" icon={Wallet}>
        <div className="grid grid-cols-2 gap-2">
          {tile('Balance', inr(data.balance))}
          {tile('Free of open bets', inr(data.available_credit), 'text-emerald-400')}
          {tile('Own exposure', inr(data.exposure))}
          {/* Own exposure plus everything the subtree is carrying — what
              this account is actually on the hook for. */}
          {tile('Net exposure', inr(stats.net_exposure), 'text-amber-400', 'border-amber-500/30')}
          {tile('Settled P&L', inr(data.settled_pl), plTone(data.settled_pl))}
          {tile('Unsettled P&L', inr(data.unsettled_pl), plTone(data.unsettled_pl))}
        </div>
      </Panel>

      <Panel title="Restrictions" icon={Lock}>
        <div className="space-y-2">
          <LockLine label="Betting" locked={data.bet_locked} />
          <LockLine label="Downline logins" locked={data.user_locked} />
          <LockLine label="Password change pending" locked={data.must_change_password} onText="Yes" offText="No" />
        </div>
      </Panel>

      <Panel title="Network" icon={Network}>
        <div className="grid grid-cols-3 gap-2">
          {tile('Direct', stats.direct_children ?? 0)}
          {tile('Whole subtree', stats.downline_agents ?? 0)}
          {tile('Players', stats.downline_players ?? 0)}
        </div>
      </Panel>
    </div>
  );
}

function TransfersTab({ rows }) {
  if (!rows.length) return <TabEmpty icon={ArrowLeftRight} title="No credit movements yet" />;
  const inTotal = rows.filter((r) => r.direction !== 'down').reduce((t, r) => t + Number(r.amount || 0), 0);
  const outTotal = rows.filter((r) => r.direction === 'down').reduce((t, r) => t + Number(r.amount || 0), 0);
  const Counterparty = ({ r }) => (
    r.is_platform ? (
      <span className="rounded bg-indigo-500/15 px-2 py-0.5 text-xs font-semibold text-indigo-400">Platform</span>
    ) : (
      <div className="min-w-0">
        <span className="text-slate-200">{r.counterparty}</span>
        <p className="text-xs capitalize text-slate-500">{r.counterparty_type}</p>
      </div>
    )
  );
  return (
    <div className="space-y-3">
      <SummaryStrip
        cols="sm:grid-cols-3"
        cells={[
          { label: 'Movements', value: rows.length },
          { label: 'Credit in', value: `+${inr(inTotal)}`, tone: 'text-emerald-400' },
          { label: 'Credit out', value: `−${inr(outTotal)}`, tone: 'text-rose-400' },
        ]}
      />
      <DataTable
        columns={[
          { key: 'created_at', label: 'When', render: (r) => <span className="whitespace-nowrap text-slate-400">{fmtDate(r.created_at)}</span> },
          { key: 'counterparty', label: 'Counterparty', render: (r) => <Counterparty r={r} /> },
          { key: 'amount', label: 'Amount', render: (r) => <SignedAmount row={r} /> },
          { key: 'balance_after', label: 'Balance after', render: (r) => <span className="tabular-nums text-slate-300">{inr(r.balance_after)}</span> },
          { key: 'remark', label: 'Remark', render: (r) => <span className="text-sm text-slate-400">{r.remark}</span> },
        ]}
        rows={rows}
        mobileCard={(r) => (
          <div className="min-w-0">
            <div className="flex items-start justify-between gap-3">
              <Counterparty r={r} />
              <SignedAmount row={r} />
            </div>
            <MiniGrid
              items={[
                ['When', fmtDate(r.created_at)],
                ['Balance after', inr(r.balance_after)],
              ]}
            />
            {r.remark && <p className="mt-2 break-words text-[11px] text-slate-500">{r.remark}</p>}
          </div>
        )}
        noun="transfer"
        emptyIcon={ArrowLeftRight}
        emptyMessage="No credit movements yet"
      />
    </div>
  );
}

function SettlementsTab({ rows }) {
  if (!rows.length) return <TabEmpty icon={Scale} title="Nothing settled yet" />;
  const total = rows.reduce((t, r) => t + Number(r.amount || 0), 0);
  const positive = rows.filter((r) => Number(r.amount) >= 0).reduce((t, r) => t + Number(r.amount || 0), 0);
  const negative = total - positive;
  const period = (r) => (r.period_start ? `${r.period_start} → ${r.period_end}` : '—');
  const Amount = ({ r }) => (
    <span className={`font-semibold tabular-nums ${r.amount >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{inr(r.amount)}</span>
  );
  return (
    <div className="space-y-3">
      <SummaryStrip
        cols="sm:grid-cols-3"
        cells={[
          { label: 'Total settled', value: inr(total), tone: plTone(total) },
          { label: 'Positive', value: inr(positive), tone: 'text-emerald-400' },
          { label: 'Negative', value: inr(negative), tone: negative ? 'text-rose-400' : undefined },
        ]}
      />
      <DataTable
        columns={[
          { key: 'created_at', label: 'When', render: (r) => <span className="whitespace-nowrap text-slate-400">{fmtDate(r.created_at)}</span> },
          { key: 'counterparty', label: 'Counterparty', render: (r) => (
            <div>
              <span className="text-slate-200">{r.counterparty}</span>
              <p className="text-xs capitalize text-slate-500">{r.counterparty_type}</p>
            </div>
          )},
          { key: 'period_start', label: 'Period', render: (r) => <span className="text-slate-400">{period(r)}</span> },
          { key: 'amount', label: 'Settled', render: (r) => <Amount r={r} /> },
          { key: 'pl_after', label: 'P&L after', render: (r) => <span className="tabular-nums text-slate-300">{inr(r.pl_after)}</span> },
          { key: 'note', label: 'Note', render: (r) => <span className="text-sm text-slate-400">{r.note}</span> },
        ]}
        rows={rows}
        mobileCard={(r) => (
          <div className="min-w-0">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-slate-200">{r.counterparty}</p>
                <p className="text-xs capitalize text-slate-500">{r.counterparty_type}</p>
              </div>
              <Amount r={r} />
            </div>
            <MiniGrid
              items={[
                ['Period', period(r)],
                ['P&L after', inr(r.pl_after)],
              ]}
            />
            <p className="mt-2 break-words text-[11px] text-slate-500">{fmtDate(r.created_at)}{r.note ? ` · ${r.note}` : ''}</p>
          </div>
        )}
        noun="settlement"
        emptyIcon={Scale}
        emptyMessage="Nothing settled yet"
      />
    </div>
  );
}

/** Boxed switch for the Restrictions panel of the Terms tab. */
function ToggleBox({ checked, onChange, label, hint }) {
  return (
    <div className={`min-w-0 rounded-lg border px-3 py-2.5 transition ${
      checked ? 'border-rose-500/30 bg-rose-500/[0.06]' : 'border-slate-800 bg-slate-950/50'
    }`}
    >
      <Toggle checked={checked} onChange={onChange} label={label} />
      {hint && <p className="mt-1 pl-[2.875rem] text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

/**
 * Commercial terms, locks, and where the account sits in the tree.
 *
 * Reparenting is the one edit here with consequences beyond this row: it
 * restamps the whole subtree's `tree_path`, which is what every scoped report
 * reads. The server refuses a move that would create a loop.
 */
function TermsTab({ data, agents, levels, onSave, busy }) {
  const initial = {
    name: data.name,
    contactEmail: data.email ?? '',
    contactPhone: data.phone ?? '',
    level: data.level,
    partnership: data.partnership,
    commissionRate: data.commission_rate,
    parentAgentId: data.parent_agent_id ?? '',
    betLocked: data.bet_locked,
    userLocked: data.user_locked,
  };
  const [terms, setTerms] = useState(initial);

  const set = (key) => (e) => setTerms({ ...terms, [key]: e.target.value });
  // Display only: Save works the same either way.
  const dirty = JSON.stringify(terms) !== JSON.stringify(initial);

  // Anything in this agent's own subtree would create a loop, so it is not
  // offered — the server refuses it too, but a dropdown that lists impossible
  // choices is a worse way to find that out.
  const subtreePrefix = data.tree_path || `/${data.id}/`;
  const candidates = agents.filter(
    (a) => a.id !== data.id && !(a.tree_path ?? '').startsWith(subtreePrefix),
  );

  const selectedParent = candidates.find(
    (p) => String(p.id) === String(terms.parentAgentId),
  );
  const parentIndex = selectedParent
    ? levels.findIndex((l) => l.value === selectedParent.level)
    : -1;
  const allowedLevels = selectedParent
    ? (parentIndex < 0 ? [] : levels.slice(parentIndex + 1))
    : levels;

  return (
    <form
      className="space-y-3 sm:space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(terms);
      }}
    >
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Panel title="Commercial terms" icon={SlidersHorizontal}>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Partnership (%)">
              <Input type="number" min="0" max="100" step="0.5" value={terms.partnership} onChange={set('partnership')} />
            </Field>
            <Field label="Commission (%)">
              <Input type="number" min="0" max="100" step="0.5" value={terms.commissionRate} onChange={set('commissionRate')} />
            </Field>
          </div>
          <p className="mt-auto pt-3 text-[11px] text-slate-500">Applies to future settlement only.</p>
        </Panel>

        <Panel title="Position in the tree" icon={Network}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Upline">
              <Select
                value={terms.parentAgentId}
                onChange={(e) => setTerms({ ...terms, parentAgentId: e.target.value, level: '' })}
              >
                <option value="">None — root of the tree</option>
                {candidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.level_label})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Level">
              <Select required value={terms.level} onChange={set('level')}>
                <option value="">Choose a level…</option>
                {allowedLevels.map((l) => (
                  <option key={l.value} value={l.value}>{l.label}</option>
                ))}
              </Select>
            </Field>
          </div>
          <p className="mt-auto pt-3 text-[11px] text-slate-500">Moving an account moves its whole downline.</p>
        </Panel>

        <Panel title="Contact" icon={Contact}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Display name" className="sm:col-span-2">
              <Input value={terms.name} onChange={set('name')} />
            </Field>
            <Field label="Email">
              <Input type="email" value={terms.contactEmail} onChange={set('contactEmail')} />
            </Field>
            <Field label="Phone">
              <Input value={terms.contactPhone} onChange={set('contactPhone')} />
            </Field>
          </div>
        </Panel>

        <Panel title="Restrictions" icon={Lock}>
          <div className="space-y-2">
            <ToggleBox
              checked={Boolean(terms.betLocked)}
              onChange={(v) => setTerms({ ...terms, betLocked: v })}
              label="Lock betting"
              hint="Whole subtree · open bets still settle"
            />
            <ToggleBox
              checked={Boolean(terms.userLocked)}
              onChange={(v) => setTerms({ ...terms, userLocked: v })}
              label="Lock downline logins"
              hint="This account stays signed in"
            />
          </div>
        </Panel>
      </div>

      {/* Save bar */}
      <div className="sticky bottom-2 z-10 flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900/95 p-3 shadow-xl shadow-black/40 backdrop-blur sm:flex-row sm:items-center sm:justify-between sm:px-4">
        <p className="flex items-center gap-2 text-sm">
          <span className={`h-2 w-2 shrink-0 rounded-full ${dirty ? 'bg-amber-400' : 'bg-emerald-400'}`} />
          <span className={dirty ? 'text-amber-200' : 'text-slate-400'}>{dirty ? 'Unsaved changes' : 'No changes'}</span>
        </p>
        <Button type="submit" icon={Save} busy={busy} className="w-full py-2.5 sm:w-auto">Save changes</Button>
      </div>
    </form>
  );
}
