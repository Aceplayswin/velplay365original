'use client';

// Revenue-share statements: one per commission period, with the working behind
// NGR = GGR − Bonuses − Provider fees − Payment costs and the commission on it.
// Written by the daily commission run; this tab only reads them.

import { useState } from 'react';
import Link from 'next/link';
import { Calculator, Inbox, Loader2, Scale } from 'lucide-react';
import {
  DataTable,
  EmptyState,
  ErrorState,
  Modal,
  StatusBadge,
  fmtDate,
  fmtDateOnly,
  inr,
  useAdminData,
} from '@/components/admin/AdminShell';

// Plain YYYY-MM-DD dates from the API, anchored in IST like the rest of the console.
const day = (iso) => (iso ? fmtDateOnly(`${iso}T00:00:00+05:30`) : '—');
const num = (n) => Number(n || 0).toLocaleString('en-IN');
// Signed rupees: a minus sign in front of the symbol, not between it and the digits.
const money = (n) => {
  const v = Number(n || 0);
  return v < 0 ? `−${inr(-v)}` : inr(v);
};
const tone = (n) => (Number(n || 0) < 0 ? 'text-rose-400' : 'text-slate-200');

const SETTLED_LABELS = {
  approved: 'Approved',
  paid: 'Paid',
  rejected: 'Rejected',
  clawed_back: 'Clawed back',
  edited: 'Edited by staff',
};

const LEDGER_ORDER = ['pending', 'approved', 'paid', 'rejected', 'clawed_back'];

function periodLabel(s) {
  return s.period_start === s.period_end ? day(s.period_start) : `${day(s.period_start)} – ${day(s.period_end)}`;
}

function LedgerCell({ ledger }) {
  const entries = LEDGER_ORDER.filter((k) => Number(ledger?.[k] || 0) !== 0);
  if (!entries.length) return <span className="text-slate-600">—</span>;
  return (
    <div className="space-y-1">
      {entries.map((k) => (
        <div key={k} className="flex items-center justify-end gap-2">
          <StatusBadge status={k} />
          <span className="tabular-nums text-slate-300">{money(ledger[k])}</span>
        </div>
      ))}
    </div>
  );
}

