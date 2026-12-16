'use client';

/**
 * Assigning players to affiliates, shared by the Affiliates → Player
 * Assignment page and the Affiliate tab of the player profile popup.
 *
 * The API splits commission at the moment a change is saved: the old
 * affiliate keeps everything earned before it, the new one earns from then
 * on, and a CPA bounty only goes to whoever held the player at their first
 * deposit. The modal spells that out before the operator confirms.
 *
 * Grants: `affiliate_player_assignment` view (read) and edit (change). The API
 * enforces both; these components only hide what the role cannot use.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Handshake, Info, UserCheck, UserX } from 'lucide-react';
import { adminApi, isDemoMode } from '@/services/adminApi';
import { canDo, canView } from '@/components/admin/access';
import {
  Button,
  DataTable,
  ErrorState,
  Field,
  Modal,
  Select,
  StatusBadge,
  Textarea,
  fmtDate,
  toast,
} from '@/components/admin/AdminShell';

export const ASSIGNMENT_API = '/api/v1/admin/affiliates/player-assignments';
const MODULE = 'affiliate_player_assignment';
const REASON_MIN = 3;
const REASON_MAX = 500;

/** What the signed-in account may do here. Everything stays hidden in the
 *  Demo section: affiliates only exist in the live database. */
export function useAssignmentAccess() {
  const [access, setAccess] = useState(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    adminApi('/api/v1/admin/access/me')
      .then((res) => active && setAccess(res))
      .catch(() => {})
      .finally(() => active && setReady(true));
    return () => {
      active = false;
    };
  }, []);
  const demo = isDemoMode();
  return {
    ready,
    canView: !demo && canView(access, MODULE),
    canEdit: !demo && canDo(access, MODULE, 'edit'),
  };
}

/** "Name (CODE)" for an affiliate, or a muted "No affiliate". */
export function AffiliateTag({ affiliate, muted = false }) {
  if (!affiliate) return <span className="text-slate-500">No affiliate</span>;
  return (
    <span className="inline-flex min-w-0 flex-col leading-tight">
      <span className={`truncate font-medium ${muted ? 'text-slate-300' : 'text-sky-300'}`}>
        {affiliate.name}
      </span>
      {affiliate.code && (
        <span className="font-mono text-[11px] text-slate-500">{affiliate.code}</span>
      )}
    </span>
  );
}

const ACTION_STYLES = {
  assigned: 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/30',
  changed: 'bg-sky-500/15 text-sky-400 ring-sky-500/30',
  removed: 'bg-rose-500/15 text-rose-400 ring-rose-500/30',
};

