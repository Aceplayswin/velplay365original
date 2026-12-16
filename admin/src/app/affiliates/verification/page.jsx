'use client';

/**
 * Affiliates → Commission Verification.
 *
 * Pick an affiliate and a date range. The API recalculates their commission
 * from the players' raw activity (NGR = GGR − Bonuses − Provider fees −
 * Payment costs, period by period, the way the engine pays) and sets it beside
 * what the engine generated: pending, approved and paid. Every player is
 * listed with their own figures. Export downloads the lot as a workbook.
 *
 * Grants: `affiliate_commission_verification` view (open the page) and export.
 */

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle, Calculator, Download, FileSpreadsheet, Info, Loader2, Scale, Search, Users,
} from 'lucide-react';
import { adminApi, adminDownload, isDemoMode } from '@/services/adminApi';
import { canDo } from '@/components/admin/access';
import PlayerProfileModal from '@/components/admin/PlayerProfileModal';
import {
  AdminShell,
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  Select,
  fmtDateOnly,
  inr,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';

const MODULE = 'affiliate_commission_verification';

// ---- Dates (plain YYYY-MM-DD, India time, like the API) ---------------------
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const parseDay = (s) => new Date(`${s}T00:00:00Z`);
const isoDay = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => {
  const d = parseDay(s);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
};
const monthStart = (s) => `${s.slice(0, 7)}-01`;
const day = (iso) => (iso ? fmtDateOnly(`${iso.slice(0, 10)}T00:00:00+05:30`) : '—');
const span = (from, to) => (from === to ? day(from) : `${day(from)} – ${day(to)}`);

const PRESETS = [
  { key: 'month', label: 'This month', range: (t) => ({ from: monthStart(t), to: t }) },
  {
    key: 'last_month',
    label: 'Last month',
    range: (t) => {
      const end = addDays(monthStart(t), -1);
      return { from: monthStart(end), to: end };
    },
  },
  { key: '30', label: 'Last 30 days', range: (t) => ({ from: addDays(t, -29), to: t }) },
];

// ---- Money ------------------------------------------------------------------
const num = (n) => Number(n || 0).toLocaleString('en-IN');
const money = (n) => {
  const v = Number(n || 0);
  return v < 0 ? `−${inr(-v)}` : inr(v);
};
const sum = (rows, key) => rows.reduce((t, r) => t + Number(r[key] || 0), 0);
const isZero = (n) => Math.abs(Number(n || 0)) < 0.005;

const STATUS = {
  match: { label: 'Matches', cls: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30' },
  nothing_due: { label: 'Nothing due', cls: 'bg-slate-500/15 text-slate-300 ring-slate-500/30' },
  difference: { label: 'Difference', cls: 'bg-rose-500/15 text-rose-300 ring-rose-500/30' },
  not_generated: { label: 'Not generated', cls: 'bg-amber-500/15 text-amber-300 ring-amber-500/30' },
  open: { label: 'Still running', cls: 'bg-sky-500/15 text-sky-300 ring-sky-500/30' },
  partial: { label: 'Partly in range', cls: 'bg-slate-500/10 text-slate-400 ring-slate-600/40' },
};

function StatusChip({ status }) {
  const s = STATUS[status] || { label: status, cls: 'bg-slate-500/15 text-slate-300 ring-slate-500/30' };
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${s.cls}`}>
      {s.label}
    </span>
  );
}

function Amount({ value, strong, tone }) {
  const negative = Number(value || 0) < 0;
  const color = tone || (negative ? 'text-rose-400' : strong ? 'text-white' : 'text-slate-300');
  return <span className={`tabular-nums ${strong ? 'font-semibold' : ''} ${color}`}>{money(value)}</span>;
}

function useExportAccess() {
  const [access, setAccess] = useState(null);
  useEffect(() => {
    let active = true;
    adminApi('/api/v1/admin/access/me')
      .then((res) => active && setAccess(res))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);
  // Hidden until the grant is known, so nobody is shown a button the API refuses.
  return Boolean(access) && canDo(access, MODULE, 'export');
}

export default function CommissionVerificationPage() {
  const demo = isDemoMode();
  const canExport = useExportAccess();
  const today = useMemo(istToday, []);
  const [draft, setDraft] = useState(() => ({ affiliateId: '', ...PRESETS[0].range(istToday()) }));
  const [applied, setApplied] = useState(null);
  const [exporting, setExporting] = useState('');

  const { data: affiliateData } = useAdminData(demo ? null : '/api/v1/admin/affiliates?view=options', []);
  const affiliates = Array.isArray(affiliateData) ? affiliateData : affiliateData?.records ?? [];

  // Opened from an affiliate's page: /affiliates/verification?affiliate=12
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('affiliate');
    if (id && /^\d+$/.test(id)) {
      const next = { affiliateId: id, ...PRESETS[0].range(istToday()) };
      setDraft(next);
      setApplied(next);
    }
  }, []);

  const query = applied
    ? `from=${applied.from}&to=${applied.to}`
    : '';
  const path = applied ? `/api/v1/admin/affiliates/${applied.affiliateId}/verification?${query}` : null;
  const result = useAdminData(path, [path]);
  const report = applied ? result.data : null;

  const verify = (next = draft) => {
    if (!next.affiliateId) {
      toast.error('Choose an affiliate');
      return;
    }
    if (!next.from || !next.to) {
      toast.error('Choose a start and an end date');
      return;
    }
    if (next.from > next.to) {
      toast.error('The start date must be on or before the end date');
      return;
    }
    const same = applied
      && applied.affiliateId === next.affiliateId && applied.from === next.from && applied.to === next.to;
    if (same) result.reload();
    else setApplied({ ...next });
  };

  const applyWholePeriods = () => {
    const next = { ...draft, ...report.whole_periods, affiliateId: applied.affiliateId };
    setDraft(next);
    verify(next);
  };

  const download = async (format) => {
    if (!applied) return;
    setExporting(format);
    const a = report?.affiliate;
    const code = (a?.code || applied.affiliateId).toString().replace(/[^A-Za-z0-9_-]/g, '');
    const name = `commission-verification-${code}-${applied.from}-to-${applied.to}.${format}`;
    try {
      await adminDownload(
        `/api/v1/admin/affiliates/${applied.affiliateId}/verification/export?${query}&format=${format}`,
        name,
      );
    } catch (err) {
      toast.error(err.message);
    } finally {
      setExporting('');
    }
  };

  const setField = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const loading = Boolean(applied) && result.loading;
  // The previous answer stays on screen while the next one loads; only when it
  // is for the same affiliate and dates.
  const stale = Boolean(report) && (
    String(report.affiliate?.id) !== String(applied?.affiliateId)
    || report.range?.from !== applied?.from || report.range?.to !== applied?.to
  );

  return (
    <AdminShell
      title="Commission Verification"
      subtitle="Recalculate an affiliate's commission from player activity and compare it with what was generated"
    >
      {demo ? (
        <EmptyState
          icon={Scale}
          title="Affiliates are only in the live data"
          hint="Switch to Live to verify affiliate commission."
        />
      ) : (
        <div className="space-y-5">
          <Card className="p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                verify();
              }}
              className="flex flex-wrap items-end gap-3"
            >
              <label className="min-w-[16rem] flex-1">
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500">Affiliate</span>
                <Select value={draft.affiliateId} onChange={setField('affiliateId')} aria-label="Affiliate">
                  <option value="">Choose an affiliate…</option>
                  {affiliates.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.code ? ` (${a.code})` : ''}
                      {a.status && a.status !== 'approved' ? ` · ${a.status}` : ''}
                    </option>
                  ))}
                </Select>
              </label>
              <label>
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500">From</span>
                <Input type="date" value={draft.from} max={today} onChange={setField('from')} className="w-40" />
              </label>
              <label>
                <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-500">To</span>
                <Input type="date" value={draft.to} max={today} onChange={setField('to')} className="w-40" />
              </label>
              <Button type="submit" icon={Search} busy={loading}>Verify</Button>
            </form>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {PRESETS.map((p) => (
                <Button
                  key={p.key}
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setDraft((d) => ({ ...d, ...p.range(today) }))}
                >
                  {p.label}
                </Button>
              ))}
              <span className="ml-auto text-xs text-slate-500">Up to 366 days at a time.</span>
            </div>
          </Card>

          {!applied ? (
            <EmptyState
              icon={Scale}
              title="Choose an affiliate and a date range"
              hint="The commission is worked out again from every player's deposits, withdrawals, bets and bonuses, and compared with the commission the engine generated."
            />
          ) : result.error ? (
            <ErrorState message={result.error} onRetry={result.reload} />
          ) : !report || stale ? (
            <Card className="flex items-center gap-3 p-8 text-sm text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
              Recalculating {span(applied.from, applied.to)} from player activity…
            </Card>
          ) : (
            <Report
              report={report}
              loading={loading}
              canExport={canExport}
              exporting={exporting}
              onExport={download}
              onWholePeriods={applyWholePeriods}
            />
          )}
        </div>
      )}
    </AdminShell>
  );
}

function Report({ report, loading, canExport, exporting, onExport, onWholePeriods }) {
  const { affiliate: a, totals: t, commission: c, range } = report;
  const legacy = a.basis !== 'ngr';

  return (
    <div className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
      {/* Who and what */}
      <Card className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
        <div className="min-w-0">
          <Link href={`/affiliates/${a.id}`} className="font-display text-lg font-bold text-white hover:text-indigo-300">
            {a.name}
          </Link>
          <p className="font-mono text-xs text-slate-500">{a.code} · ID {a.id}</p>
        </div>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          <div><dt className="text-xs text-slate-500">Range</dt><dd className="text-slate-200">{span(range.from, range.to)} ({num(range.days)} days)</dd></div>
          <div><dt className="text-xs text-slate-500">Deal</dt><dd className="text-slate-200">{a.commission_type_label}</dd></div>
          <div><dt className="text-xs text-slate-500">Commission %</dt><dd className="font-semibold text-white">{num(a.rate)}%</dd></div>
          <div><dt className="text-xs text-slate-500">Commission period</dt><dd className="text-slate-200">{a.cycle_label}</dd></div>
          <div><dt className="text-xs text-slate-500">Basis</dt><dd className="text-slate-200">{a.basis_label}</dd></div>
        </dl>
        {canExport && (
          <div className="ml-auto flex flex-wrap gap-2">
            <Button icon={FileSpreadsheet} variant="secondary" busy={exporting === 'xlsx'} onClick={() => onExport('xlsx')}>
              Export XLSX
            </Button>
            <Button icon={Download} variant="ghost" busy={exporting === 'csv'} onClick={() => onExport('csv')}>
              Players CSV
            </Button>
          </div>
        )}
      </Card>

      {!a.engine_active && (
        <Notice tone="amber">
          This affiliate is {a.is_active ? a.status : 'inactive'}. The engine only generates commission for approved,
          active affiliates, so their periods show as not generated.
        </Notice>
      )}
      {!report.revshare && (
        <Notice>
          This is a CPA-only affiliate: there is no revenue share to recalculate. CPA entries are listed under
          Other commission.
        </Notice>
      )}
      {c.partial_periods > 0 && report.whole_periods && (
        <Notice tone="amber">
          {c.partial_periods === 1 ? 'One commission period is' : `${c.partial_periods} commission periods are`} only
          partly inside this range. {c.partial_periods === 1 ? 'Its' : 'Their'} generated commission covers the whole
          period, so {c.partial_periods === 1 ? 'it is' : 'they are'} left out of the comparison.{' '}
          <button type="button" onClick={onWholePeriods} className="font-semibold text-amber-200 underline underline-offset-2 hover:text-white">
            Use whole periods ({span(report.whole_periods.from, report.whole_periods.to)})
          </button>
        </Notice>
      )}

      {/* The comparison */}
      <Comparison c={c} />

      {/* NGR working and where the generated money stands */}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="mb-1 flex items-center gap-2 font-semibold text-white">
            <Calculator className="h-4 w-4 text-indigo-400" /> NGR calculation, all players
          </h3>
          <p className="mb-3 font-mono text-xs text-indigo-300">{report.formula}</p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
            <Row label="Total stakes" value={t.stakes} />
            <Row label="− Total winnings" value={t.wins} />
            <Row label="= GGR" value={t.ggr} strong rule />
            <Row label="− Bonuses" value={t.bonus} />
            <Row label="− Provider fees" value={t.provider_fee} />
            <Row
              label="− Payment costs"
              value={t.payment_cost}
              hint={`${num(report.fee_rates.deposit)}% of ${money(t.deposits)} deposits, ${num(report.fee_rates.withdrawal)}% of ${money(t.withdrawals)} withdrawals`}
            />
            <Row label="= NGR" value={t.ngr} strong rule />
            {legacy && <Row label={`Commission base (${a.basis_label})`} value={t.base} strong />}
            <dt className="text-slate-400">× Commission %</dt>
            <dd className="text-right tabular-nums text-slate-200">{num(a.rate)}%</dd>
            <Row label="= Calculated commission, period by period" value={c.calculated} strong rule tone="text-emerald-400" />
          </dl>
          {!isZero(t.single_period_commission - c.calculated) && (
            <p className="mt-3 text-xs text-slate-500">
              The whole range as one period would give {money(t.single_period_commission)}. Each commission
              period is netted on its own, and a period at or below zero pays nothing.
            </p>
          )}
          <p className="mt-2 text-xs text-slate-500">
            {num(t.players)} players counted, {num(t.active_players)} with activity.
            {t.not_counted > 0 && ` ${num(t.not_counted)} not counted (blocked or not qualified) and left out of these totals.`}
            {' '}Provider fees are charged per provider, only when its GGR in a period is positive.
          </p>
        </Card>

        <Card className="p-5">
          <h3 className="mb-3 font-semibold text-white">Generated commission (compared periods)</h3>
          <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
            <Row label="Pending" value={c.pending} />
            <Row label="Approved" value={c.approved} />
            <Row label="Paid" value={c.paid} />
            {!isZero(c.rejected) && <Row label="Rejected" value={c.rejected} />}
            {!isZero(c.clawed_back) && <Row label="Clawed back" value={c.clawed_back} />}
            {(a.has_parent || !isZero(c.sponsor_cuts)) && <Row label="Sponsor cuts (to the parent affiliate)" value={c.sponsor_cuts} />}
            <Row label="= Generated" value={c.generated_compared} strong rule />
          </dl>
          <p className="mt-2 text-xs text-slate-500">
            Rejected and clawed-back commission still counts as generated: the engine never posts it again.
          </p>

          {report.other_entries.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
                Other commission in the range (not recalculated)
              </p>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate-500">
                  <tr>
                    <th className="py-1 font-medium">Type</th>
                    <th className="py-1 text-right font-medium">Generated</th>
                    <th className="py-1 text-right font-medium">Pending</th>
                    <th className="py-1 text-right font-medium">Approved</th>
                    <th className="py-1 text-right font-medium">Paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {report.other_entries.map((o) => (
                    <tr key={o.entry_type}>
                      <td className="py-1.5 text-slate-300">{o.label} <span className="text-xs text-slate-500">({num(o.entries)})</span></td>
                      <td className="py-1.5 text-right"><Amount value={o.generated} strong /></td>
                      <td className="py-1.5 text-right"><Amount value={o.pending} /></td>
                      <td className="py-1.5 text-right"><Amount value={o.approved} /></td>
                      <td className="py-1.5 text-right"><Amount value={o.paid} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <Periods periods={report.periods} cycleLabel={a.cycle_label} />
      <Players players={report.players} legacy={legacy} basisLabel={a.basis_label} />
      {report.providers.length > 0 && <Providers providers={report.providers} />}
    </div>
  );
}

function Notice({ tone = 'slate', children }) {
  const cls = tone === 'amber'
    ? 'border-amber-500/30 bg-amber-500/5 text-amber-100'
    : 'border-slate-700 bg-slate-900 text-slate-300';
  const Icon = tone === 'amber' ? AlertTriangle : Info;
  return (
    <div className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${cls}`}>
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone === 'amber' ? 'text-amber-400' : 'text-slate-400'}`} />
      <p>{children}</p>
    </div>
  );
}

function Row({ label, value, strong, rule, hint, tone }) {
  const negative = Number(value || 0) < 0;
  const border = rule ? 'border-t border-slate-800 pt-1.5' : '';
  return (
    <>
      <dt className={`${border} ${strong ? 'font-semibold text-white' : 'text-slate-400'}`}>
        {label}
        {hint && <span className="block text-xs font-normal text-slate-500">{hint}</span>}
      </dt>
      <dd className={`${border} text-right tabular-nums ${strong ? 'font-semibold' : ''} ${
        tone || (negative ? 'text-rose-400' : strong ? 'text-white' : 'text-slate-200')
      }`}
      >
        {money(value)}
      </dd>
    </>
  );
}

function Comparison({ c }) {
  const difference = Number(c.difference || 0);
  const settled = isZero(difference);
  const tiles = [
    { label: 'Calculated', value: c.calculated_compared, note: 'Recalculated from player activity', tone: 'text-white' },
    { label: 'Generated', value: c.generated_compared, note: 'In the commission ledger', tone: 'text-white' },
    {
      label: 'Difference',
      value: difference,
      note: settled ? 'Generated matches calculated' : difference > 0 ? 'More generated than calculated' : 'Less generated than calculated',
      tone: settled ? 'text-emerald-400' : 'text-rose-400',
    },
    { label: 'Pending', value: c.pending, note: 'Awaiting approval', tone: 'text-amber-300' },
    { label: 'Approved', value: c.approved, note: 'Not yet paid', tone: 'text-sky-300' },
    { label: 'Paid', value: c.paid, note: 'Paid out', tone: 'text-emerald-300' },
  ];
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {tiles.map((tile) => (
          <Card key={tile.label} className="p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{tile.label}</p>
            <p className={`mt-1 font-display text-xl font-bold tabular-nums ${tile.tone}`}>{money(tile.value)}</p>
            <p className="mt-0.5 text-xs text-slate-500">{tile.note}</p>
          </Card>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {num(c.compared_periods)} of {num(c.periods)} periods compared: {num(c.matched_periods)} match
        {c.mismatched_periods > 0 && <span className="text-rose-300">, {num(c.mismatched_periods)} differ</span>}
        {c.open_periods > 0 && `, ${num(c.open_periods)} still running`}.
      </p>
    </div>
  );
}

function Periods({ periods, cycleLabel }) {
  const [onlyIssues, setOnlyIssues] = useState(false);
  const issues = periods.filter((p) => p.status === 'difference' || p.status === 'not_generated');
  const rows = (onlyIssues ? issues : periods).map((p) => ({ ...p, id: p.period_start }));
  // Partial periods compare a slice with a whole period's ledger, so the
  // footer adds up the compared ones only.
  const foot = (fn) => (_, all) => money(all.filter((p) => !p.partial).reduce((t, p) => t + fn(p), 0));
  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-white">Commission periods</h3>
          <p className="text-xs text-slate-500">{cycleLabel}. Each period is calculated on its own and compared with its ledger entries.</p>
        </div>
        {issues.length > 0 && (
          <Button size="sm" variant={onlyIssues ? 'primary' : 'secondary'} onClick={() => setOnlyIssues((v) => !v)}>
            {onlyIssues ? 'Show all periods' : `Show only the ${issues.length} with a difference`}
          </Button>
        )}
      </div>
      <DataTable
        compact
        serialNumber={false}
        noun="period"
        pageSize={15}
        footerLabel="Compared periods"
        emptyMessage="No periods with a difference"
        columns={[
          { key: 'period_start', label: 'Period', render: (p) => (
            <div className="whitespace-nowrap">
              <p className="text-white">{span(p.period_start, p.period_end)}</p>
              {p.partial && <p className="text-xs text-slate-500">In range: {span(p.from, p.to)}</p>}
            </div>
          ) },
          { key: 'status', label: 'Status', render: (p) => <StatusChip status={p.status} /> },
          { key: 'players', label: 'Active players', align: 'right', render: (p) => <span className="tabular-nums">{num(p.players)}</span> },
          { key: 'ggr', label: 'GGR', align: 'right', render: (p) => <Amount value={p.ggr} />, footer: foot((p) => p.ggr) },
          { key: 'deductions', label: 'Bonus + fees + costs', align: 'right', render: (p) => <Amount value={p.bonus + p.provider_fees + p.payment_costs} />, footer: foot((p) => p.bonus + p.provider_fees + p.payment_costs) },
          { key: 'ngr', label: 'NGR', align: 'right', render: (p) => <Amount value={p.ngr} strong />, footer: foot((p) => p.ngr) },
          { key: 'calculated', label: 'Calculated', align: 'right', render: (p) => <Amount value={p.calculated} strong tone="text-emerald-400" />, footer: foot((p) => p.calculated) },
          { key: 'generated', label: 'Generated', align: 'right', render: (p) => <Amount value={p.generated} strong />, footer: foot((p) => p.generated) },
          { key: 'pending', label: 'Pending', align: 'right', render: (p) => <Amount value={p.pending} /> },
          { key: 'approved', label: 'Approved', align: 'right', render: (p) => <Amount value={p.approved} /> },
          { key: 'paid', label: 'Paid', align: 'right', render: (p) => <Amount value={p.paid} /> },
          { key: 'difference', label: 'Difference', align: 'right', render: (p) => (
            p.partial ? <span className="text-slate-600">—</span> : (
              <Amount value={p.difference} strong tone={isZero(p.difference) ? 'text-slate-500' : 'text-rose-400'} />
            )
          ), footer: foot((p) => p.difference) },
          { key: 'notes', label: 'Notes', render: (p) => (
            p.notes.length ? <p className="max-w-xs text-xs text-slate-400">{p.notes.join(' ')}</p> : <span className="text-slate-600">—</span>
          ) },
        ]}
        rows={rows}
      />
    </Card>
  );
}

const PLAYER_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'With activity' },
  { key: 'counted', label: 'Counted' },
  { key: 'not_counted', label: 'Not counted' },
];

function Players({ players, legacy, basisLabel }) {
  const [filter, setFilter] = useState('all');
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);

  const openProfile = async (userId) => {
    setProfileLoading(true);
    setProfile({ id: userId });
    try {
      setProfile(await adminApi(`/api/v1/admin/users/${userId}`));
    } catch (e) {
      toast.error(e.message);
      setProfile(null);
    } finally {
      setProfileLoading(false);
    }
  };
  const rows = useMemo(() => {
    const keep = {
      all: () => true,
      active: (p) => p.active,
      counted: (p) => p.counted,
      not_counted: (p) => !p.counted,
    }[filter];
    return players.filter(keep).map((p) => ({ ...p, id: p.user_id }));
  }, [players, filter]);

  // Totals add up the counted players on screen; the others earn nothing.
  const total = (key) => (_, all) => money(sum(all.filter((p) => p.counted), key));

  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 font-semibold text-white">
            <Users className="h-4 w-4 text-indigo-400" /> Players ({num(players.length)})
          </h3>
          <p className="text-xs text-slate-500">
            Every player assigned to the affiliate during the range, counted only for the time they were assigned.
            Totals add up the counted players.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PLAYER_FILTERS.map((f) => (
            <Button key={f.key} size="sm" variant={filter === f.key ? 'primary' : 'ghost'} onClick={() => setFilter(f.key)}>
              {f.label}
            </Button>
          ))}
        </div>
      </div>
      <DataTable
        compact
        searchable
        searchKeys={['username', 'full_name', 'user_id']}
        searchPlaceholder="Search by username, name or User ID…"
        noun="player"
        pageSize={25}
        emptyIcon={Users}
        emptyMessage="No players"
        footerLabel="Total (counted)"
        columns={[
          { key: 'username', label: 'Player', render: (p) => (
            <div className="min-w-[10rem] leading-tight">
              <button
                type="button"
                onClick={() => openProfile(p.user_id)}
                className="text-left font-semibold text-white hover:text-indigo-300"
              >
                {p.username || `#${p.user_id}`}
              </button>
              <p className="font-mono text-[11px] text-slate-500">ID {p.user_id}{p.full_name ? ` · ${p.full_name}` : ''}</p>
              {p.note && <p className={`text-[11px] ${p.counted ? 'text-slate-400' : 'text-amber-400'}`}>{p.note}</p>}
              {p.partial && <p className="text-[11px] text-slate-400">Assigned for part of the range</p>}
              {!p.current && <p className="text-[11px] text-slate-400">No longer with this affiliate</p>}
            </div>
          ) },
          { key: 'signup_date', label: 'Signup', render: (p) => <span className="whitespace-nowrap text-slate-300">{p.signup_date ? fmtDateOnly(p.signup_date) : '—'}</span> },
          { key: 'deposits', label: 'Deposits', align: 'right', render: (p) => <Amount value={p.deposits} />, footer: total('deposits') },
          { key: 'withdrawals', label: 'Withdrawals', align: 'right', render: (p) => <Amount value={p.withdrawals} />, footer: total('withdrawals') },
          { key: 'stakes', label: 'Stakes', align: 'right', render: (p) => <Amount value={p.stakes} />, footer: total('stakes') },
          { key: 'wins', label: 'Winnings', align: 'right', render: (p) => <Amount value={p.wins} />, footer: total('wins') },
          { key: 'ggr', label: 'GGR', align: 'right', render: (p) => <Amount value={p.ggr} />, footer: total('ggr') },
          { key: 'bonus', label: 'Bonus', align: 'right', render: (p) => <Amount value={p.bonus} />, footer: total('bonus') },
          { key: 'provider_fee', label: 'Provider fees', align: 'right', render: (p) => <Amount value={p.provider_fee} />, footer: total('provider_fee') },
          { key: 'payment_cost', label: 'Payment costs', align: 'right', render: (p) => <Amount value={p.payment_cost} />, footer: total('payment_cost') },
          { key: 'ngr', label: 'NGR', align: 'right', render: (p) => <Amount value={p.ngr} strong />, footer: total('ngr') },
          ...(legacy ? [{ key: 'base', label: `Base (${basisLabel})`, align: 'right', render: (p) => <Amount value={p.base} />, footer: total('base') }] : []),
          { key: 'commission', label: 'Commission', align: 'right', render: (p) => (
            p.counted ? <Amount value={p.commission} strong tone="text-emerald-400" /> : <span className="text-slate-600">—</span>
          ), footer: total('commission') },
        ]}
        rows={rows}
      />
      <p className="mt-2 text-xs text-slate-500">
        A player&apos;s commission is their share of each period&apos;s commission, split across the players with positive
        NGR in that period, so losing players lower the commission without going below zero themselves.
      </p>

      <PlayerProfileModal
        open={!!profile}
        detail={profile}
        loading={profileLoading}
        onClose={() => setProfile(null)}
      />
    </Card>
  );
}

function Providers({ providers }) {
  return (
    <Card className="p-4">
      <h3 className="mb-1 font-semibold text-white">Provider fees</h3>
      <p className="mb-3 text-xs text-slate-500">GGR of the counted players per game provider, and the fee charged on it.</p>
      <DataTable
        compact
        paginate={false}
        serialNumber={false}
        noun="provider"
        columns={[
          { key: 'name', label: 'Provider', render: (p) => <span className="text-slate-200">{p.name}</span> },
          { key: 'ggr', label: 'GGR', align: 'right', render: (p) => <Amount value={p.ggr} />, footer: (_, all) => money(sum(all, 'ggr')) },
          { key: 'rate', label: 'Fee rate', align: 'right', render: (p) => <span className="tabular-nums">{num(p.rate)}%</span> },
          { key: 'fee', label: 'Fees charged', align: 'right', render: (p) => <Amount value={p.fee} strong />, footer: (_, all) => money(sum(all, 'fee')) },
        ]}
        rows={providers.map((p) => ({ ...p, id: p.provider_id ?? 'none' }))}
      />
    </Card>
  );
}
