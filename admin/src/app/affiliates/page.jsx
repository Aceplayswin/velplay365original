'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Users, Trash2, PlayCircle, KeyRound } from 'lucide-react';
import {
  AdminShell,
  DataTable,
  Button,
  Modal,
  Field,
  Input,
  Select,
  ErrorState,
  confirmDialog,
  toast,
  inr,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { AFFILIATE_COLUMNS } from './_components/affiliateColumns';
import { useDateRange } from './managers/_components/dateRange';
import { StatusChips } from '@/components/admin/DetailUI';

export default function AffiliateListPage() {
  const router = useRouter();
  // Each row's figures cover this range. "All time" by default.
  const dates = useDateRange({ allowAllTime: true });
  const { data, loading, error, reload, setData } = useAdminData(
    `/api/v1/admin/affiliates${dates.query ? `?${dates.query}` : ''}`,
    [dates.query],
  );
  const [running, setRunning] = useState(false);
  const [passwordRow, setPasswordRow] = useState(null);
  const [password, setPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);

  const items = data?.records ?? [];

  // Toolbar filters (client-side) replacing the old column filter drawer:
  // status chips with counts + Tier and Plan selects.
  const [status, setStatus] = useState('all');
  const [tier, setTier] = useState('');
  const [plan, setPlan] = useState('');
  const narrowed = useMemo(
    () => items.filter((r) => (!tier || r.tier_label === tier) && (!plan || r.commission_type === plan)),
    [items, tier, plan],
  );
  const shown = useMemo(
    () => (status === 'all' ? narrowed : narrowed.filter((r) => r.status === status)),
    [narrowed, status],
  );
  const chipItems = [
    { key: 'all', label: 'All', count: narrowed.length },
    { key: 'approved', label: 'Approved', dot: 'bg-emerald-400', count: narrowed.filter((r) => r.status === 'approved').length },
    { key: 'suspended', label: 'Suspended', dot: 'bg-rose-400', count: narrowed.filter((r) => r.status === 'suspended').length },
  ];

  const openPassword = (row) => {
    setPassword('');
    setPasswordRow(row);
  };

  const submitPassword = async (e) => {
    e.preventDefault();
    if (!passwordRow) return;
    setPasswordBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliates/${passwordRow.id}/password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      toast.success('Password updated');
      setPasswordRow(null);
      setPassword('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPasswordBusy(false);
    }
  };

  const toggleStatus = async (row) => {
    const isSuspending = row.status === 'approved';
    const nextStatus = isSuspending ? 'suspended' : 'approved';

    const ok = await confirmDialog({
      title: `${isSuspending ? 'Suspend' : 'Reactivate'} affiliate?`,
      text: isSuspending
        ? `${row.name} will be signed out and their tracking links stop attributing new signups. `
          + 'Commission already earned is unaffected.'
        : `${row.name} regains access and their links start attributing again.`,
      confirmText: isSuspending ? 'Suspend' : 'Reactivate',
      danger: isSuspending,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/affiliates/${row.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: nextStatus }),
      });
      toast.success(`Affiliate ${isSuspending ? 'suspended' : 'reactivated'}`);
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

  const deleteAffiliate = async (row) => {
    const ok = await confirmDialog({
      title: 'Delete affiliate?',
      text: `This permanently removes ${row.name} along with their links, referrals `
        + 'and ledger. It is refused while they are owed unpaid commission.',
      confirmText: 'Delete permanently',
      danger: true,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/affiliates/${row.id}`, { method: 'DELETE' });
      toast.success('Affiliate deleted');
      reload();
    } catch (e) {
      // The API refuses while commission is outstanding and says so.
      toast.error(e.message);
    }
  };

  /** Same entry point as the nightly command, so the two cannot diverge. */
  const runCommissions = async () => {
    const ok = await confirmDialog({
      title: 'Run commissions now?',
      text: 'Calculates yesterday\'s commission for every approved affiliate. '
        + 'Safe to run more than once — entries already approved or paid are never rewritten.',
      confirmText: 'Run now',
    });
    if (!ok) return;

    setRunning(true);
    try {
      const result = await adminApi('/api/v1/admin/affiliates/commissions/run', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      toast.success(
        `${result.entries_written} entries written, ${result.entries_skipped} skipped, `
        + `${inr(result.total_amount)} total`,
      );
      reload();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setRunning(false);
    }
  };

  const columns = [
    // Column `filter`s dropped: filtering lives in the toolbar now.
    ...AFFILIATE_COLUMNS.map(({ filter: _filter, filterOptions: _opts, ...col }) => col),
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          <Button variant="ghost" size="sm" icon={KeyRound} onClick={() => openPassword(r)} title="Change password">
            Password
          </Button>
          <Button variant="ghost" size="sm" onClick={() => toggleStatus(r)}>
            {r.status === 'approved' ? 'Suspend' : 'Reactivate'}
          </Button>
          <Button variant="ghost" size="sm" icon={Trash2} onClick={() => deleteAffiliate(r)} className="text-slate-400 hover:text-rose-400" />
        </div>
      ),
    },
  ];

  // Phone layout: one card per affiliate, built from the table's own column
  // renders so both views always show the same figures.
  const byKey = Object.fromEntries(columns.map((c) => [c.key, c]));
  const cell = (key, row) => byKey[key]?.render?.(row) ?? row[key] ?? '—';
  const CARD_FIGURES = [
    'clicks', 'signups', 'ftds', 'conversion_rate', 'total_deposits',
    'total_withdrawals', 'total_bonus', 'total_stake', 'total_win_loss',
  ].filter((k) => byKey[k]);
  const mobileCard = (r) => (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">{cell('name', r)}</div>
        <div className="shrink-0">{cell('status', r)}</div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
        {byKey.tier_label && cell('tier_label', r)}
        {byKey.commission_type && cell('commission_type', r)}
        {byKey.joined_at && <span className="ml-auto text-[11px] text-slate-500">Joined {cell('joined_at', r)}</span>}
      </div>

      {/* Headline: what the affiliate has earned */}
      {byKey.total_earnings && (
        <div className="mt-2.5 flex items-center justify-between gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Commission</span>
          <div className="text-right text-sm">{cell('total_earnings', r)}</div>
        </div>
      )}

      <dl className="mt-2 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800">
        {CARD_FIGURES.map((k) => (
          <div key={k} className="min-w-0 bg-slate-950 px-2 py-1.5">
            <dt className="truncate text-[9px] uppercase tracking-wider text-slate-500">{byKey[k].label}</dt>
            <dd className="truncate text-xs font-semibold tabular-nums text-slate-200">{cell(k, r)}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-3 [&>div]:grid [&>div]:grid-cols-[1fr_1fr_auto] [&>div]:gap-1.5 [&_button]:justify-center">
        {cell('actions', r)}
      </div>
    </>
  );

  if (error) {
    return (
      <AdminShell title="Affiliates" subtitle="Partner accounts">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  return (
    <AdminShell
      title="Affiliates"
      subtitle={`${data?.summary?.active ?? 0} active · ${inr(data?.summary?.total_earnings ?? 0)} lifetime commission`}
      actions={
        <Button icon={PlayCircle} busy={running} onClick={runCommissions}>
          Run commissions now
        </Button>
      }
    >
      {dates.range.from && (
        <p className="mb-2 text-xs text-slate-400">
          Pending commission is a running balance, so it is not shown for a date range
        </p>
      )}
      <DataTable
        stickyHeader
        toolbar={
          <>
            <StatusChips items={chipItems} value={status} onChange={setStatus} />
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Select aria-label="Tier" value={tier} onChange={(e) => setTier(e.target.value)} className="sm:w-40 sm:flex-none">
                <option value="">All tiers</option>
                {['Bronze', 'Silver', 'Gold', 'Platinum'].map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </Select>
              <Select aria-label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)} className="sm:w-40 sm:flex-none">
                <option value="">All plans</option>
                <option value="revenue_share">Revenue Share</option>
                <option value="cpa">CPA</option>
                <option value="hybrid">Hybrid</option>
              </Select>
            </div>
            {dates.bar}
          </>
        }
        columns={columns}
        onRowClick={(r) => router.push(`/affiliates/${r.id}`)}
        rows={shown}
        mobileCard={mobileCard}
        loading={loading}
        searchable
        searchKeys={['name', 'company', 'email']}
        searchPlaceholder="Search by name, company, email…"
        noun="affiliate"
        pageSize={15}
        emptyIcon={Users}
        emptyMessage="No affiliates yet"
        emptyHint="Approved applications will appear here."
      />

      <Modal
        open={!!passwordRow}
        onClose={() => { setPasswordRow(null); setPassword(''); }}
        title="Change password"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setPasswordRow(null); setPassword(''); }}>
              Cancel
            </Button>
            <Button form="affiliate-list-password-form" type="submit" busy={passwordBusy}>
              Save password
            </Button>
          </>
        }
      >
        <form id="affiliate-list-password-form" onSubmit={submitPassword} className="space-y-4">
          <p className="text-sm text-slate-400">
            Set a new password for{' '}
            <span className="font-semibold text-white">{passwordRow?.name}</span>.
            They will use it the next time they sign in to the affiliate portal.
          </p>
          <Field label="New password">
            <Input
              type="text"
              required
              minLength={8}
              autoFocus
              placeholder="At least 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
        </form>
      </Modal>
    </AdminShell>
  );
}