function ActionBadge({ action }) {
  return (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ring-1 ring-inset ${
        ACTION_STYLES[action] ?? 'bg-slate-800 text-slate-300 ring-slate-700'
      }`}
    >
      {action}
    </span>
  );
}

const playerLabel = (r) => {
  const name = r.full_name && r.full_name !== r.username ? r.full_name : '';
  return { heading: r.username || name || `#${r.user_id}`, sub: name };
};

/** Columns for a list of changes. `showPlayer` adds the player column, for
 *  the log across all players; `onPlayerClick` makes it open that player. */
export function historyColumns({ showPlayer = false, onPlayerClick } = {}) {
  const columns = [
    {
      key: 'assigned_at',
      label: 'Date & time',
      render: (r) => <span className="whitespace-nowrap text-xs text-slate-300">{fmtDate(r.assigned_at)}</span>,
    },
  ];
  if (showPlayer) {
    columns.push({
      key: 'username',
      label: 'Player',
      render: (r) => {
        const { heading, sub } = playerLabel(r);
        const body = (
          <>
            <span className="block whitespace-nowrap font-semibold text-white">{heading}</span>
            <span className="block whitespace-nowrap font-mono text-[11px] text-slate-500">
              ID {r.user_id}
              {sub ? ` · ${sub}` : ''}
            </span>
          </>
        );
        return onPlayerClick ? (
          <button type="button" onClick={() => onPlayerClick(r.user_id)} className="text-left hover:underline">
            {body}
          </button>
        ) : (
          body
        );
      },
      sortValue: (r) => r.username || '',
    });
  }
  columns.push(
    {
      key: 'action',
      label: 'Action',
      render: (r) => <ActionBadge action={r.action} />,
    },
    {
      key: 'change',
      label: 'From → To',
      sortable: false,
      render: (r) => (
        <div className="flex items-center gap-2">
          <AffiliateTag affiliate={r.from_affiliate} muted />
          <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <AffiliateTag affiliate={r.to_affiliate} />
        </div>
      ),
    },
    {
      key: 'assigned_by_label',
      label: 'Changed by',
      render: (r) => (
        <span className="block leading-tight">
          <span className="block whitespace-nowrap font-medium text-emerald-400">
            {r.assigned_by_label || '—'}
          </span>
          {r.assigned_by ? (
            <span className="block font-mono text-[11px] text-slate-500">Admin #{r.assigned_by}</span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'reason',
      label: 'Reason',
      render: (r) => (
        <span className="block max-w-xs whitespace-normal break-words text-xs text-slate-300">
          {r.reason || '—'}
        </span>
      ),
    },
    {
      key: 'ip_address',
      label: 'IP',
      render: (r) => <span className="font-mono text-xs text-slate-500">{r.ip_address || '—'}</span>,
    },
  );
  return columns;
}

/** Approved affiliates for the picker, fetched once per open modal. */
function useApprovedAffiliates(open) {
  const [affiliates, setAffiliates] = useState([]);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setLoading(true);
    adminApi('/api/v1/admin/affiliates?view=options&status=approved')
      .then((res) => active && setAffiliates(Array.isArray(res) ? res : res?.records ?? []))
      .catch((e) => active && toast.error(e.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [open]);
  return { affiliates, loading };
}

/**
 * Assign, change or remove one player's affiliate. `player` is the API's
 * player object ({ id, username, full_name, affiliate }). `onSaved` receives
 * the refreshed assignment view.
 */
export function AssignAffiliateModal({ open, player, onClose, onSaved }) {
  const { affiliates, loading } = useApprovedAffiliates(open);
  const [filter, setFilter] = useState('');
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setFilter('');
      setTarget('');
      setReason('');
    }
  }, [open, player?.id]);

  const current = player?.affiliate ?? null;
  const options = useMemo(() => {
    const term = filter.trim().toLowerCase();
    return affiliates
      .filter((a) => a.id !== current?.id)
      .filter(
        (a) =>
          !term ||
          String(a.name || '').toLowerCase().includes(term) ||
          String(a.code || '').toLowerCase().includes(term) ||
          String(a.id) === term,
      );
  }, [affiliates, filter, current?.id]);

  const removing = target === 'none';
  const chosen = removing ? null : affiliates.find((a) => String(a.id) === target) ?? null;
  const playerName = player?.username || player?.full_name || `#${player?.id}`;
  const reasonOk = reason.trim().length >= REASON_MIN;
  const ready = (removing || chosen) && reasonOk;

  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      const result = await adminApi(`${ASSIGNMENT_API}/players/${player.id}`, {
        method: 'POST',
        body: JSON.stringify({
          affiliateId: removing ? null : Number(target),
          reason: reason.trim(),
        }),
      });
      toast.success(
        removing
          ? `Affiliate removed from ${playerName}`
          : `${playerName} is now with ${chosen.name}`,
      );
      onSaved?.(result);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const title = current ? 'Change affiliate' : 'Assign affiliate';

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose?.()}
      title={title}
      subtitle={player ? `Player ${playerName} · ID ${player.id}` : undefined}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            form="assign-affiliate-form"
            type="submit"
            variant={removing ? 'danger' : 'primary'}
            disabled={!ready}
            busy={busy}
          >
            {removing ? 'Remove affiliate' : title}
          </Button>
        </>
      }
    >
      <form id="assign-affiliate-form" onSubmit={submit} className="space-y-4">
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Current affiliate
          </p>
          <div className="mt-1 text-sm">
            <AffiliateTag affiliate={current} />
          </div>
        </div>

        <Field label="New affiliate" required hint="Only approved affiliates are listed.">
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter by name, code or ID…"
            className="mb-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          <Select value={target} onChange={(e) => setTarget(e.target.value)} disabled={loading}>
            <option value="">{loading ? 'Loading affiliates…' : 'Choose an affiliate'}</option>
            {current && <option value="none">— No affiliate (remove) —</option>}
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.code ? ` (${a.code})` : ''} · #{a.id}
              </option>
            ))}
          </Select>
          {!loading && filter && !options.length && (
            <span className="mt-1.5 block text-xs text-amber-400">No approved affiliate matches “{filter}”.</span>
          )}
        </Field>

        {(removing || chosen) && (
          <div
            className={`flex gap-2.5 rounded-lg border px-3.5 py-3 text-sm leading-relaxed ${
              removing
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                : 'border-sky-500/30 bg-sky-500/10 text-sky-100'
            }`}
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              {removing ? (
                <>
                  <p>
                    <strong>{current?.name}</strong> stops earning on {playerName} the moment you
                    save, and keeps everything earned before, including pending commission.
                  </p>
                  <p className="text-xs opacity-80">
                    Tracking links will not attach this player to an affiliate again. Only staff can.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    From the moment you save, commission on {playerName}&apos;s activity goes to{' '}
                    <strong>{chosen.name}</strong>.
                    {current && (
                      <>
                        {' '}
                        <strong>{current.name}</strong> keeps everything earned before, including
                        pending commission.
                      </>
                    )}
                  </p>
                  <p className="text-xs opacity-80">
                    A CPA bounty is only paid if the player&apos;s first deposit happens while they are
                    with {chosen.name}.
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        <Field
          label="Reason"
          required
          hint={`${reason.trim().length}/${REASON_MAX} · Saved in the assignment history with your name and the time.`}
        >
          <Textarea
            rows={3}
            maxLength={REASON_MAX}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Player confirmed they were referred by this partner"
          />
        </Field>
      </form>
    </Modal>
  );
}

/**
 * One player's affiliate: who it is, how it was set, the change button, and
 * every change so far. Loads itself, so it drops into any page or modal.
 */
export function PlayerAffiliatePanel({
  userId,
  canEdit = false,
  onChanged,
  compact = false,
  // Name the player above the panel, for pages where nothing else does.
  showPlayer = false,
  // Told when the change dialog opens or closes, so a modal hosting this
  // panel can ignore the Escape key that closes the dialog on top of it.
  onEditingChange,
}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [editing, setEditingState] = useState(false);
  const setEditing = (value) => {
    setEditingState(value);
    onEditingChange?.(value);
  };

  const load = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    setError(null);
    try {
      setData(await adminApi(`${ASSIGNMENT_API}/players/${userId}`));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (loading && !data) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-800/60" />
        ))}
      </div>
    );
  }
  if (!data) return null;

  const { player, attribution, history } = data;
  const current = player.affiliate;
  const latest = history[0];
  let sourceText = null;
  if (current && attribution.source === 'admin' && latest) {
    sourceText = `Set by ${latest.assigned_by_label || 'staff'} on ${fmtDate(latest.assigned_at)}`;
  } else if (current && attribution.source === 'tracking') {
    sourceText = `Attributed by tracking link on ${fmtDate(attribution.attributed_at)}`;
  } else if (!current && latest?.action === 'removed') {
    sourceText = `Removed by ${latest.assigned_by_label || 'staff'} on ${fmtDate(latest.assigned_at)}`;
  }

  return (
    <div className="space-y-4">
      {showPlayer && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="font-display text-base font-bold text-white">
            {player.username || `User #${player.id}`}
          </h3>
          <span className="font-mono text-xs text-slate-500">ID {player.id}</span>
          {player.full_name && player.full_name !== player.username && (
            <span className="text-sm text-slate-400">{player.full_name}</span>
          )}
          <StatusBadge status={player.account_status} />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ring-1 ring-inset ${
              current
                ? 'bg-sky-500/10 text-sky-400 ring-sky-500/20'
                : 'bg-slate-800 text-slate-500 ring-slate-700'
            }`}
          >
            {current ? <Handshake className="h-5 w-5" /> : <UserX className="h-5 w-5" />}
          </span>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Current affiliate
            </p>
            <div className="mt-0.5 flex items-center gap-2 text-sm">
              <AffiliateTag affiliate={current} />
              {current?.status && current.status !== 'approved' && <StatusBadge status={current.status} />}
            </div>
            {sourceText && <p className="mt-1 text-xs text-slate-500">{sourceText}</p>}
          </div>
        </div>
        {canEdit && (
          <div className="flex flex-col items-end gap-1">
            <Button
              icon={UserCheck}
              onClick={() => setEditing(true)}
              disabled={!player.assignable}
              size={compact ? 'sm' : 'md'}
            >
              {current ? 'Change affiliate' : 'Assign affiliate'}
            </Button>
            {!player.assignable && (
              <span className="text-xs text-amber-400">
                Opened by an agent (#{player.agent_id}). Agent players cannot have an affiliate.
              </span>
            )}
          </div>
        )}
      </div>

      <div>
        <h4 className="mb-2 font-display text-sm font-bold text-white">Assignment history</h4>
        <DataTable
          columns={historyColumns()}
          rows={history}
          loading={loading}
          serialNumber={false}
          compact
          pageSize={compact ? 5 : 10}
          noun="change"
          emptyMessage="No changes yet"
          emptyHint={
            current
              ? 'This player still has the affiliate they signed up through.'
              : 'Staff have never assigned an affiliate to this player.'
          }
        />
      </div>

      <AssignAffiliateModal
        open={editing}
        player={player}
        onClose={() => setEditing(false)}
        onSaved={(result) => {
          setEditing(false);
          setData(result);
          onChanged?.(result);
        }}
      />
    </div>
  );
}
