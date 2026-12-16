'use client';

/**
 * Affiliates → Player Assignment.
 *
 * Find a player by User ID or username, see which affiliate they belong to and
 * how, then assign, change or remove it. Below, the log of every change made
 * across all players. Commission rules for a change are explained in the
 * confirmation modal (components/admin/AffiliateAssignment.jsx).
 */

import { useMemo, useState } from 'react';
import { History, Search, UserCheck, Users, X } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  AdminShell,
  Button,
  Card,
  DataTable,
  ErrorState,
  Input,
  Select,
  StatusBadge,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';
import {
  ASSIGNMENT_API,
  AffiliateTag,
  PlayerAffiliatePanel,
  historyColumns,
  useAssignmentAccess,
} from '@/components/admin/AffiliateAssignment';

const LOG_LIMIT = 500;
const emptyFilters = { affiliateId: '', from: '', to: '' };

function logPath(filters, q) {
  const params = new URLSearchParams({ limit: String(LOG_LIMIT) });
  if (q) params.set('q', q);
  if (filters.affiliateId) params.set('affiliateId', filters.affiliateId);
  if (filters.from) params.set('from', filters.from);
  if (filters.to) params.set('to', filters.to);
  return `${ASSIGNMENT_API}?${params}`;
}

export default function PlayerAssignmentPage() {
  const { canEdit } = useAssignmentAccess();

  // ---- Player search ------------------------------------------------------
  const [term, setTerm] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const [selectedId, setSelectedId] = useState(null);

  const runSearch = async (e) => {
    e?.preventDefault();
    const q = term.trim();
    if (!q) {
      toast.error('Enter a username or User ID');
      return;
    }
    setSearching(true);
    try {
      const res = await adminApi(`${ASSIGNMENT_API}/search?q=${encodeURIComponent(q)}`);
      const rows = res?.records ?? [];
      setResults(rows);
      // A complete ID or username finds one player: open them straight away.
      const exact = rows.find(
        (r) => String(r.id) === q || (r.username || '').toLowerCase() === q.toLowerCase(),
      );
      if (rows.length === 1 || exact) setSelectedId((exact ?? rows[0]).id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSearching(false);
    }
  };

  // ---- Log across all players ---------------------------------------------
  const [draft, setDraft] = useState(emptyFilters);
  const [applied, setApplied] = useState(emptyFilters);
  const [logQuery, setLogQuery] = useState('');
  const path = useMemo(() => logPath(applied, logQuery), [applied, logQuery]);
  const log = useAdminData(path, [path]);
  const logRows = log.data?.records ?? [];
  const logTotal = log.data?.total ?? 0;

  const { data: affiliateData } = useAdminData('/api/v1/admin/affiliates?view=options');
  const affiliates = Array.isArray(affiliateData) ? affiliateData : affiliateData?.records ?? [];

  const setDraftField = (key) => (e) => setDraft((f) => ({ ...f, [key]: e.target.value }));

  const afterChange = (result) => {
    log.reload();
    // Keep the search results in step with the change just made.
    setResults((rows) =>
      rows?.map((r) => (r.id === result.player.id ? { ...r, ...result.player } : r)),
    );
  };

  const resultColumns = [
    {
      key: 'id',
      label: 'User ID',
      render: (r) => <span className="font-mono text-xs text-slate-300">{r.id}</span>,
    },
    {
      key: 'username',
      label: 'Player',
      render: (r) => (
        <div className="leading-tight">
          <div className="whitespace-nowrap font-semibold text-white">{r.username || '—'}</div>
          {r.full_name && r.full_name !== r.username && (
            <div className="whitespace-nowrap text-xs text-slate-500">{r.full_name}</div>
          )}
        </div>
      ),
    },
    {
      key: 'account_status',
      label: 'Status',
      render: (r) => <StatusBadge status={r.account_status} />,
    },
    {
      key: 'affiliate',
      label: 'Current affiliate',
      sortValue: (r) => r.affiliate?.name || '',
      render: (r) =>
        r.assignable ? (
          <AffiliateTag affiliate={r.affiliate} />
        ) : (
          <span className="text-xs text-amber-400">Agent player (#{r.agent_id})</span>
        ),
    },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant={selectedId === r.id ? 'secondary' : 'ghost'}
            icon={UserCheck}
            onClick={() => setSelectedId(r.id)}
          >
            {selectedId === r.id ? 'Open' : 'Manage'}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <AdminShell
      title="Player Assignment"
      subtitle="Assign or change the affiliate a player belongs to"
    >
      <div className="space-y-5">
        <Card className="p-4">
          <form onSubmit={runSearch} className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[16rem] flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <Input
                type="search"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                placeholder="Search a player by username or User ID…"
                className="pl-10"
                aria-label="Username or User ID"
              />
            </div>
            <Button type="submit" icon={Search} busy={searching}>
              Search
            </Button>
          </form>

          {results && (
            <div className="mt-4">
              <DataTable
                columns={resultColumns}
                rows={results}
                compact
                serialNumber={false}
                pageSize={5}
                noun="player"
                onRowClick={(r) => setSelectedId(r.id)}
                emptyIcon={Users}
                emptyMessage="No player found"
                emptyHint="Check the username, or search by the numeric User ID."
              />
            </div>
          )}
        </Card>

        {selectedId && (
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Selected player
              </p>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                aria-label="Close player"
                className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <PlayerAffiliatePanel
              userId={selectedId}
              canEdit={canEdit}
              onChanged={afterChange}
              showPlayer
            />
          </Card>
        )}

        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-indigo-400" />
              <h3 className="font-display text-sm font-bold text-white">Assignment log</h3>
            </div>
            {logTotal > logRows.length && (
              <p className="text-xs text-slate-500">
                Showing the latest {logRows.length} of {logTotal} changes. Narrow the filters to see older ones.
              </p>
            )}
          </div>
          {log.error ? (
            <ErrorState message={log.error} onRetry={log.reload} />
          ) : (
            <DataTable
              columns={historyColumns({ showPlayer: true, onPlayerClick: setSelectedId })}
              rows={logRows}
              loading={log.loading}
              compact
              searchable
              serverSearch
              serverQuery={logQuery}
              onServerSearch={(q) => q !== logQuery && setLogQuery(q)}
              searchingServer={log.loading && !!logQuery}
              searchPlaceholder="Search player, admin or reason…"
              inlineFilters
              filters={
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    aria-label="Affiliate"
                    value={draft.affiliateId}
                    onChange={setDraftField('affiliateId')}
                    className="w-56 text-xs"
                  >
                    <option value="">All affiliates</option>
                    {affiliates.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                        {a.code ? ` (${a.code})` : ''}
                      </option>
                    ))}
                  </Select>
                  <span className="shrink-0 text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Date:
                  </span>
                  <Input type="date" value={draft.from} onChange={setDraftField('from')} className="w-36 text-xs" />
                  <span className="text-xs text-slate-500">to</span>
                  <Input type="date" value={draft.to} onChange={setDraftField('to')} className="w-36 text-xs" />
                </div>
              }
              filterActive={Object.values(applied).some((v) => v !== '')}
              onFilterApply={() => setApplied(draft)}
              onFilterClear={() => {
                setDraft(emptyFilters);
                setApplied(emptyFilters);
              }}
              pageSize={15}
              noun="change"
              emptyIcon={History}
              emptyMessage="No assignment changes yet"
              emptyHint="Every assign, change or removal made here is listed with its time and the admin who made it."
            />
          )}
        </Card>
      </div>
    </AdminShell>
  );
}
