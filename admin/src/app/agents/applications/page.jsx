'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Inbox, Check, X, Info, Building2, Mail, MapPin, Network, Wallet } from 'lucide-react';
import {
  AdminShell,
  DataTable,
  StatusBadge,
  Button,
  Modal,
  Field,
  Input,
  Select,
  Textarea,
  DateRangeInput,
  ErrorState,
  toast,
  fmtDate,
  inr,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';
import { useNotificationRefresh } from '@/services/adminNotifications';
import { MiniGrid, StatusChips, SummaryStrip } from '@/components/admin/DetailUI';

const num = (n) => Number(n || 0).toLocaleString('en-IN');
const initialsOf = (name = '') => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('') || '?';
const STATUS_ORDER = ['pending', 'info_requested', 'rejected'];
const STATUS_LABEL = { pending: 'Pending', info_requested: 'Info requested', rejected: 'Rejected' };
const isOpen = (r) => r.status === 'pending' || r.status === 'info_requested';

/** Modal footer: equal-width buttons on phones, right-aligned from sm up. */
function FooterButtons({ children }) {
  return <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:justify-end">{children}</div>;
}

/** Who the decision is about — shown at the top of every modal. */
function ApplicantBox({ row, children }) {
  if (!row) return null;
  return (
    <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/60">
      <div className="flex items-center gap-3 p-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-700 text-xs font-bold uppercase text-white">
          {initialsOf(row.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-white">{row.name}</p>
          <p className="truncate text-xs text-slate-500">{row.username}{row.company ? ` · ${row.company}` : ''}</p>
        </div>
        <StatusBadge status={row.status} />
      </div>
      {row.email && <p className="break-all border-t border-slate-800 px-3 py-2 text-xs text-slate-400">{row.email}</p>}
      {children}
    </div>
  );
}

export default function AgentApplicationsPage() {
  const { data, loading, error, reload } = useAdminData(
    '/api/v1/admin/agents/applications',
    [],
  );
  // A new application lands in the list without the operator refreshing.
  useNotificationRefresh('agent_application', () => reload({ silent: true }));
  const { data: settings } = useAdminData('/api/v1/admin/agents/settings', []);
  // Every live account, so approval can place the applicant anywhere in the
  // tree rather than only under the upline code they happened to type.
  const { data: agents } = useAdminData('/api/v1/admin/agents?limit=500', []);

  const [approveRow, setApproveRow] = useState(null);
  const [terms, setTerms] = useState(null);
  const [rejectRow, setRejectRow] = useState(null);
  const [rejectReason, setRejectReason] = useState('');
  const [infoRow, setInfoRow] = useState(null);
  const [infoMessage, setInfoMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');

  const items = data?.records ?? [];
  const levels = data?.levels ?? [];
  const parents = agents?.records ?? [];

  /**
   * Approval is the moment the account's position and terms are actually
   * decided, so it opens a form rather than a yes/no confirm. Defaults come
   * from the programme settings, and the upline defaults to whichever agent the
   * applicant's code resolved to.
   */
  const openApprove = (row) => {
    setApproveRow(row);
    setTerms({
      parentAgentId: row.parent_agent_id ?? '',
      level: settings?.default_level ?? 'agent',
      partnership: settings?.default_partnership ?? 25,
      commissionRate: settings?.default_commission_rate ?? 2,
      credit: settings?.default_opening_credit ?? 0,
    });
  };

  const submitApprove = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(
        `/api/v1/admin/agents/applications/${approveRow.id}/approve`,
        { method: 'POST', body: JSON.stringify(terms) },
      );
      toast.success(`${approveRow.name} approved`);
      setApproveRow(null);
      reload();
    } catch (err) {
      // The API refuses a level that does not sit below the chosen parent, and
      // an opening credit the parent cannot cover.
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitReject = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(
        `/api/v1/admin/agents/applications/${rejectRow.id}/reject`,
        { method: 'POST', body: JSON.stringify({ reason: rejectReason }) },
      );
      toast.success('Application rejected');
      setRejectRow(null);
      setRejectReason('');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitRequestInfo = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(
        `/api/v1/admin/agents/applications/${infoRow.id}/request-info`,
        { method: 'POST', body: JSON.stringify({ message: infoMessage }) },
      );
      toast.success('Information requested');
      setInfoRow(null);
      setInfoMessage('');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  // The parent decides which levels are legal, because an account may only ever
  // sit strictly below its upline. A root — no parent — may sit at any level.
  const selectedParent = parents.find(
    (p) => String(p.id) === String(terms?.parentAgentId),
  );
  const parentIndex = selectedParent
    ? levels.findIndex((l) => l.value === selectedParent.level)
    : -1;
  // An unrecognised parent level offers nothing rather than everything — the
  // server's `can_create_below` returns an empty list in exactly that case, and
  // a dropdown that offers what approval will refuse is worse than an empty one.
  const allowedLevels = selectedParent
    ? (parentIndex < 0 ? [] : levels.slice(parentIndex + 1))
    : levels;

  // ---- Filter bar (client-side; replaces the old Filters drawer) ----------
  // Applied date range narrows the list; status chips work on what is left.
  const [applied, setApplied] = useState({ from: '', to: '' });
  const narrowed = useMemo(() => items.filter((r) => {
    const d = String(r.applied_at || '').slice(0, 10);
    if (applied.from && (!d || d < applied.from)) return false;
    if (applied.to && (!d || d > applied.to)) return false;
    return true;
  }), [items, applied]);
  const counts = useMemo(
    () => narrowed.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {}),
    [narrowed],
  );
  const chipKeys = [...STATUS_ORDER, ...Object.keys(counts).filter((k) => !STATUS_ORDER.includes(k))];
  const chips = [{ key: 'all', label: 'All', count: narrowed.length }, ...chipKeys.map((k) => ({ key: k, label: STATUS_LABEL[k] || k.replace(/_/g, ' '), count: counts[k] || 0 }))];
  const rows = statusFilter === 'all' ? narrowed : narrowed.filter((r) => r.status === statusFilter);
  const direct = items.filter((r) => !r.parent_name).length;
  const unmatched = items.filter((r) => !r.parent_name && r.requested_parent_code).length;

  // Filter-bar standard: chips → date range.
  const toolbar = (
    <>
      <StatusChips items={chips} value={statusFilter} onChange={setStatusFilter} />
      <DateRangeInput
        label="Applied"
        from={applied.from}
        to={applied.to}
        fromMax={applied.to || undefined}
        toMin={applied.from || undefined}
        onFromChange={(e) => setApplied((v) => ({ ...v, from: e.target.value }))}
        onToChange={(e) => setApplied((v) => ({ ...v, to: e.target.value }))}
      />
    </>
  );

  // ---- Cells ----------------------------------------------------------------
  const ApplicantCell = ({ r }) => (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-indigo-500 to-violet-700 text-xs font-bold uppercase text-white">
        {initialsOf(r.name)}
      </span>
      <div className="min-w-0">
        <p className="truncate font-medium text-white">{r.name}</p>
        <p className="truncate text-xs text-slate-500">{r.username}{r.company ? ` · ${r.company}` : ''}</p>
      </div>
    </div>
  );

  const Upline = ({ r }) => (
    r.parent_name ? (
      r.parent_agent_id ? (
        <Link href={`/agents/${r.parent_agent_id}`} className="text-slate-300 hover:text-indigo-300 hover:underline">
          {r.parent_name}
        </Link>
      ) : (
        <span className="text-slate-300">{r.parent_name}</span>
      )
    ) : (
      // A code that resolved to nobody is kept verbatim so the reviewer can
      // tell a typo from a genuinely direct application.
      <div className="min-w-0">
        <span className="text-slate-500">Direct</span>
        {r.requested_parent_code && (
          <p className="break-all text-xs text-amber-400">
            typed “{r.requested_parent_code}” — no match
          </p>
        )}
      </div>
    )
  );

  const Actions = ({ r, full = false }) => (
    isOpen(r) ? (
      <div className={full ? 'grid grid-cols-3 gap-1.5' : 'flex justify-end gap-1.5'}>
        <Button variant="success" size="sm" icon={Check} className={full ? 'py-2' : ''} onClick={() => openApprove(r)}>
          Approve
        </Button>
        <Button variant="danger" size="sm" icon={X} className={full ? 'py-2' : ''} onClick={() => setRejectRow(r)}>
          Reject
        </Button>
        <Button variant={full ? 'secondary' : 'ghost'} size="sm" icon={Info} className={full ? 'py-2' : ''} onClick={() => setInfoRow(r)}>
          {full ? 'Info' : 'Request Info'}
        </Button>
      </div>
    ) : null
  );

  const columns = [
    { key: 'name', sticky: true, label: 'Applicant', render: (r) => <ApplicantCell r={r} /> },
    { key: 'email', label: 'Email', render: (r) => <span className="break-all text-slate-400">{r.email}</span> },
    { key: 'market_region', label: 'Market', render: (r) => <span className="text-slate-300">{r.market_region || '—'}</span> },
    { key: 'expected_volume', label: 'Volume', render: (r) => <span className="text-slate-400">{r.expected_volume || '—'}</span> },
    { key: 'parent_name', label: 'Requested upline', render: (r) => <Upline r={r} /> },
    { key: 'applied_at', label: 'Applied', render: (r) => <span className="whitespace-nowrap text-slate-400">{fmtDate(r.applied_at)}</span> },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
    { key: 'actions', label: '', render: (r) => <Actions r={r} /> },
  ];

  const mobileCard = (r) => (
    <div className="min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><ApplicantCell r={r} /></div>
        <StatusBadge status={r.status} />
      </div>
      {r.email && <p className="mt-2 break-all text-xs text-slate-400">{r.email}</p>}
      <MiniGrid
        items={[
          ['Market', r.market_region || '—'],
          ['Volume', r.expected_volume || '—'],
          ['Upline', r.parent_name || 'Direct'],
          ['Applied', fmtDate(r.applied_at)],
        ]}
      />
      {!r.parent_name && r.requested_parent_code && (
        <p className="mt-2 break-all text-[11px] text-amber-400">Typed “{r.requested_parent_code}” — no match</p>
      )}
      {r.notes && <p className="mt-2 line-clamp-2 break-words text-[11px] text-slate-500">“{r.notes}”</p>}
      {isOpen(r) && <div className="mt-3"><Actions r={r} full /></div>}
    </div>
  );

  if (error) {
    return (
      <AdminShell title="Agent Applications" subtitle="Applications to the agent programme">
        <ErrorState message={error} onRetry={reload} />
      </AdminShell>
    );
  }

  return (
    <AdminShell
      title="Agent Applications"
      subtitle={`${data?.summary?.pending ?? 0} pending review`}
    >
      <div className="space-y-3 sm:space-y-4">
        <SummaryStrip
          cols="sm:grid-cols-3 xl:grid-cols-6"
          cells={[
            { label: 'Pending', value: num(data?.summary?.pending ?? counts.pending), tone: 'text-amber-400' },
            { label: 'Info requested', value: num(counts.info_requested), tone: 'text-sky-300' },
            { label: 'Rejected', value: num(counts.rejected), tone: counts.rejected ? 'text-rose-400' : undefined },
            { label: 'Total', value: num(items.length) },
            { label: 'Direct (no upline)', value: num(direct), tone: 'text-indigo-300' },
            { label: 'Unmatched codes', value: num(unmatched), tone: unmatched ? 'text-amber-400' : undefined },
          ]}
        />

        <DataTable
          stickyHeader
          columns={columns}
          rows={rows}
          loading={loading}
          searchable
          searchKeys={['name', 'username', 'email', 'company', 'market_region']}
          searchPlaceholder="Search by name, username, email…"
          toolbar={toolbar}
          mobileCard={mobileCard}
          noun="application"
          pageSize={15}
          emptyIcon={Inbox}
          emptyMessage="No applications"
        />
      </div>

      <Modal
        open={!!approveRow}
        onClose={() => setApproveRow(null)}
        title="Approve application"
        footer={(
          <FooterButtons>
            <Button variant="secondary" onClick={() => setApproveRow(null)}>
              Cancel
            </Button>
            <Button variant="success" icon={Check} form="approve-form" type="submit" busy={busy}>
              Approve
            </Button>
          </FooterButtons>
        )}
      >
        <form id="approve-form" onSubmit={submitApprove} className="space-y-4">
          <ApplicantBox row={approveRow}>
            {approveRow?.notes && (
              <p className="break-words border-t border-slate-800 px-3 py-2 text-sm text-slate-300">
                <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Applicant&apos;s note</span>
                {approveRow.notes}
              </p>
            )}
          </ApplicantBox>

          {terms && (
            <>
              {/* Placement */}
              <div className="rounded-lg border border-slate-800 p-3">
                <p className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  <Network className="h-3.5 w-3.5 text-indigo-400" /> Placement
                </p>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
                  <Field label="Upline">
                    <Select
                      value={terms.parentAgentId}
                      onChange={(e) =>
                        // Changing the parent can invalidate the chosen level, so
                        // the level resets rather than being silently rejected on
                        // submit.
                        setTerms({ ...terms, parentAgentId: e.target.value, level: '' })
                      }
                    >
                      <option value="">None — open at the top of the tree</option>
                      {parents.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.level_label}) · {inr(p.available_credit)} free
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Level">
                    <Select
                      required
                      value={terms.level}
                      onChange={(e) => setTerms({ ...terms, level: e.target.value })}
                    >
                      <option value="">Choose a level…</option>
                      {allowedLevels.map((l) => (
                        <option key={l.value} value={l.value}>{l.label}</option>
                      ))}
                    </Select>
                  </Field>
                </div>
              </div>

              {/* Terms */}
              <div className="rounded-lg border border-slate-800 p-3">
                <p className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  <Wallet className="h-3.5 w-3.5 text-emerald-400" /> Terms
                </p>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <Field label="Opening credit (₹)" className="col-span-2 sm:col-span-1">
                    <Input
                      type="number"
                      min="0"
                      value={terms.credit}
                      onChange={(e) => setTerms({ ...terms, credit: e.target.value })}
                    />
                  </Field>
                  <Field label="Partnership (%)">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={terms.partnership}
                      onChange={(e) => setTerms({ ...terms, partnership: e.target.value })}
                    />
                  </Field>
                  <Field label="Commission (%)">
                    <Input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      value={terms.commissionRate}
                      onChange={(e) => setTerms({ ...terms, commissionRate: e.target.value })}
                    />
                  </Field>
                </div>
                <p className={`mt-3 break-words rounded-md px-2.5 py-1.5 text-[11px] ${
                  selectedParent ? 'bg-indigo-500/10 text-indigo-200' : 'bg-slate-800 text-slate-400'
                }`}
                >
                  {selectedParent
                    ? `Credit debited from ${selectedParent.name} · ${inr(selectedParent.available_credit)} free`
                    : 'Credit injected by the platform (root account)'}
                </p>
              </div>
            </>
          )}
        </form>
      </Modal>

      <Modal
        open={!!infoRow}
        onClose={() => setInfoRow(null)}
        title="Request more information"
        footer={(
          <FooterButtons>
            <Button variant="secondary" onClick={() => setInfoRow(null)}>
              Cancel
            </Button>
            <Button icon={Mail} form="info-form" type="submit" busy={busy}>
              Send request
            </Button>
          </FooterButtons>
        )}
      >
        <form id="info-form" onSubmit={submitRequestInfo} className="space-y-4">
          <ApplicantBox row={infoRow} />
          <Field label="What do you need from them?">
            <Textarea
              rows={4}
              required
              placeholder="e.g. Which markets do you already operate in?"
              value={infoMessage}
              onChange={(e) => setInfoMessage(e.target.value)}
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={!!rejectRow}
        onClose={() => setRejectRow(null)}
        title="Reject application"
        footer={(
          <FooterButtons>
            <Button variant="secondary" onClick={() => setRejectRow(null)}>
              Cancel
            </Button>
            <Button variant="danger" icon={X} form="reject-form" type="submit" busy={busy}>
              Reject
            </Button>
          </FooterButtons>
        )}
      >
        <form id="reject-form" onSubmit={submitReject} className="space-y-4">
          <ApplicantBox row={rejectRow}>
            {(rejectRow?.market_region || rejectRow?.company) && (
              <div className="flex flex-wrap gap-1.5 border-t border-slate-800 px-3 py-2 text-[11px] text-slate-400">
                {rejectRow?.company && <span className="inline-flex items-center gap-1"><Building2 className="h-3 w-3" />{rejectRow.company}</span>}
                {rejectRow?.market_region && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{rejectRow.market_region}</span>}
              </div>
            )}
          </ApplicantBox>
          {/* Required, and enforced server-side too: the applicant is shown
              this, and "rejected, no reason" generates a support ticket every
              time. */}
          <Field label="Rejection reason (shown to the applicant)">
            <Textarea
              rows={4}
              required
              placeholder="e.g. We are not opening accounts in this market yet."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
          </Field>
        </form>
      </Modal>
    </AdminShell>
  );
}
