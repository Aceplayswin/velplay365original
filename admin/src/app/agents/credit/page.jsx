'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AdminShell,
  DataTable,
  ErrorState,
  fmtDate,
  inr,
  useAdminData,
} from '@/components/admin/AdminShell';
import { MiniGrid, StatusChips, SummaryStrip } from '@/components/admin/DetailUI';
import { ArrowDownRight, ArrowLeftRight, ArrowUpRight, Landmark, Scale } from 'lucide-react';

const num = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';
const period = (r) => (r.period_start ? `${r.period_start} → ${r.period_end}` : '—');

/**
 * The money the agent programme moves.
 *
 * Read-only on purpose. Credit is adjusted from the account it belongs to — the
 * Credit button on the agent list, or the same action on a detail page — so
 * there is exactly one place a balance can change and it is always next to the
 * balance it changes. This screen is the ledger those actions write to, plus
 * the settlements agents post between themselves.
 */
export default function AgentCreditPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('transfers');
  const [transferView, setTransferView] = useState('all');
  const [settlementView, setSettlementView] = useState('all');

  const transfersQuery = useAdminData('/api/v1/admin/agents/transfers?limit=300', []);
  const settlementsQuery = useAdminData('/api/v1/admin/agents/settlements?limit=300', []);

  const transfers = transfersQuery.data?.records ?? [];
  const settlements = settlementsQuery.data?.records ?? [];
  const transferSummary = transfersQuery.data?.summary;
  const settlementSummary = settlementsQuery.data?.summary;

  // ---- Client-side chip filters (replace the direction filter drawer) -----
  const TRANSFER_VIEWS = {
    all: () => true,
    down: (r) => r.direction === 'down',
    up: (r) => r.direction !== 'down',
    platform: (r) => r.is_platform,
  };
  const SETTLEMENT_VIEWS = {
    all: () => true,
    positive: (r) => Number(r.amount) >= 0,
    negative: (r) => Number(r.amount) < 0,
  };
  const transferChips = [
    { key: 'all', label: 'All', count: transfers.length },
    { key: 'down', label: 'Credit down', count: transfers.filter(TRANSFER_VIEWS.down).length, dot: 'bg-rose-400' },
    { key: 'up', label: 'Credit up', count: transfers.filter(TRANSFER_VIEWS.up).length, dot: 'bg-emerald-400' },
    { key: 'platform', label: 'Platform', count: transfers.filter(TRANSFER_VIEWS.platform).length, dot: 'bg-indigo-400' },
  ];
  const settlementChips = [
    { key: 'all', label: 'All', count: settlements.length },
    { key: 'positive', label: 'Received', count: settlements.filter(SETTLEMENT_VIEWS.positive).length, dot: 'bg-emerald-400' },
    { key: 'negative', label: 'Paid', count: settlements.filter(SETTLEMENT_VIEWS.negative).length, dot: 'bg-rose-400' },
  ];
  const shownTransfers = transfers.filter(TRANSFER_VIEWS[transferView]);
  const shownSettlements = settlements.filter(SETTLEMENT_VIEWS[settlementView]);
  const platformTotal = transfers.filter((r) => r.is_platform).reduce((t, r) => t + Number(r.amount || 0), 0);

  const openAgent = (r) => r.agent_id && router.push(`/agents/${r.agent_id}`);

  // ---- Cells ----------------------------------------------------------------
  const AgentCell = ({ r }) => (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-700 text-xs font-bold uppercase text-white">
        {initialsOf(r.agent_name)}
      </span>
      <p className="min-w-0 truncate font-medium text-white">{r.agent_name}</p>
    </div>
  );

  const Counterparty = ({ r }) => (
    // A self-referencing row is a platform injection, not a transfer to
    // itself — see the Credit section of core/agent_admin_services.py.
    r.is_platform ? (
      <span className="inline-flex items-center gap-1.5 rounded bg-indigo-500/15 px-2 py-0.5 text-xs font-semibold text-indigo-400">
        <Landmark size={12} />
        Platform
      </span>
    ) : (
      <div className="min-w-0">
        <span className="break-words text-slate-200">{r.counterparty}</span>
        <p className="text-xs capitalize text-slate-500">{r.counterparty_type}</p>
      </div>
    )
  );

  const Direction = ({ r }) => {
    const down = r.direction === 'down';
    const Icon = down ? ArrowDownRight : ArrowUpRight;
    return (
      <span className={`inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold ${down ? 'text-rose-400' : 'text-emerald-400'}`}>
        <Icon className="h-3.5 w-3.5" />
        {down ? 'Credit down' : 'Credit up'}
      </span>
    );
  };

  // Signed from the performing agent's own side: down is credit leaving them.
  const TransferAmount = ({ r }) => (
    <span className={`font-semibold tabular-nums ${r.direction === 'down' ? 'text-rose-400' : 'text-emerald-400'}`}>
      {r.direction === 'down' ? '−' : '+'}{inr(r.amount)}
    </span>
  );

  // Signed from the agent's side: positive means the counterparty owed them
  // and has now paid.
  const SettledAmount = ({ r }) => (
    <span className={`font-semibold tabular-nums ${r.amount >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
      {inr(r.amount)}
    </span>
  );

  const transferColumns = [
    { key: 'created_at', label: 'When', render: (r) => (
      <span className="whitespace-nowrap text-sm text-slate-400">{fmtDate(r.created_at)}</span>
    )},
    { key: 'agent_name', label: 'Agent', render: (r) => <AgentCell r={r} /> },
    { key: 'counterparty', label: 'Counterparty', render: (r) => <Counterparty r={r} /> },
    { key: 'direction', label: 'Direction', render: (r) => <Direction r={r} /> },
    { key: 'amount', label: 'Amount', render: (r) => <TransferAmount r={r} /> },
    { key: 'balance_after', label: 'Balance after', render: (r) => (
      <span className="tabular-nums text-slate-300">{inr(r.balance_after)}</span>
    )},
    { key: 'remark', label: 'Remark', render: (r) => (
      <span className="text-sm text-slate-400">{r.remark}</span>
    )},
  ];

  const transferCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><AgentCell r={r} /></div>
        <div className="shrink-0 text-right">
          <TransferAmount r={r} />
          <div className="mt-0.5"><Direction r={r} /></div>
        </div>
      </div>
      <div className="mt-2 flex min-w-0 items-center gap-2 text-xs text-slate-500">
        <span className="shrink-0">with</span>
        <Counterparty r={r} />
      </div>
      <MiniGrid
        items={[
          ['When', fmtDate(r.created_at)],
          ['Balance after', inr(r.balance_after)],
        ]}
      />
      {r.remark && <p className="mt-2 break-words text-[11px] text-slate-500">{r.remark}</p>}
    </div>
  );

  const settlementColumns = [
    { key: 'created_at', label: 'When', render: (r) => (
      <span className="whitespace-nowrap text-sm text-slate-400">{fmtDate(r.created_at)}</span>
    )},
    { key: 'agent_name', label: 'Agent', render: (r) => <AgentCell r={r} /> },
    { key: 'counterparty', label: 'Counterparty', render: (r) => (
      <div>
        <span className="text-slate-200">{r.counterparty}</span>
        <p className="text-xs capitalize text-slate-500">{r.counterparty_type}</p>
      </div>
    )},
    { key: 'period_start', label: 'Period', render: (r) => (
      <span className="whitespace-nowrap text-slate-400">{period(r)}</span>
    )},
    { key: 'amount', label: 'Settled', render: (r) => <SettledAmount r={r} /> },
    { key: 'pl_before', label: 'P&L before', render: (r) => (
      <span className="tabular-nums text-slate-400">{inr(r.pl_before)}</span>
    )},
    { key: 'pl_after', label: 'P&L after', render: (r) => (
      <span className="tabular-nums text-slate-300">{inr(r.pl_after)}</span>
    )},
    { key: 'note', label: 'Note', render: (r) => (
      <span className="text-sm text-slate-400">{r.note}</span>
    )},
  ];

  const settlementCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><AgentCell r={r} /></div>
        <SettledAmount r={r} />
      </div>
      <p className="mt-2 break-words text-xs text-slate-400">
        with <span className="text-slate-200">{r.counterparty}</span>
        <span className="capitalize text-slate-500"> · {r.counterparty_type}</span>
      </p>
      <MiniGrid
        items={[
          ['Period', period(r)],
          ['When', fmtDate(r.created_at)],
          ['P&L before', inr(r.pl_before)],
          ['P&L after', inr(r.pl_after)],
        ]}
      />
      {r.note && <p className="mt-2 break-words text-[11px] text-slate-500">{r.note}</p>}
    </div>
  );

  const TABS = [
    { key: 'transfers', label: 'Credit Transfers', icon: ArrowLeftRight, count: transfers.length },
    { key: 'settlements', label: 'Settlements', icon: Scale, count: settlements.length },
  ];

  return (
    <AdminShell
      title="Credit & Settlement"
      subtitle="Every credit movement and settled balance across the agent tree"
    >
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Pushed down', value: inr(transferSummary?.credit_down ?? 0), tone: 'text-rose-400' },
            { label: 'Pulled up', value: inr(transferSummary?.credit_up ?? 0), tone: 'text-emerald-400' },
            { label: 'Platform', value: inr(platformTotal), tone: 'text-indigo-300' },
            { label: 'Transfers', value: num(transfers.length) },
            { label: 'Settled', value: inr(settlementSummary?.settled ?? 0), tone: 'text-emerald-400' },
            { label: 'Settlements', value: num(settlements.length) },
          ]}
        />

        {/* Tabs: two equal halves on every screen */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1.5">
          {TABS.map(({ key, label, icon: Icon, count }) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`flex min-w-0 items-center justify-center gap-2 rounded-lg px-2 py-2.5 text-xs font-semibold transition sm:text-sm ${
                activeTab === key
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/40'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{label}</span>
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                activeTab === key ? 'bg-indigo-500 text-indigo-100' : 'bg-slate-800 text-slate-400'
              }`}
              >
                {num(count)}
              </span>
            </button>
          ))}
        </div>

        {activeTab === 'transfers' &&
          (transfersQuery.error ? (
            <ErrorState message={transfersQuery.error} onRetry={transfersQuery.reload} />
          ) : (
            <DataTable
              stickyHeader
              columns={transferColumns}
              rows={shownTransfers}
              loading={transfersQuery.loading}
              searchable
              searchKeys={['agent_name', 'counterparty', 'remark']}
              searchPlaceholder="Search by agent, counterparty, remark…"
              toolbar={<StatusChips items={transferChips} value={transferView} onChange={setTransferView} />}
              mobileCard={transferCard}
              onRowClick={openAgent}
              noun="transfer"
              pageSize={25}
              emptyIcon={ArrowLeftRight}
              emptyMessage="No credit movements"
            />
          ))}

        {activeTab === 'settlements' &&
          (settlementsQuery.error ? (
            <ErrorState message={settlementsQuery.error} onRetry={settlementsQuery.reload} />
          ) : (
            <DataTable
              stickyHeader
              columns={settlementColumns}
              rows={shownSettlements}
              loading={settlementsQuery.loading}
              searchable
              searchKeys={['agent_name', 'counterparty', 'note']}
              searchPlaceholder="Search settlements…"
              toolbar={<StatusChips items={settlementChips} value={settlementView} onChange={setSettlementView} />}
              mobileCard={settlementCard}
              onRowClick={openAgent}
              noun="settlement"
              pageSize={25}
              emptyIcon={Scale}
              emptyMessage="Nothing settled"
            />
          ))}
      </div>
    </AdminShell>
  );
}
