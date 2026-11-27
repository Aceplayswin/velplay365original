'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Users, Eye, Trash2, PlayCircle, KeyRound } from 'lucide-react';
import {
  AdminShell,
  DataTable,
  Button,
  Modal,
  Field,
  Input,
  ErrorState,
  confirmDialog,
  toast,
  inr,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { AFFILIATE_COLUMNS } from './_components/affiliateColumns';
import { useDateRange } from './managers/_components/dateRange';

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
    ...AFFILIATE_COLUMNS,
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          <Button variant="secondary" size="sm" icon={Eye} onClick={() => router.push(`/affiliates/${r.id}`)}>
            View
          </Button>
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
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 p-2">
        {dates.bar}
      </div>
      <p className="mb-2 text-xs text-slate-400">
        Figures for {dates.label}
        {dates.range.from ? ' · pending commission is a running balance, so it is not shown for a date range' : ''}
      </p>
      <DataTable
        columns={columns}
        rows={items}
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
