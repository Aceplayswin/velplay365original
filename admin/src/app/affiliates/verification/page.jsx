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
  AlertTriangle, Calculator, CalendarRange, CheckCircle2, Download, FileSpreadsheet, Info, Loader2, Scale, Search, Users,
} from 'lucide-react';
import { adminApi, adminDownload, isDemoMode } from '@/services/adminApi';
import { canDo } from '@/components/admin/access';
import PlayerProfileModal from '@/components/admin/PlayerProfileModal';
import { MiniGrid, Panel, PeriodSelect, SummaryStrip, TabEmpty } from '@/components/admin/DetailUI';
import {
  AdminShell,
  Button,
  DataTable,
  DateRangeInput,
  ErrorState,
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

  const selected = affiliates.find((a) => String(a.id) === String(draft.affiliateId));

  return (
    <AdminShell
      title="Commission Verification"
      subtitle="Recalculate an affiliate's commission from player activity and compare it with what was generated"
    >
      {demo ? (
        <TabEmpty icon={Scale} title="Affiliates are only in the live data" hint="Switch to Live to verify affiliate commission." />
      ) : (
        <div className="space-y-3 sm:space-y-4">
          {/* One-row toolbar: affiliate · presets · range · Verify */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              verify();
            }}
            className="flex min-w-0 flex-col gap-2 rounded-xl border border-slate-800 bg-slate-900 p-2 xl:flex-row xl:items-center"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-700 text-xs font-bold uppercase text-white">
                {selected ? initialsOf(selected.name) : <Users className="h-4 w-4" />}
              </span>
              <Select value={draft.affiliateId} onChange={setField('affiliateId')} aria-label="Affiliate" className="min-w-0 flex-1">
                <option value="">Choose an affiliate…</option>
                {affiliates.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                    {a.code ? ` (${a.code})` : ''}
                    {a.status && a.status !== 'approved' ? ` · ${a.status}` : ''}
                  </option>
                ))}
              </Select>
            </div>
            <PeriodSelect
              options={PRESETS.map((p) => ({ label: p.label, ...p.range(today) }))}
              from={draft.from}
              to={draft.to}
              onChange={(r) => setDraft((d) => ({ ...d, ...r }))}
            />
            <DateRangeInput
              label="Range"
              from={draft.from}
              to={draft.to}
              max={today}
              fromMax={draft.to || today}
              toMin={draft.from || undefined}
              onFromChange={setField('from')}
              onToChange={setField('to')}
            />
            <Button type="submit" icon={Search} busy={loading} className="h-[42px] w-full justify-center xl:w-auto">Verify</Button>
          </form>

          {!applied ? (
            <TabEmpty icon={Scale} title="Choose an affiliate and a date range" />
          ) : result.error ? (
            <ErrorState message={result.error} onRetry={result.reload} />
          ) : !report || stale ? (
            <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900 p-6 text-sm text-slate-400 sm:p-8">
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-indigo-400" />
              <span className="min-w-0">Recalculating {span(applied.from, applied.to)} from player activity…</span>
            </div>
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

const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';

// Panel header stacks (title over chips) on phones so the chips never squeeze the title.
const STACK_HEAD = '[&>div:first-child]:flex-col [&>div:first-child]:items-stretch sm:[&>div:first-child]:flex-row sm:[&>div:first-child]:items-center';

/** Small status chips with counts (Periods / Players filters). */
function Chips({ items, value, onChange }) {
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:justify-end">
      {items.map((f) => (
        <button
          key={f.key}
          type="button"
          onClick={() => onChange(f.key)}
          className={`inline-flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold ring-1 ring-inset transition ${
            value === f.key
              ? 'bg-indigo-600 text-white ring-indigo-500'
              : 'bg-slate-950 text-slate-400 ring-slate-700 hover:text-slate-200'
          }`}
        >
          {f.label}
          <span className={`tabular-nums ${value === f.key ? 'text-indigo-200' : 'text-slate-500'}`}>{num(f.count)}</span>
        </button>
      ))}
    </div>
  );
}

function Report({ report, loading, canExport, exporting, onExport, onWholePeriods }) {
  const { affiliate: a, totals: t, commission: c, range } = report;
  const legacy = a.basis !== 'ngr';

  return (
    <div className={`space-y-3 transition-opacity sm:space-y-4 ${loading ? 'opacity-60' : ''}`}>
      {/* Who and what */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
        <div className="flex flex-col gap-3 bg-gradient-to-r from-indigo-600/15 via-violet-600/5 to-transparent p-4 sm:flex-row sm:items-center sm:p-5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-700 text-sm font-bold uppercase text-white shadow-lg shadow-indigo-900/40">
              {initialsOf(a.name)}
            </span>
            <div className="min-w-0">
              <Link href={`/affiliates/${a.id}`} className="block truncate font-display text-lg font-bold text-white hover:text-indigo-300">
                {a.name}
              </Link>
              <p className="truncate font-mono text-xs text-slate-500">{a.code} · ID {a.id}</p>
            </div>
          </div>
          {canExport && (
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Button icon={FileSpreadsheet} variant="secondary" busy={exporting === 'xlsx'} onClick={() => onExport('xlsx')}>
                Export XLSX
              </Button>
              <Button icon={Download} variant="secondary" busy={exporting === 'csv'} onClick={() => onExport('csv')}>
                Players CSV
              </Button>
            </div>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-px border-t border-slate-800 bg-slate-800 sm:grid-cols-3 xl:grid-cols-5">
          {[
            ['Range', `${span(range.from, range.to)} · ${num(range.days)}d`],
            ['Deal', a.commission_type_label],
            ['Commission %', `${num(a.rate)}%`],
            ['Commission period', a.cycle_label],
            ['Basis', a.basis_label],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0 bg-slate-900 px-4 py-2.5 last:col-span-2 sm:last:col-span-1">
              <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
              <dd className="mt-0.5 break-words text-sm font-medium text-slate-200">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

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
          partly inside this range and left out of the comparison.{' '}
          <button type="button" onClick={onWholePeriods} className="font-semibold text-amber-200 underline underline-offset-2 hover:text-white">
            Use whole periods ({span(report.whole_periods.from, report.whole_periods.to)})
          </button>
        </Notice>
      )}

      <Comparison c={c} />

      {/* NGR working and where the generated money stands: equal-height pair */}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Panel title="NGR calculation, all players" icon={Calculator}>
          <p className="mb-3 break-words rounded-lg bg-indigo-500/10 px-3 py-2 font-mono text-[11px] text-indigo-300 ring-1 ring-inset ring-indigo-500/20">
            {report.formula}
          </p>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm">
            <CalcRow label="Total stakes" value={t.stakes} />
            <CalcRow label="− Total winnings" value={t.wins} />
            <CalcRow label="= GGR" value={t.ggr} strong rule />
            <CalcRow label="− Bonuses" value={t.bonus} />
            <CalcRow label="− Provider fees" value={t.provider_fee} />
            <CalcRow
              label="− Payment costs"
              value={t.payment_cost}
              hint={`${num(report.fee_rates.deposit)}% of ${money(t.deposits)} deposits · ${num(report.fee_rates.withdrawal)}% of ${money(t.withdrawals)} withdrawals`}
            />
            <CalcRow label="= NGR" value={t.ngr} strong rule />
            {legacy && <CalcRow label={`Commission base (${a.basis_label})`} value={t.base} strong />}
            <dt className="text-slate-400">× Commission %</dt>
            <dd className="text-right tabular-nums text-slate-200">{num(a.rate)}%</dd>
            <CalcRow label="= Calculated commission" value={c.calculated} strong rule tone="text-emerald-400" />
          </dl>
          <div className="mt-auto flex flex-wrap gap-1.5 pt-4 text-[11px]">
            <span className="rounded-full bg-slate-800 px-2.5 py-1 text-slate-300">{num(t.players)} players counted</span>
            <span className="rounded-full bg-slate-800 px-2.5 py-1 text-slate-300">{num(t.active_players)} with activity</span>
            {t.not_counted > 0 && (
              <span className="rounded-full bg-amber-500/10 px-2.5 py-1 text-amber-300">{num(t.not_counted)} not counted</span>
            )}
            {!isZero(t.single_period_commission - c.calculated) && (
              <span className="rounded-full bg-slate-800 px-2.5 py-1 text-slate-400">As one period: {money(t.single_period_commission)}</span>
            )}
          </div>
        </Panel>

        <Panel title="Generated commission (compared periods)" icon={Scale}>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5 text-sm">
            <CalcRow label="Pending" value={c.pending} />
            <CalcRow label="Approved" value={c.approved} />
            <CalcRow label="Paid" value={c.paid} />
            {!isZero(c.rejected) && <CalcRow label="Rejected" value={c.rejected} />}
            {!isZero(c.clawed_back) && <CalcRow label="Clawed back" value={c.clawed_back} />}
            {(a.has_parent || !isZero(c.sponsor_cuts)) && <CalcRow label="Sponsor cuts (to the parent)" value={c.sponsor_cuts} />}
            <CalcRow label="= Generated" value={c.generated_compared} strong rule />
          </dl>

          {report.other_entries.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Other commission in the range (not recalculated)
              </p>
              <div className="space-y-2">
                {report.other_entries.map((o) => (
                  <div key={o.entry_type} className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <p className="min-w-0 truncate text-sm text-slate-200">
                        {o.label} <span className="text-xs text-slate-500">({num(o.entries)})</span>
                      </p>
                      <Amount value={o.generated} strong />
                    </div>
                    <MiniGrid
                      cols="grid-cols-3"
                      items={[
                        ['Pending', money(o.pending)],
                        ['Approved', money(o.approved)],
                        ['Paid', money(o.paid)],
                      ]}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>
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
      <p className="min-w-0 break-words">{children}</p>
    </div>
  );
}

function CalcRow({ label, value, strong, rule, hint, tone }) {
  const negative = Number(value || 0) < 0;
  const border = rule ? 'border-t border-slate-800 pt-1.5' : '';
  return (
    <>
      <dt className={`min-w-0 ${border} ${strong ? 'font-semibold text-white' : 'text-slate-400'}`}>
        {label}
        {hint && <span className="block break-words text-[11px] font-normal text-slate-500">{hint}</span>}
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
  const cells = [
    { label: 'Calculated', value: money(c.calculated_compared) },
    { label: 'Generated', value: money(c.generated_compared) },
    { label: 'Difference', value: money(difference), tone: settled ? 'text-emerald-400' : 'text-rose-400' },
    { label: 'Pending', value: money(c.pending), tone: 'text-amber-300' },
    { label: 'Approved', value: money(c.approved), tone: 'text-sky-300' },
    { label: 'Paid', value: money(c.paid), tone: 'text-emerald-300' },
  ];
  const Icon = settled ? CheckCircle2 : AlertTriangle;
  return (
    <div className="space-y-2">
      <div className={`flex flex-col gap-2 rounded-xl border px-4 py-3 sm:flex-row sm:items-center ${
        settled ? 'border-emerald-500/30 bg-emerald-500/[0.06]' : 'border-rose-500/30 bg-rose-500/[0.06]'
      }`}
      >
        <p className={`flex min-w-0 flex-1 items-center gap-2 font-semibold ${settled ? 'text-emerald-300' : 'text-rose-300'}`}>
          <Icon className="h-4 w-4 shrink-0" />
          {settled ? 'Generated matches calculated' : difference > 0 ? 'More generated than calculated' : 'Less generated than calculated'}
        </p>
        <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
          <span className="rounded-full bg-slate-800 px-2.5 py-1 text-slate-300">{num(c.compared_periods)} / {num(c.periods)} periods compared</span>
          <span className="rounded-full bg-emerald-500/10 px-2.5 py-1 text-emerald-300">{num(c.matched_periods)} match</span>
          {c.mismatched_periods > 0 && <span className="rounded-full bg-rose-500/10 px-2.5 py-1 text-rose-300">{num(c.mismatched_periods)} differ</span>}
          {c.open_periods > 0 && <span className="rounded-full bg-sky-500/10 px-2.5 py-1 text-sky-300">{num(c.open_periods)} running</span>}
        </div>
      </div>
      <SummaryStrip cells={cells} cols="sm:grid-cols-3 xl:grid-cols-6" />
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

  const mobileCard = (p) => (
    <div className="min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-white">{span(p.period_start, p.period_end)}</p>
          {p.partial && <p className="text-xs text-slate-500">In range: {span(p.from, p.to)}</p>}
        </div>
        <StatusChip status={p.status} />
      </div>
      <MiniGrid
        items={[
          ['NGR', money(p.ngr)],
          ['Calculated', money(p.calculated)],
          ['Generated', money(p.generated)],
          ['Difference', p.partial ? '—' : money(p.difference)],
          ['GGR', money(p.ggr)],
          ['Active players', num(p.players)],
        ]}
      />
      <p className="mt-2 break-words text-[11px] text-slate-500">
        Pending {money(p.pending)} · Approved {money(p.approved)} · Paid {money(p.paid)}
      </p>
      {p.notes.length > 0 && <p className="mt-1 break-words text-[11px] text-slate-400">{p.notes.join(' ')}</p>}
    </div>
  );

  return (
    <Panel
      title={`Commission periods · ${cycleLabel}`}
      icon={CalendarRange}
      className={STACK_HEAD}
      action={issues.length > 0 && (
        <Chips
          value={onlyIssues ? 'issues' : 'all'}
          onChange={(k) => setOnlyIssues(k === 'issues')}
          items={[
            { key: 'all', label: 'All', count: periods.length },
            { key: 'issues', label: 'Difference', count: issues.length },
          ]}
        />
      )}
    >
      <DataTable
        compact
        embedded
        serialNumber={false}
        noun="period"
        pageSize={15}
        footerLabel="Compared periods"
        emptyMessage="No periods with a difference"
        mobileCard={mobileCard}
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
    </Panel>
  );
}

const PLAYER_FILTERS = [
  { key: 'all', label: 'All', keep: () => true },
  { key: 'active', label: 'With activity', keep: (p) => p.active },
  { key: 'counted', label: 'Counted', keep: (p) => p.counted },
  { key: 'not_counted', label: 'Not counted', keep: (p) => !p.counted },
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
    const keep = PLAYER_FILTERS.find((f) => f.key === filter).keep;
    return players.filter(keep).map((p) => ({ ...p, id: p.user_id }));
  }, [players, filter]);

  // Totals add up the counted players on screen; the others earn nothing.
  const total = (key) => (_, all) => money(sum(all.filter((p) => p.counted), key));
  const counted = rows.filter((p) => p.counted);

  const playerNotes = (p) => (
    <>
      {p.note && <p className={`break-words text-[11px] ${p.counted ? 'text-slate-400' : 'text-amber-400'}`}>{p.note}</p>}
      {p.partial && <p className="text-[11px] text-slate-400">Assigned for part of the range</p>}
      {!p.current && <p className="text-[11px] text-slate-400">No longer with this affiliate</p>}
    </>
  );

  const mobileCard = (p) => (
    <div className="min-w-0">
      <div className="flex items-center gap-3">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold uppercase text-white ${
          p.counted ? 'bg-gradient-to-br from-indigo-500 to-violet-700' : 'bg-slate-700'
        }`}
        >
          {initialsOf(p.username || String(p.user_id))}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-white">{p.username || `#${p.user_id}`}</p>
          <p className="break-all font-mono text-[11px] text-slate-500">ID {p.user_id}{p.full_name ? ` · ${p.full_name}` : ''}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[9px] uppercase tracking-wider text-slate-500">Commission</p>
          {p.counted ? <Amount value={p.commission} strong tone="text-emerald-400" /> : <span className="text-slate-600">—</span>}
        </div>
      </div>
      <div className="mt-1 pl-12">{playerNotes(p)}</div>
      <MiniGrid
        cols="grid-cols-3"
        items={[
          ['Deposits', money(p.deposits)],
          ['Withdrawals', money(p.withdrawals)],
          ['GGR', money(p.ggr)],
          ['Bonus', money(p.bonus)],
          ['Fees + costs', money(Number(p.provider_fee || 0) + Number(p.payment_cost || 0))],
          ['NGR', money(p.ngr)],
        ]}
      />
    </div>
  );

  return (
    <Panel
      title={`Players (${num(players.length)})`}
      icon={Users}
      className={STACK_HEAD}
      action={(
        <Chips
          value={filter}
          onChange={setFilter}
          items={PLAYER_FILTERS.map((f) => ({ ...f, count: players.filter(f.keep).length }))}
        />
      )}
    >
      {/* Phones get cards, which have no totals row: show the counted totals here */}
      {counted.length > 0 && (
        <div className="mb-3 md:hidden">
          <MiniGrid
            cols="grid-cols-3"
            items={[
              ['Total deposits', money(sum(counted, 'deposits'))],
              ['Total NGR', money(sum(counted, 'ngr'))],
              ['Commission', money(sum(counted, 'commission'))],
            ]}
          />
        </div>
      )}
      <DataTable
        compact
        embedded
        searchable
        searchKeys={['username', 'full_name', 'user_id']}
        searchPlaceholder="Search by username, name or User ID…"
        noun="player"
        pageSize={25}
        emptyIcon={Users}
        emptyMessage="No players"
        footerLabel="Total (counted)"
        mobileCard={mobileCard}
        onRowClick={(p) => openProfile(p.user_id)}
        columns={[
          { key: 'username', label: 'Player', render: (p) => (
            <div className="min-w-[10rem] leading-tight">
              <p className="font-semibold text-white">{p.username || `#${p.user_id}`}</p>
              <p className="font-mono text-[11px] text-slate-500">ID {p.user_id}{p.full_name ? ` · ${p.full_name}` : ''}</p>
              {playerNotes(p)}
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

      <PlayerProfileModal
        open={!!profile}
        detail={profile}
        loading={profileLoading}
        onClose={() => setProfile(null)}
      />
    </Panel>
  );
}

function Providers({ providers }) {
  const rows = providers.map((p) => ({ ...p, id: p.provider_id ?? 'none' }));
  return (
    <Panel title="Provider fees" icon={Calculator}>
      <div className="mb-3 md:hidden">
        <MiniGrid
          items={[
            ['Total GGR', money(sum(rows, 'ggr'))],
            ['Total fees', money(sum(rows, 'fee'))],
          ]}
        />
      </div>
      <DataTable
        compact
        embedded
        paginate={false}
        serialNumber={false}
        noun="provider"
        mobileCard={(p) => (
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate font-semibold text-slate-200">{p.name}</p>
              <p className="text-[11px] text-slate-500">GGR {money(p.ggr)} · {num(p.rate)}%</p>
            </div>
            <Amount value={p.fee} strong />
          </div>
        )}
        columns={[
          { key: 'name', label: 'Provider', render: (p) => <span className="text-slate-200">{p.name}</span> },
          { key: 'ggr', label: 'GGR', align: 'right', render: (p) => <Amount value={p.ggr} />, footer: (_, all) => money(sum(all, 'ggr')) },
          { key: 'rate', label: 'Fee rate', align: 'right', render: (p) => <span className="tabular-nums">{num(p.rate)}%</span> },
          { key: 'fee', label: 'Fees charged', align: 'right', render: (p) => <Amount value={p.fee} strong />, footer: (_, all) => money(sum(all, 'fee')) },
        ]}
        rows={rows}
      />
    </Panel>
  );
}
