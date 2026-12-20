'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Network, Trash2, Wallet, Pause, Play } from 'lucide-react';
import {
  AdminShell,
  DataTable,
  StatusBadge,
  Button,
  Modal,
  Field,
  Input,
  Textarea,
  Select,
  DateRangeInput,
  ErrorState,
  confirmDialog,
  toast,
  fmtDate,
  inr,
  useAdminData,
} from '@/components/admin/AdminShell';
import { LevelBadge } from '@/components/admin/AgentLevel';
import { adminApi } from '@/services/adminApi';
import { MiniGrid, StatusChips, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';

const num = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';
const STATUS_ORDER = ['active', 'suspended', 'locked', 'closed'];
const STATUS_DOT = { active: 'bg-emerald-400', suspended: 'bg-amber-400', locked: 'bg-rose-400', closed: 'bg-slate-500' };
const plTone = (v) => (v > 0 ? 'text-emerald-400' : v < 0 ? 'text-rose-400' : 'text-slate-500');

export default function AgentListPage() {
  const router = useRouter();
  const { data, loading, error, reload, setData } = useAdminData(
    '/api/v1/admin/agents',
    [],
  );

  const [creditRow, setCreditRow] = useState(null);
  const [credit, setCredit] = useState({ amount: '', remark: '' });
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');

  const items = data?.records ?? [];
  const summary = data?.summary;

  const toggleStatus = async (row) => {
    const isSuspending = row.status === 'active';
    const nextStatus = isSuspending ? 'suspended' : 'active';

    const ok = await confirmDialog({
      title: `${isSuspending ? 'Suspend' : 'Reactivate'} agent?`,
      text: isSuspending
        ? `${row.name} is signed out and neither they nor their downline can place `
          + 'new bets. Balances and open exposure are untouched.'
        : `${row.name} regains access to the panel.`,
      confirmText: isSuspending ? 'Suspend' : 'Reactivate',
      danger: isSuspending,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/agents/${row.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: nextStatus }),
      });
      toast.success(`Agent ${isSuspending ? 'suspended' : 'reactivated'}`);
      // Optimistic, with a reload on failure — the pattern used across the console.
      setData((prev) => ({
        ...prev,
        records: prev.records.map((a) =>
          a.id === row.id ? { ...a, status: nextStatus } : a,
        ),
      }));
    } catch (e) {
      toast.error(e.message);
      reload();
    }
  };

  const deleteAgent = async (row) => {
    const ok = await confirmDialog({
      title: 'Delete agent?',
      text: `This permanently removes ${row.name} along with their transfer, `
        + 'settlement and audit history. It is refused while they hold a balance, '
        + 'carry open exposure, or have any downline left.',
      confirmText: 'Delete permanently',
      danger: true,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/agents/${row.id}`, { method: 'DELETE' });
      toast.success('Agent deleted');
      reload();
    } catch (e) {
      // The API refuses while anything still hangs off the account and says so.
      toast.error(e.message);
    }
  };

  const openCredit = (row) => {
    setCreditRow(row);
    setCredit({ amount: '', remark: '' });
  };

  const submitCredit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const result = await adminApi(`/api/v1/admin/agents/${creditRow.id}/credit`, {
        method: 'POST',
        body: JSON.stringify({
          amount: Number(credit.amount),
          remark: credit.remark,
        }),
      });
      toast.success(`Balance is now ${inr(result.balance)}`);
      setCreditRow(null);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  // ---- Filter bar (client-side; replaces the old Filters drawer) ----------
  // Level select + Joined date range narrow the list; status chips (and their
  // counts) work on what is left.
  const [level, setLevel] = useState('');
  const [joined, setJoined] = useState({ from: '', to: '' });
  const narrowed = useMemo(() => items.filter((r) => {
    if (level && String(r.level) !== String(level)) return false;
    const d = String(r.joined_at || '').slice(0, 10);
    if (joined.from && (!d || d < joined.from)) return false;
    if (joined.to && (!d || d > joined.to)) return false;
    return true;
  }), [items, level, joined]);
  const counts = useMemo(
    () => narrowed.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {}),
    [narrowed],
  );
  const chipKeys = [...STATUS_ORDER.filter((k) => counts[k]), ...Object.keys(counts).filter((k) => !STATUS_ORDER.includes(k))];
  const chips = [{ key: 'all', label: 'All', count: narrowed.length }, ...chipKeys.map((k) => ({ key: k, label: k, count: counts[k] }))];
  const rows = statusFilter === 'all' ? narrowed : narrowed.filter((r) => r.status === statusFilter);
  const totalPlayers = items.reduce((t, r) => t + Number(r.players || 0), 0);
  const totalUnsettled = items.reduce((t, r) => t + Number(r.unsettled_pl || 0), 0);

  // Filter-bar standard: chips → Select → date range.
  const toolbar = (
    <>
      <StatusChips
        value={statusFilter}
        onChange={setStatusFilter}
        items={chips.map((c) => ({ ...c, dot: c.key === 'all' ? undefined : (STATUS_DOT[c.key] || 'bg-slate-500') }))}
      />
      <Select aria-label="Level" value={level} onChange={(e) => setLevel(e.target.value)} className="sm:w-40 sm:flex-none">
        <option value="">All levels</option>
        {(data?.levels ?? []).map((l) => (
          <option key={l.value} value={l.value}>{l.label}</option>
        ))}
      </Select>
      <DateRangeInput
        label="Joined"
        from={joined.from}
        to={joined.to}
        fromMax={joined.to || undefined}
        toMin={joined.from || undefined}
        onFromChange={(e) => setJoined((v) => ({ ...v, from: e.target.value }))}
        onToChange={(e) => setJoined((v) => ({ ...v, to: e.target.value }))}
      />
    </>
  );

  const AgentCell = ({ r }) => (
    <div className="flex min-w-0 items-center gap-3">
      <span className="relative shrink-0">
        <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-700 text-xs font-bold uppercase text-white">
          {initialsOf(r.name)}
        </span>
        <span className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-slate-900 ${STATUS_DOT[r.status] || 'bg-slate-500'}`} />
      </span>
      <div className="min-w-0">
        <p className="truncate font-medium text-white">{r.name}</p>
        <p className="truncate text-xs text-slate-500">
          {r.username || r.code}
          {r.parent_name ? ` · under ${r.parent_name}` : ' · root'}
        </p>
      </div>
    </div>
  );

  const Actions = ({ r, full = false }) => (
    <div className={full ? 'grid grid-cols-[1fr_1fr_auto] gap-1.5' : 'flex justify-end gap-1.5'}>
      <Button variant={full ? 'secondary' : 'ghost'} size="sm" icon={Wallet} className={full ? 'py-2' : ''} onClick={() => openCredit(r)}>
        Credit
      </Button>
      <Button variant={full ? 'secondary' : 'ghost'} size="sm" icon={r.status === 'active' ? Pause : Play} className={full ? 'py-2' : ''} onClick={() => toggleStatus(r)}>
        {r.status === 'active' ? 'Suspend' : 'Reactivate'}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        icon={Trash2}
        onClick={() => deleteAgent(r)}
        title="Delete agent"
        aria-label={`Delete ${r.name}`}
        className={`text-slate-400 hover:text-rose-400 ${full ? 'py-2' : ''}`}
      />
    </div>
  );

  const columns = [
    { key: 'name', sticky: true, label: 'Agent', render: (r) => <AgentCell r={r} /> },
    {
      key: 'level',
      label: 'Level',
      render: (r) => <LevelBadge level={r.level} label={r.level_label} />,
    },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    {
      key: 'partnership',
      label: 'Terms',
      render: (r) => (
        <div>
          <p className="whitespace-nowrap text-slate-300">{r.partnership}% partnership</p>
          <p className="text-xs text-slate-500">{r.commission_rate}% commission</p>
        </div>
      ),
    },
    {
      key: 'balance',
      label: 'Credit',
      render: (r) => (
        <div>
          <p className="font-semibold tabular-nums text-white">{inr(r.balance)}</p>
          {r.exposure > 0 && (
            <p className="text-xs text-slate-500">{inr(r.exposure)} exposed</p>
          )}
        </div>
      ),
    },
    {
      key: 'unsettled_pl',
      label: 'Unsettled P&L',
      render: (r) => <span className={`font-semibold tabular-nums ${plTone(r.unsettled_pl)}`}>{inr(r.unsettled_pl)}</span>,
    },
    {
      key: 'downline',
      label: 'Downline',
      render: (r) => (
        <div>
          <p className="whitespace-nowrap text-slate-300">{r.downline} agents</p>
          <p className="text-xs text-slate-500">{r.players} players</p>
        </div>
      ),
    },
    {
      key: 'joined_at',
      label: 'Joined',
      render: (r) => <span className="whitespace-nowrap text-slate-400">{fmtDate(r.joined_at)}</span>,
    },
    { key: 'actions', label: '', render: (r) => <Actions r={r} /> },
  ];

  const mobileCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><AgentCell r={r} /></div>
        <LevelBadge level={r.level} label={r.level_label} />
      </div>
      <div className="mt-3 flex items-end justify-between gap-3 rounded-lg border border-indigo-500/20 bg-indigo-500/5 px-3 py-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Credit</p>
          <p className="font-display text-lg font-bold tabular-nums text-white">{inr(r.balance)}</p>
        </div>
        <div className="shrink-0 text-right">
          <StatusBadge status={r.status} />
          {r.exposure > 0 && <p className="mt-1 text-[11px] text-slate-500">{inr(r.exposure)} exposed</p>}
        </div>
      </div>
      <MiniGrid
        items={[
          ['Terms', `${r.partnership}% · ${r.commission_rate}%`],
          ['Unsettled P&L', inr(r.unsettled_pl)],
          ['Downline', `${r.downline} agents · ${r.players} players`],
          ['Joined', fmtDate(r.joined_at)],
        ]}
      />
      <div className="mt-3"><Actions r={r} full /></div>
    </div>
  );

  if (error) {
    return (
      <AdminShell title="Agents" subtitle="Downline operator accounts">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  const amount = Number(credit.amount || 0);

  return (
    <AdminShell title="Agents" subtitle="Downline operator accounts">
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Active', value: num(summary?.active ?? counts.active), tone: 'text-emerald-400' },
            { label: 'Suspended', value: num(counts.suspended), tone: counts.suspended ? 'text-amber-400' : undefined },
            { label: 'Credit outstanding', value: inr(summary?.total_balance ?? 0), tone: 'text-indigo-300' },
            { label: 'Exposure', value: inr(summary?.total_exposure ?? 0), tone: summary?.total_exposure ? 'text-amber-300' : undefined },
            { label: 'Players', value: num(totalPlayers) },
            { label: 'Unsettled P&L', value: inr(totalUnsettled), tone: plTone(totalUnsettled) },
          ]}
        />

        {!loading && items.length === 0 ? (
          <TabEmpty icon={Network} title="No agents yet" />
        ) : (
          <DataTable
            stickyHeader
            columns={columns}
            onRowClick={(r) => router.push(`/agents/${r.id}`)}
            rows={rows}
            loading={loading}
            searchable
            searchKeys={['name', 'username', 'code', 'email', 'parent_name']}
            searchPlaceholder="Search by name, username, code…"
            toolbar={toolbar}
            mobileCard={mobileCard}
            noun="agent"
            pageSize={15}
            emptyIcon={Network}
            emptyMessage="No agents match"
          />
        )}
      </div>

      <Modal
        open={!!creditRow}
        onClose={() => setCreditRow(null)}
        title="Adjust platform credit"
        footer={(
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">
            <Button variant="secondary" onClick={() => setCreditRow(null)}>
              Cancel
            </Button>
            <Button form="credit-form" type="submit" variant={amount < 0 ? 'danger' : 'primary'} busy={busy} disabled={!amount}>
              {amount < 0 ? 'Claw back' : 'Add credit'}
            </Button>
          </div>
        )}
      >
        <form id="credit-form" onSubmit={submitCredit} className="space-y-4">
          {creditRow && (
            <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/60">
              <div className="flex items-center gap-3 p-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-700 text-xs font-bold uppercase text-white">
                  {initialsOf(creditRow.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-white">{creditRow.name}</p>
                  <p className="truncate text-xs text-slate-500">{creditRow.username || creditRow.code}</p>
                </div>
                <LevelBadge level={creditRow.level} label={creditRow.level_label} />
              </div>
              <dl className="grid grid-cols-2 gap-px border-t border-slate-800 bg-slate-800">
                <div className="bg-slate-950 px-3 py-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Current balance</dt>
                  <dd className="font-bold tabular-nums text-white">{inr(creditRow.balance)}</dd>
                </div>
                <div className="bg-slate-950 px-3 py-2">
                  <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Free of open bets</dt>
                  <dd className="font-bold tabular-nums text-emerald-400">{inr(creditRow.available_credit)}</dd>
                </div>
              </dl>
            </div>
          )}

          <Field label="Amount (₹)" hint="Negative to claw back · from the platform, not an upline">
            <Input
              type="number"
              step="0.01"
              required
              autoFocus
              placeholder="e.g. 5000 or -2000"
              value={credit.amount}
              onChange={(e) => setCredit({ ...credit, amount: e.target.value })}
            />
          </Field>
          {/* A clawback is capped at available credit, not balance — money
              already committed to open bets is not the operator's to remove. */}
          {amount !== 0 && creditRow && (
            <div className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm ${
              amount < 0 ? 'bg-amber-500/10 text-amber-200' : 'bg-emerald-500/10 text-emerald-200'
            }`}
            >
              <span>{amount < 0 ? `Claw back (max ${inr(creditRow.available_credit)})` : 'New balance'}</span>
              <span className="font-bold tabular-nums">{inr(Number(creditRow.balance || 0) + amount)}</span>
            </div>
          )}

          <Field label="Remark">
            <Textarea
              rows={2}
              placeholder="e.g. Opening float for the Q3 launch"
              value={credit.remark}
              onChange={(e) => setCredit({ ...credit, remark: e.target.value })}
            />
          </Field>
        </form>
      </Modal>
    </AdminShell>
  );
}
