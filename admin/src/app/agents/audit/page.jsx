'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AdminShell,
  DataTable,
  ErrorState,
  fmtDate,
  useAdminData,
} from '@/components/admin/AdminShell';
import { MiniGrid, StatusChips, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';
import { Globe, Monitor, ScrollText, UserCog } from 'lucide-react';

const num = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';

// Where an action came from: console actions are prefixed `admin.`.
const sourceOf = (r) => (r.action?.startsWith('admin.') ? 'console' : 'panel');
const SOURCE = {
  console: { label: 'Admin console', icon: UserCog, tone: 'text-indigo-300 bg-indigo-500/10 ring-indigo-500/20', dot: 'bg-indigo-400' },
  panel: { label: 'Agent panel', icon: Monitor, tone: 'text-emerald-300 bg-emerald-500/10 ring-emerald-500/20', dot: 'bg-emerald-400' },
};

/**
 * Everything anyone has done to an agent account.
 *
 * One trail, not two: an upline locking a client's betting and a staff member
 * moving that same client to another branch are the same kind of fact about the
 * same account, and splitting them by who acted would mean reading two screens
 * to reconstruct one story. The actor column is what tells them apart —
 * console actions are prefixed `admin.`.
 */
export default function AgentAuditPage() {
  const router = useRouter();
  const [view, setView] = useState('all');
  const { data, loading, error, reload } = useAdminData(
    '/api/v1/admin/agents/audit?limit=300',
    [],
  );

  const rows = data?.records ?? [];

  // ---- Client-side chip filters --------------------------------------------
  const VIEWS = {
    all: () => true,
    console: (r) => sourceOf(r) === 'console',
    panel: (r) => sourceOf(r) === 'panel',
    programme: (r) => !r.agent_id,
  };
  const chips = [
    { key: 'all', label: 'All', count: rows.length },
    { key: 'console', label: 'Console', count: rows.filter(VIEWS.console).length, dot: SOURCE.console.dot },
    { key: 'panel', label: 'Agent panel', count: rows.filter(VIEWS.panel).length, dot: SOURCE.panel.dot },
    { key: 'programme', label: 'Programme-wide', count: rows.filter(VIEWS.programme).length, dot: 'bg-amber-400' },
  ];
  const shown = rows.filter(VIEWS[view]);
  const accounts = new Set(rows.filter((r) => r.agent_id).map((r) => r.agent_id)).size;
  const actors = new Set(rows.map((r) => r.actor_label || 'system')).size;

  // ---- Cells ----------------------------------------------------------------
  const SourceChip = ({ r }) => {
    const s = SOURCE[sourceOf(r)];
    const Icon = s.icon;
    return (
      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[10px] font-semibold ring-1 ring-inset ${s.tone}`}>
        <Icon className="h-3 w-3" />
        {s.label}
      </span>
    );
  };

  const Account = ({ r }) => (
    // A NULL agent_id is a programme-wide action — a settings change, or the
    // deletion of the very account it concerns. There is no row to link to.
    r.agent_id ? (
      <div className="flex min-w-0 items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-700 text-[10px] font-bold uppercase text-white">
          {initialsOf(r.agent_name || String(r.agent_id))}
        </span>
        <span className="min-w-0 truncate text-slate-200">{r.agent_name || `#${r.agent_id}`}</span>
      </div>
    ) : (
      <span className="inline-flex items-center gap-1 text-xs text-amber-300/80">
        <Globe className="h-3.5 w-3.5" /> Programme-wide
      </span>
    )
  );

  const target = (r) => (r.target_type ? `${r.target_type}:${r.target_id}` : '—');

  const columns = [
    { key: 'created_at', label: 'Time', render: (r) => (
      <span className="whitespace-nowrap text-sm text-slate-400">{fmtDate(r.created_at)}</span>
    )},
    { key: 'actor_label', label: 'Actor', render: (r) => (
      <div className="min-w-0">
        <p className="font-medium text-emerald-400">{r.actor_label || 'system'}</p>
        <div className="mt-0.5"><SourceChip r={r} /></div>
      </div>
    )},
    { key: 'action', label: 'Action', render: (r) => (
      <span className="font-mono text-xs text-slate-200">{r.action}</span>
    )},
    { key: 'agent_name', label: 'Account', render: (r) => <Account r={r} /> },
    { key: 'target_type', label: 'Target', render: (r) => (
      <span className="text-sm text-amber-400">{target(r)}</span>
    )},
    { key: 'ip', label: 'IP', render: (r) => (
      <span className="font-mono text-xs text-slate-500">{r.ip || '—'}</span>
    )},
  ];

  const mobileCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 break-all font-mono text-xs font-semibold text-slate-100">{r.action}</p>
        <SourceChip r={r} />
      </div>
      <div className="mt-2 flex min-w-0 items-center justify-between gap-3">
        <Account r={r} />
        <span className="shrink-0 text-[11px] text-slate-500">{fmtDate(r.created_at)}</span>
      </div>
      <MiniGrid
        items={[
          ['Actor', r.actor_label || 'system'],
          ['Target', target(r)],
        ]}
      />
      {r.ip && <p className="mt-2 break-all font-mono text-[11px] text-slate-500">IP {r.ip}</p>}
    </div>
  );

  if (error) {
    return (
      <AdminShell title="Agent Audit Log">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  return (
    <AdminShell
      title="Agent Audit Log"
      subtitle="Approvals, terms, credit, locks and password resets — console and agent panel"
    >
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Recorded actions', value: num(data?.total ?? rows.length), tone: 'text-indigo-300' },
            { label: 'Loaded', value: num(rows.length) },
            { label: 'From console', value: num(chips[1].count), tone: 'text-indigo-300' },
            { label: 'From agent panel', value: num(chips[2].count), tone: 'text-emerald-400' },
            { label: 'Accounts touched', value: num(accounts) },
            { label: 'Actors', value: num(actors) },
          ]}
        />

        {!loading && rows.length === 0 ? (
          <TabEmpty icon={ScrollText} title="No activity recorded yet" />
        ) : (
          <DataTable
            stickyHeader
            columns={columns}
            rows={shown}
            loading={loading}
            searchable
            searchKeys={['action', 'actor_label', 'agent_name']}
            searchPlaceholder="Search the audit trail…"
            toolbar={<StatusChips items={chips} value={view} onChange={setView} />}
            mobileCard={mobileCard}
            onRowClick={(r) => r.agent_id && router.push(`/agents/${r.agent_id}`)}
            noun="entry"
            pageSize={25}
            emptyIcon={ScrollText}
            emptyMessage="No entries match"
          />
        )}
      </div>
    </AdminShell>
  );
}
