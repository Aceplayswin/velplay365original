'use client';

/**
 * Affiliates → Player Assignment.
 *
 * Find a player by User ID or username, see which affiliate they belong to and
 * how, then assign, change or remove it. Below, the log of every change made
 * across all players. Commission rules for a change are explained in the
 * confirmation modal (components/admin/AffiliateAssignment.jsx).
 */

import { useMemo, useRef, useState } from 'react';
import { History, Search, UserCheck, Users, X } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  DateRangeInput,
  AdminShell,
  Button,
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
  PlayerAffiliatePanel,
  historyColumns,
  historyMobileCard,
  useAssignmentAccess,
} from '@/components/admin/AffiliateAssignment';
import { Panel, SummaryStrip } from '@/components/admin/DetailUI';

const LOG_LIMIT = 500;
const fmtCount = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';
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

  // Selecting a player (from the results or the log) brings their card into view,
  // which matters on phones where it sits below the search.
  const playerRef = useRef(null);
  const selectPlayer = (id) => {
    setSelectedId(id);
    requestAnimationFrame(() => playerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
  };

  const counts = logRows.reduce((acc, r) => ({ ...acc, [r.action]: (acc[r.action] || 0) + 1 }), {});
  const summary = [
    { label: 'Total changes', value: fmtCount(logTotal) },
    { label: 'Assigned', value: fmtCount(counts.assigned || 0), tone: counts.assigned ? 'text-emerald-400' : undefined },
    { label: 'Changed', value: fmtCount(counts.changed || 0), tone: counts.changed ? 'text-sky-400' : undefined },
    { label: 'Removed', value: fmtCount(counts.removed || 0), tone: counts.removed ? 'text-rose-400' : undefined },
  ];

  return (
    <AdminShell
      title="Player Assignment"
      subtitle="Assign or change the affiliate a player belongs to"
    >
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip cells={summary} />

        {/* Find a player | the selected player — equal-height cards side by side on desktop */}
        <div className="grid gap-3 sm:gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <Panel title="Find a player" icon={Search}>
            <form onSubmit={runSearch} className="flex flex-col gap-2 sm:flex-row">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <Input
                  type="search"
                  value={term}
                  onChange={(e) => setTerm(e.target.value)}
                  placeholder="Username or User ID…"
                  className="pl-10"
                  aria-label="Username or User ID"
                />
              </div>
              <Button type="submit" icon={Search} busy={searching} className="w-full sm:w-auto">
                Search
              </Button>
            </form>

            <div className="mt-3 flex min-h-0 flex-1 flex-col">
              {!results ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-slate-800 bg-slate-950/40 px-4 py-8 text-center">
                  <Users className="h-6 w-6 text-slate-600" />
                  <p className="mt-2 text-sm text-slate-400">Search by username or the numeric User ID.</p>
                </div>
              ) : results.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-slate-800 bg-slate-950/40 px-4 py-8 text-center">
                  <p className="text-sm font-semibold text-white">No player found</p>
                  <p className="mt-1 text-xs text-slate-500">Check the username, or search by the numeric User ID.</p>
                </div>
              ) : (
                <>
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {results.length} result{results.length === 1 ? '' : 's'}
                  </p>
                  <ul className="max-h-[26rem] divide-y divide-slate-800 overflow-y-auto rounded-lg border border-slate-800">
                    {results.map((r) => {
                      const active = selectedId === r.id;
                      return (
                        <li key={r.id}>
                          <button
                            type="button"
                            onClick={() => selectPlayer(r.id)}
                            aria-pressed={active}
                            className={`flex w-full items-center gap-3 border-l-2 px-3 py-2.5 text-left transition-colors ${
                              active ? 'border-indigo-500 bg-indigo-500/[0.08]' : 'border-transparent hover:bg-slate-800/40'
                            }`}
                          >
                            <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold uppercase ${
                              active ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-300'}`}
                            >
                              {initialsOf(r.username || r.full_name)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-2">
                                <span className="truncate text-sm font-semibold text-white">{r.username || '—'}</span>
                                <span className="shrink-0 font-mono text-[11px] text-slate-500">#{r.id}</span>
                              </span>
                              <span className="mt-0.5 block truncate text-xs">
                                {r.assignable ? (
                                  r.affiliate
                                    ? <span className="text-sky-300">{r.affiliate.name}{r.affiliate.code ? ` · ${r.affiliate.code}` : ''}</span>
                                    : <span className="text-slate-500">No affiliate</span>
                                ) : (
                                  <span className="text-amber-400">Agent player (#{r.agent_id})</span>
                                )}
                              </span>
                            </span>
                            <span className="shrink-0"><StatusBadge status={r.account_status} /></span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          </Panel>

          <div ref={playerRef} className="flex min-w-0 scroll-mt-4 flex-col">
            <Panel
              title="Selected player"
              icon={UserCheck}
              className="flex-1"
              action={selectedId && (
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  aria-label="Close player"
                  className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            >
              {selectedId ? (
                <PlayerAffiliatePanel
                  userId={selectedId}
                  canEdit={canEdit}
                  onChanged={afterChange}
                  showPlayer
                />
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-slate-800 bg-slate-950/40 px-4 py-10 text-center">
                  <span className="grid h-12 w-12 place-items-center rounded-xl bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                    <UserCheck className="h-6 w-6" />
                  </span>
                  <p className="mt-3 font-semibold text-white">No player selected</p>
                  <p className="mt-1 max-w-xs text-sm text-slate-500">
                    Search for a player, or pick one from the log below, to see and change their affiliate.
                  </p>
                </div>
              )}
            </Panel>
          </div>
        </div>

        <Panel
          title="Assignment log"
          icon={History}
          action={logTotal > logRows.length && (
            <span className="hidden text-xs text-slate-500 sm:inline">
              Latest {fmtCount(logRows.length)} of {fmtCount(logTotal)}
            </span>
          )}
        >
          {log.error ? (
            <ErrorState message={log.error} onRetry={log.reload} />
          ) : !log.loading && logTotal === 0 && !logQuery && !Object.values(applied).some((v) => v !== '') ? (
            <div className="flex flex-col items-center rounded-lg border border-slate-800 bg-slate-950/40 px-6 py-12 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                <History className="h-6 w-6" />
              </span>
              <p className="mt-4 font-semibold text-white">No assignment changes yet</p>
              <p className="mt-1 max-w-sm text-sm text-slate-500">
                Every assign, change or removal made here is listed with its time and the admin who made it.
              </p>
            </div>
          ) : (
            <DataTable
              stickyHeader
              columns={historyColumns({ showPlayer: true, onPlayerClick: selectPlayer })}
              mobileCard={historyMobileCard({ showPlayer: true, onPlayerClick: selectPlayer })}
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
                <>
                  <Select
                    aria-label="Affiliate"
                    value={draft.affiliateId}
                    onChange={setDraftField('affiliateId')}
                    className="sm:w-56 sm:flex-none"
                  >
                    <option value="">All affiliates</option>
                    {affiliates.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                        {a.code ? ` (${a.code})` : ''}
                      </option>
                    ))}
                  </Select>
                  <DateRangeInput
                    label="Date"
                    from={draft.from}
                    to={draft.to}
                    onFromChange={setDraftField('from')}
                    onToChange={setDraftField('to')}
                  />
                </>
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
        </Panel>
      </div>
    </AdminShell>
  );
}