export default function StatementsTab({ affiliateId }) {
  const path = `/api/v1/admin/affiliates/${affiliateId}/statements`;
  const { data, loading, error, reload } = useAdminData(path, [path]);
  const [openId, setOpenId] = useState(null);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (loading && !data) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading statements…
      </div>
    );
  }
  if (data && data.available === false) {
    return <EmptyState icon={Calculator} title="Statements are not set up on this server" hint={data.hint} />;
  }

  const rows = data?.statements || [];
  const formula = data?.formula || 'NGR = GGR - Bonuses - Provider fees - Payment costs';
  // "NGR = GGR - Bonuses - …" → result "NGR" and the terms on the right.
  const [lhs, rhs = ''] = formula.split('=').map((x) => x.trim());
  const terms = rhs.split(/\s+[-−]\s+/).filter(Boolean);
  const sum = (k) => rows.reduce((t, r) => t + Number(r[k] || 0), 0);
  const summary = [
    { label: 'Statements', value: num(rows.length), tone: 'text-white' },
    { label: 'Open periods', value: num(rows.filter((r) => r.status === 'open').length), tone: 'text-amber-400' },
    { label: 'Total NGR', value: money(sum('ngr')), tone: sum('ngr') < 0 ? 'text-rose-400' : 'text-white' },
    { label: 'Total commission', value: money(sum('commission')), tone: 'text-emerald-400' },
  ];

  return (
    <div className="space-y-4">
      {/* Header: what a statement is and how NGR is worked out */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        {/* One row: title, formula, verify action (wraps on narrow screens). */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4 sm:p-5">
          <div className="flex shrink-0 items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
              <Calculator className="h-4 w-4" />
            </span>
            <h3 className="whitespace-nowrap font-semibold text-white">Commission statements</h3>
          </div>

          <div
            aria-label={formula}
            className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs max-md:order-last max-md:w-full md:border-l md:border-slate-800 md:pl-4 sm:text-sm"
          >
            <span className="rounded-md bg-indigo-600 px-2.5 py-1 font-semibold text-white">{lhs}</span>
            <span className="font-semibold text-slate-500">=</span>
            {terms.map((t, i) => (
              <span key={t} className="contents">
                {i > 0 && <span className="font-semibold text-slate-500">−</span>}
                <span className={`whitespace-nowrap rounded-md px-2.5 py-1 font-medium ring-1 ring-inset ${
                  i === 0 ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/20' : 'bg-slate-800/80 text-slate-300 ring-slate-700'}`}
                >
                  {t}
                </span>
              </span>
            ))}
          </div>

          <Link
            href={`/affiliates/verification?affiliate=${affiliateId}`}
            className="ml-auto inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-700 px-3.5 py-2 text-sm font-semibold text-slate-200 transition hover:border-indigo-500/60 hover:bg-indigo-500/10 hover:text-white"
          >
            <Scale className="h-4 w-4 text-indigo-400" /> Verify commission
          </Link>
        </div>

      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-slate-800 bg-slate-900 px-6 py-12 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-slate-800 text-slate-400 ring-1 ring-inset ring-slate-700">
            <Inbox className="h-6 w-6" />
          </span>
          <p className="mt-4 font-semibold text-white">No statements yet</p>
          <p className="mt-1 max-w-sm text-sm text-slate-500">
            The daily commission run writes one for each period with player activity.
          </p>
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-800 bg-slate-800 sm:grid-cols-4">
            {summary.map((c) => (
              <div key={c.label} className="min-w-0 bg-slate-900 px-3 py-2.5 sm:px-4 sm:py-3">
                <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">{c.label}</dt>
                <dd className={`mt-1 truncate text-base font-bold tabular-nums leading-tight sm:text-lg ${c.tone}`}>{c.value}</dd>
              </div>
            ))}
          </dl>

          <DataTable
            mobileCard="auto"
            compact
            serialNumber={false}
            noun="statement"
            emptyMessage="No statements yet"
            onRowClick={(r) => setOpenId(r.id)}
            columns={[
              { key: 'period_start', label: 'Period', render: (r) => (
                <div className="whitespace-nowrap">
                  <p className="text-white">{periodLabel(r)}</p>
                  <p className="text-xs text-slate-500">{r.cycle_label}</p>
                </div>
              ) },
              { key: 'status', label: 'Status', render: (r) => (
                <div>
                  <StatusBadge status={r.status} />
                  {r.status === 'open' && <p className="mt-1 text-xs text-slate-500">through {day(r.through_date)}</p>}
                </div>
              ) },
              { key: 'players', label: 'Players', align: 'right', render: (r) => <span className="tabular-nums">{num(r.players)}</span> },
              { key: 'ggr', label: 'GGR', align: 'right', render: (r) => <span className={`tabular-nums ${tone(r.ggr)}`}>{money(r.ggr)}</span> },
              { key: 'bonus_cost', label: 'Bonuses', align: 'right', render: (r) => <span className="tabular-nums text-slate-400">{money(r.bonus_cost)}</span> },
              { key: 'provider_fees', label: 'Provider fees', align: 'right', render: (r) => <span className="tabular-nums text-slate-400">{money(r.provider_fees)}</span> },
              { key: 'payment_costs', label: 'Payment costs', align: 'right', render: (r) => <span className="tabular-nums text-slate-400">{money(r.payment_costs)}</span> },
              { key: 'ngr', label: 'NGR', align: 'right', render: (r) => <span className={`font-semibold tabular-nums ${Number(r.ngr) < 0 ? 'text-rose-400' : 'text-white'}`}>{money(r.ngr)}</span> },
              { key: 'rate', label: 'Rate', align: 'right', render: (r) => <span className="tabular-nums">{num(r.rate)}%</span> },
              { key: 'commission', label: 'Commission', align: 'right', render: (r) => <span className="font-bold tabular-nums text-emerald-400">{money(r.commission)}</span> },
              { key: 'ledger', label: 'Ledger', align: 'right', render: (r) => <LedgerCell ledger={r.ledger} /> },
            ]}
            rows={rows}
          />
        </>
      )}

      {openId !== null && (
        <StatementModal affiliateId={affiliateId} statementId={openId} onClose={() => setOpenId(null)} />
      )}
    </div>
  );
}

function Line({ label, value, strong, negative, hint }) {
  return (
    <>
      <dt className={strong ? 'border-t border-slate-800 pt-1.5 font-semibold text-white' : 'text-slate-400'}>
        {label}
        {hint && <span className="ml-1 text-xs text-slate-500">{hint}</span>}
      </dt>
      <dd
        className={`text-right tabular-nums ${strong ? 'border-t border-slate-800 pt-1.5 font-semibold' : ''} ${
          negative ? 'text-rose-400' : strong ? 'text-white' : 'text-slate-200'
        }`}
      >
        {value}
      </dd>
    </>
  );
}

function StatementModal({ affiliateId, statementId, onClose }) {
  const path = `/api/v1/admin/affiliates/${affiliateId}/statements/${statementId}`;
  const { data: s, error, reload } = useAdminData(path, [path]);

  const settled = Object.entries(s?.settled || {}).filter(([, v]) => Number(v) !== 0);
  const overrides = s?.overrides || [];
  const overrideTotal = Number(s?.override_amount || 0);
  const legacy = s && s.basis && s.basis !== 'ngr';

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      kicker="Commission statement"
      title={s ? periodLabel(s) : 'Statement'}
      subtitle={s ? `${s.cycle_label} · ${s.basis_label} · ${s.status === 'open' ? `open, worked out through ${day(s.through_date)}` : 'closed'}` : undefined}
    >
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !s ? (
        <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <section>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Calculation</p>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-xs sm:gap-x-6 sm:text-sm">
                <Line label="Stakes" value={money(s.stakes)} />
                <Line label="− Winnings" value={money(s.wins)} />
                <Line label="GGR" value={money(s.ggr)} strong negative={Number(s.ggr) < 0} />
                {legacy ? (
                  <Line label="Base for this partner's deal" value={money(s.ngr)} strong negative={Number(s.ngr) < 0} hint={`(${s.basis_label})`} />
                ) : (
                  <>
                    <Line label="− Bonuses" value={money(s.bonus_cost)} />
                    <Line label="− Provider fees" value={money(s.provider_fees)} />
                    <Line
                      label="− Payment costs"
                      value={money(s.payment_costs)}
                      hint={`(${num(s.rates?.deposit)}% of ${money(s.deposits)} deposits, ${num(s.rates?.withdrawal)}% of ${money(s.withdrawals)} withdrawals)`}
                    />
                    <Line label="NGR" value={money(s.ngr)} strong negative={Number(s.ngr) < 0} />
                  </>
                )}
                <Line label={`× Commission rate`} value={`${num(s.rate)}%`} />
                <Line label="Commission for the period" value={money(s.commission)} strong />
                {Number(s.ngr) <= 0 && (
                  <dd className="col-span-2 text-xs text-slate-500">Zero or negative NGR pays nothing for the period.</dd>
                )}
              </dl>
            </section>

            <section>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Where the commission went</p>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 text-xs sm:gap-x-6 sm:text-sm">
                <Line label="Commission for the period" value={money(s.commission)} />
                {settled.map(([status, amount]) => (
                  <Line key={status} label={`− Already ${(SETTLED_LABELS[status] || status).toLowerCase()}`} value={money(amount)} />
                ))}
                {!settled.length && <Line label="− Already settled" value={money(0)} />}
                <Line label="Open, pending approval" value={money(s.posted_amount)} strong />
                {overrideTotal !== 0 && (
                  <>
                    <Line label="of which sponsor overrides" value={money(overrideTotal)} />
                    <Line label="of which this affiliate" value={money(Number(s.posted_amount || 0) - overrideTotal)} />
                  </>
                )}
              </dl>
              <p className="mt-2 text-xs text-slate-500">
                Settled amounts were approved, paid, rejected, clawed back or edited by staff. They are taken off and
                never posted again. The open amount is worked out afresh on every run.
              </p>
              {Object.keys(s.ledger || {}).length > 0 && (
                <div className="mt-3">
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Ledger now</p>
                  <LedgerCell ledger={s.ledger} />
                </div>
              )}
              {overrides.length > 0 && (
                <div className="mt-4">
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">Sponsor overrides</p>
                  <ul className="space-y-1 text-sm">
                    {overrides.map((o) => (
                      <li key={o.affiliate_id} className="flex justify-between gap-4">
                        <span className="text-slate-300">{o.name} <span className="text-xs text-slate-500">({num(o.rate)}%)</span></span>
                        <span className="tabular-nums text-slate-200">{money(o.amount)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          </div>

          {!legacy && (s.providers || []).length > 0 && (
            <section>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Provider fees</p>
              <DataTable
                mobileCard="auto"
                compact
                paginate={false}
                serialNumber={false}
                noun="provider"
                columns={[
                  { key: 'name', label: 'Provider', render: (p) => <span className="text-slate-200">{p.name}</span> },
                  { key: 'ggr', label: 'GGR', align: 'right', render: (p) => <span className={`tabular-nums ${tone(p.ggr)}`}>{money(p.ggr)}</span>, footer: (_, all) => money(all.reduce((t, p) => t + Number(p.ggr || 0), 0)) },
                  { key: 'rate', label: 'Fee rate', align: 'right', render: (p) => <span className="tabular-nums">{num(p.rate)}%</span> },
                  { key: 'fee', label: 'Fee', align: 'right', render: (p) => (
                    <span className="tabular-nums text-slate-200">
                      {money(p.fee)}
                      {Number(p.ggr) < 0 && <span className="ml-1 text-xs text-slate-500">(negative GGR)</span>}
                    </span>
                  ), footer: (_, all) => money(all.reduce((t, p) => t + Number(p.fee || 0), 0)) },
                ]}
                rows={s.providers.map((p) => ({ ...p, id: p.provider_id ?? 'none' }))}
              />
            </section>
          )}

          <section>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Players ({num((s.players || []).length)})</p>
            <DataTable
              mobileCard="auto"
              compact
              serialNumber={false}
              noun="player"
              searchable
              searchKeys={['username', 'full_name']}
              searchPlaceholder="Search players…"
              emptyMessage="No player activity in this period"
              pageSize={15}
              rowId={(p) => p.user_id}
              columns={[
                { key: 'username', label: 'Player', render: (p) => (
                  <div>
                    <p className="text-white">{p.username || `#${p.user_id}`}</p>
                    {p.full_name && <p className="text-xs text-slate-500">{p.full_name}</p>}
                    {p.partial && <p className="text-xs text-amber-400">Part of the period only</p>}
                  </div>
                ) },
                { key: 'rounds', label: 'Rounds', align: 'right', render: (p) => <span className="tabular-nums">{num(p.rounds)}</span> },
                { key: 'ggr', label: 'GGR', align: 'right', render: (p) => <span className={`tabular-nums ${tone(p.ggr)}`}>{money(p.ggr)}</span> },
                { key: 'bonus', label: 'Bonuses', align: 'right', render: (p) => <span className="tabular-nums text-slate-400">{money(p.bonus)}</span> },
                { key: 'provider_fee', label: 'Provider fees', align: 'right', render: (p) => <span className="tabular-nums text-slate-400">{money(p.provider_fee)}</span> },
                { key: 'payment_cost', label: 'Payment costs', align: 'right', render: (p) => <span className="tabular-nums text-slate-400">{money(p.payment_cost)}</span> },
                { key: 'ngr', label: 'NGR', align: 'right', render: (p) => <span className={`font-semibold tabular-nums ${Number(p.ngr) < 0 ? 'text-rose-400' : 'text-white'}`}>{money(p.ngr)}</span>, footer: (_, all) => money(all.reduce((t, p) => t + Number(p.ngr || 0), 0)) },
                { key: 'commission', label: 'Commission', align: 'right', render: (p) => <span className="tabular-nums text-emerald-400">{money(p.commission)}</span>, footer: (_, all) => money(all.reduce((t, p) => t + Number(p.commission || 0), 0)) },
              ]}
              rows={s.players || []}
            />
            <p className="mt-2 text-xs text-slate-500">
              Losing players net against winning ones. The period&apos;s commission is split over the players with
              positive NGR, so the commission column adds up to the period total.
            </p>
          </section>

          {s.computed_at && <p className="text-xs text-slate-600">Last worked out {fmtDate(s.computed_at)}</p>}
        </div>
      )}
    </Modal>
  );
}
