'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, User, FileText, DollarSign, Users, CreditCard, KeyRound, Activity,
  Loader2, SlidersHorizontal, TrendingUp, Pencil, Check, X, Minus, CheckCircle2, Clock,
  Ban, ExternalLink, Calculator,
} from 'lucide-react';
import AdvancedTab from './_components/AdvancedTab';
import PerformanceTab, { DEFAULT_RANGE } from './_components/PerformanceTab';
import StatementsTab from './_components/StatementsTab';
import {
  AdminShell,
  StatusBadge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Modal,
  ErrorState,
  confirmDialog,
  toast,
  fmtDate,
  fmtDateOnly,
  inr,
  Field,
  Input,
  Select,
  useAdminData,
} from '@/components/admin/AdminShell';
import { adminApi } from '@/services/adminApi';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'performance', label: 'Performance', icon: TrendingUp },
  { id: 'kyc', label: 'KYC Docs', icon: FileText },
  { id: 'commission', label: 'Commission', icon: DollarSign },
  { id: 'statements', label: 'Statements', icon: Calculator },
  { id: 'users', label: 'Referred Users', icon: Users },
  { id: 'payouts', label: 'Payout History', icon: CreditCard },
  { id: 'activity', label: 'Activity Log', icon: Activity },
  { id: 'advanced', label: 'Portal & Advanced', icon: SlidersHorizontal },
];

const num = (n) => Number(n || 0).toLocaleString('en-IN');
// Plain YYYY-MM-DD dates from the API, anchored in IST like the rest of the console.
const day = (iso) => fmtDateOnly(`${iso}T00:00:00+05:30`);

export default function AffiliateDetailPage() {
  const params = useParams();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState('profile');
  const [busy, setBusy] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [password, setPassword] = useState('');
  // Held here so the chosen dates survive a look at another tab.
  const [performanceRange, setPerformanceRange] = useState(DEFAULT_RANGE);

  // `params.id` was read and then thrown away — every id rendered the same
  // hardcoded record. It drives the request now.
  const { data, loading, error, reload } = useAdminData(
    `/api/v1/admin/affiliates/${params.id}`,
    [params.id],
  );

  const submitPassword = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliates/${params.id}/password`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      toast.success('Password updated');
      setPasswordOpen(false);
      setPassword('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSuspend = async () => {
    const isSuspending = data.status === 'approved';
    const ok = await confirmDialog({
      title: `${isSuspending ? 'Suspend' : 'Reactivate'} affiliate?`,
      text: isSuspending
        ? `${data.name} loses access and their links stop attributing new signups.`
        : `${data.name} regains access.`,
      confirmText: isSuspending ? 'Suspend' : 'Reactivate',
      danger: isSuspending,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/affiliates/${params.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: isSuspending ? 'suspended' : 'approved' }),
      });
      toast.success(`Affiliate ${isSuspending ? 'suspended' : 'reactivated'}`);
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleDelete = async () => {
    const ok = await confirmDialog({
      title: 'Delete affiliate?',
      text: `This permanently removes ${data.name} along with their links, referrals `
        + 'and ledger. It is refused while they are owed unpaid commission.',
      confirmText: 'Delete permanently',
      danger: true,
    });
    if (!ok) return;

    try {
      await adminApi(`/api/v1/admin/affiliates/${params.id}`, { method: 'DELETE' });
      toast.success('Affiliate deleted');
      router.push('/affiliates');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const reviewDoc = async (docId, status) => {
    let reason = null;
    if (status === 'rejected') {
      reason = window.prompt('Why is this document being rejected? The affiliate sees this.');
      if (!reason) return;
    }

    try {
      await adminApi(
        `/api/v1/admin/affiliates/${params.id}/kyc/${docId}/review`,
        { method: 'POST', body: JSON.stringify({ status, reason }) },
      );
      toast.success(`Document ${status}`);
      reload();
    } catch (err) {
      toast.error(err.message);
    }
  };


  const saveCommission = async (terms) => {
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/affiliates/${params.id}`, {
        method: 'PATCH',
        body: JSON.stringify(terms),
      });
      toast.success('Commission terms updated');
      reload();
      return true;
    } catch (err) {
      // The API refuses a parent reassignment that would loop the network.
      toast.error(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) {
    return (
      <AdminShell title="Affiliate">
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
        </div>
      </AdminShell>
    );
  }

  if (error || !data) {
    return (
      <AdminShell title="Affiliate">
        <ErrorState message={error || 'Affiliate not found'} onRetry={reload} />
      </AdminShell>
    );
  }

  // Small counts on the tabs, so the admin knows where attention is needed
  // before opening one.
  const pendingKyc = data.kyc_documents.filter((d) => d.status === 'pending').length;
  const tabBadge = {
    kyc: pendingKyc ? { text: `${pendingKyc} pending`, tone: 'amber' } : null,
    users: data.stats.signups ? { text: num(data.stats.signups) } : null,
    payouts: data.payout_history.length ? { text: num(data.payout_history.length) } : null,
    commission: data.eligibility?.verdict === 'eligible' ? { text: 'Payable', tone: 'emerald' } : null,
  };

  return (
    // AdminShell carries the console's auth guard. Without it this route was
    // reachable by anyone who knew the URL, unlike every other admin page.
    <AdminShell title={data.name} subtitle={`${data.code} · ${data.tier_label} tier`}>
      <div className="space-y-5">
        {/* Identity and actions */}
        <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
          <Link
            href="/affiliates"
            aria-label="Back to affiliate list"
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <ArrowLeft size={20} />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold text-white">
              {data.name}
              <StatusBadge status={data.status} />
            </h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-400">
              <span className="font-mono text-slate-300">{data.code}</span>
              <Dot />
              <span>{data.company_name || 'Individual'}</span>
              <Dot />
              <span className="text-amber-400">{data.tier_label}</span>
              <Dot />
              <span>{data.email}</span>
              {data.phone && (<><Dot /><span>{data.phone}</span></>)}
              <Dot />
              <span>Joined {fmtDateOnly(data.joined_at)}</span>
              {data.parent_name && (<><Dot /><span>Recruited by {data.parent_name}</span></>)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" icon={KeyRound} onClick={() => setPasswordOpen(true)}>
              Change password
            </Button>
            <Button variant="secondary" onClick={handleSuspend}>
              {data.status === 'approved' ? 'Suspend' : 'Reactivate'}
            </Button>
            <Button variant="danger" onClick={handleDelete}>Delete</Button>
          </div>
        </div>

        {/* Lifetime numbers, visible from every tab */}
        <KpiStrip stats={data.stats} />

        {/* Tabs */}
        <div role="tablist" className="scrollbar-hide flex overflow-x-auto border-b border-slate-800">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            const badge = tabBadge[tab.id];
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
                  active
                    ? 'border-emerald-500 text-emerald-400'
                    : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <tab.icon size={16} />
                {tab.label}
                {badge && (
                  <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${{
                    amber: 'bg-amber-500/15 text-amber-300',
                    emerald: 'bg-emerald-500/15 text-emerald-300',
                  }[badge.tone] || 'bg-slate-800 text-slate-400'}`}
                  >
                    {badge.text}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        <div role="tabpanel">
          {activeTab === 'profile' && <ProfileTab data={data} />}

          {activeTab === 'performance' && (
            <PerformanceTab
              affiliateId={params.id}
              range={performanceRange}
              onRangeChange={setPerformanceRange}
            />
          )}

          {activeTab === 'kyc' && <KycTab docs={data.kyc_documents} onReview={reviewDoc} />}

          {activeTab === 'commission' && (
            <CommissionTab data={data} onSave={saveCommission} busy={busy} refreshing={loading} />
          )}

          {activeTab === 'statements' && <StatementsTab affiliateId={params.id} />}

          {activeTab === 'users' && <ReferredUsersTab data={data} />}

          {activeTab === 'payouts' && (
            <DataTable
              searchable
              searchKeys={['reference', 'method_label', 'status']}
              searchPlaceholder="Search by reference or method…"
              emptyMessage="No payouts requested yet"
              columns={[
                { key: 'requested_at', label: 'Requested', render: (r) => fmtDate(r.requested_at) },
                { key: 'processed_at', label: 'Processed', render: (r) => (r.processed_at ? fmtDate(r.processed_at) : <span className="text-slate-600">—</span>) },
                { key: 'amount', label: 'Amount', align: 'right', render: (r) => <span className="font-bold tabular-nums text-emerald-400">{inr(r.amount)}</span> },
                { key: 'method_label', label: 'Method', render: (r) => <span className="text-slate-300">{r.method_label}</span> },
                { key: 'reference', label: 'Reference', render: (r) => <span className="font-mono text-xs text-slate-500">{r.reference || '—'}</span> },
                { key: 'status', label: 'Status', render: (r) => (
                  <div>
                    <StatusBadge status={r.status} />
                    {r.rejection_reason && <p className="mt-1 text-xs text-rose-300">{r.rejection_reason}</p>}
                  </div>
                ) },
              ]}
              rows={data.payout_history}
            />
          )}

          {activeTab === 'activity' && (
            <DataTable
              searchable
              searchKeys={['action', 'actor_label', 'target', 'ip']}
              searchPlaceholder="Search actions, actors, IPs…"
              emptyMessage="No activity recorded"
              pageSize={20}
              columns={[
                { key: 'created_at', label: 'Time', render: (r) => <span className="whitespace-nowrap">{fmtDate(r.created_at)}</span> },
                { key: 'actor_label', label: 'Actor', render: (r) => (
                  <span className="capitalize text-slate-300">{r.actor_label || r.actor_type}</span>
                ) },
                { key: 'action', label: 'Action', render: (r) => <span className="text-white">{r.action}</span> },
                { key: 'target', label: 'Target', render: (r) => <span className="text-sm text-amber-400">{r.target || '—'}</span> },
                { key: 'ip', label: 'IP address', render: (r) => <span className="font-mono text-xs text-slate-400">{r.ip || '—'}</span> },
              ]}
              rows={data.activity_log}
            />
          )}

          {activeTab === 'advanced' && <AdvancedTab affiliateId={params.id} />}
        </div>
      </div>

      <Modal
        open={passwordOpen}
        onClose={() => { setPasswordOpen(false); setPassword(''); }}
        title="Change password"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setPasswordOpen(false); setPassword(''); }}>
              Cancel
            </Button>
            <Button form="affiliate-password-form" type="submit" busy={busy}>
              Save password
            </Button>
          </>
        }
      >
        <form id="affiliate-password-form" onSubmit={submitPassword} className="space-y-4">
          <p className="text-sm text-slate-400">
            Set a new password for{' '}
            <span className="font-semibold text-white">{data.name}</span>.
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

/* ------------------------------ Shared pieces ------------------------------ */

function Dot() {
  return <span aria-hidden className="text-slate-600">·</span>;
}

/** One band of lifetime figures, divided by hairlines rather than boxed one by one. */
function KpiStrip({ stats }) {
  const cells = [
    { label: 'Clicks', value: num(stats.clicks) },
    { label: 'Signups', value: num(stats.signups) },
    { label: 'First deposits', value: num(stats.ftds), hint: `${(stats.conversion_rate ?? 0).toFixed(1)}% of clicks` },
    { label: 'Player deposits', value: inr(stats.total_deposits) },
    { label: 'Bonus', value: inr(stats.total_bonus) },
    { label: 'Commission earned', value: inr(stats.total_earnings), tone: 'text-emerald-400' },
    { label: 'Pending', value: inr(stats.pending_earnings), tone: Number(stats.pending_earnings) ? 'text-amber-400' : undefined },
    { label: 'Paid out', value: inr(stats.paid_earnings) },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-800 bg-slate-800 sm:grid-cols-4 2xl:grid-cols-8">
      {cells.map((c) => (
        <div key={c.label} className="bg-slate-900 px-4 py-3">
          <dt className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{c.label}</dt>
          <dd className={`mt-1 text-lg font-bold tabular-nums leading-tight ${c.tone || 'text-white'}`}>{c.value}</dd>
          {c.hint && <dd className="mt-0.5 text-xs text-slate-500">{c.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}

function Panel({ title, action, children, className = '' }) {
  return (
    <Card className={`p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h3 className="font-semibold text-white">{title}</h3>}
          {action}
        </div>
      )}
      {children}
    </Card>
  );
}

/** A label/value row. Values are right-aligned so a column of them scans as one. */
function Row({ label, children, muted = false, sub }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-slate-800/70 py-2 last:border-0">
      <dt className="shrink-0 text-sm text-slate-500">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className={`text-sm font-medium tabular-nums ${muted ? 'text-slate-600' : 'text-slate-100'}`}>{children}</span>
        {sub && <span className="block text-xs text-slate-500">{sub}</span>}
      </dd>
    </div>
  );
}

const yesNo = (v, yes = 'Yes', no = 'No') => (
  <span className={v ? 'text-emerald-400' : 'text-slate-500'}>{v ? yes : no}</span>
);

/* -------------------------------- Profile tab ------------------------------- */

function ProfileTab({ data }) {
  const s = data.stats;
  const earned = Number(s.total_earnings) || 0;
  const split = [
    { label: 'Pending', value: Number(s.pending_earnings) || 0, cls: 'bg-amber-400', text: 'text-amber-400' },
    { label: 'Approved, not paid', value: Number(s.approved_earnings) || 0, cls: 'bg-sky-400', text: 'text-sky-400' },
    { label: 'Paid out', value: Number(s.paid_earnings) || 0, cls: 'bg-emerald-400', text: 'text-emerald-400' },
  ];
  const splitTotal = split.reduce((t, x) => t + x.value, 0);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-2 xl:grid-cols-3">
      <Panel title="Account">
        <dl>
          <Row label="Affiliate code"><span className="font-mono">{data.code}</span></Row>
          <Row label="Type">{data.company_name || 'Individual'}</Row>
          <Row label="Email"><span className="break-all">{data.email}</span></Row>
          <Row label="Phone">{data.phone || '—'}</Row>
          <Row label="Timezone">{data.timezone || '—'}</Row>
          <Row label="Currency">{data.currency || '—'}</Row>
          <Row label="Joined">{fmtDate(data.joined_at)}</Row>
          <Row label="Last sign-in">{data.last_login_at ? fmtDate(data.last_login_at) : 'Never'}</Row>
        </dl>
      </Panel>

      <Panel title="Compliance & network">
        <dl>
          <Row label="KYC">{data.kyc_status ? <StatusBadge status={data.kyc_status} /> : '—'}</Row>
          <Row label="Two-factor sign-in">{yesNo(data.two_factor_enabled, 'On', 'Off')}</Row>
          <Row label="Onboarding">{yesNo(data.onboarding_complete, 'Complete', 'Not finished')}</Row>
          <Row label="Terms accepted">{data.terms_accepted_at ? fmtDate(data.terms_accepted_at) : <span className="text-slate-500">Not yet</span>}</Row>
          <Row label="Tier"><span className="text-amber-400">{data.tier_label}</span></Row>
          <Row label="Network depth">Level {data.commission_tier}</Row>
          <Row label="Recruited by">
            {data.parent_name
              ? <>{data.parent_name} <span className="font-mono text-xs text-slate-500">#{data.parent_affiliate_id}</span></>
              : 'Direct partner'}
          </Row>
        </dl>
      </Panel>

      <Panel title="Earnings" className="lg:col-span-2 xl:col-span-1">
        <p className="text-xs text-slate-500">Commission earned</p>
        <p className="text-2xl font-bold tabular-nums text-white">{inr(earned)}</p>
        {splitTotal > 0 && (
          <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-slate-800" aria-hidden>
            {split.map((x) => x.value > 0 && (
              <div key={x.label} className={x.cls} style={{ width: `${(x.value / splitTotal) * 100}%` }} />
            ))}
          </div>
        )}
        <dl className="mt-3">
          {split.map((x) => (
            <Row key={x.label} label={
              <span className="inline-flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${x.cls}`} />{x.label}
              </span>
            }>
              <span className={x.value ? x.text : 'text-slate-600'}>{inr(x.value)}</span>
            </Row>
          ))}
        </dl>
      </Panel>

      <Panel title="Application" className="lg:col-span-2">
        <dl className="grid gap-x-8 sm:grid-cols-2">
          <Row label="Applied">{data.applied_at ? fmtDate(data.applied_at) : '—'}</Row>
          <Row label="Traffic source">{data.traffic_source || '—'}</Row>
          <Row label="Expected volume">{data.expected_volume || '—'}</Row>
          <Row label="Payment preference">{data.payment_preference || '—'}</Row>
        </dl>
        {data.notes && (
          <div className="mt-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Applicant notes</p>
            <p className="mt-1 max-w-prose whitespace-pre-line text-sm text-slate-300">{data.notes}</p>
          </div>
        )}
      </Panel>

      {/* A list, not a single method — an affiliate can register several. */}
      <Panel title="Payout methods" className="lg:col-span-2 xl:col-span-1">
        {data.payout_methods.length === 0 ? (
          <p className="text-sm text-slate-500">None registered yet. The affiliate cannot withdraw until they add one.</p>
        ) : (
          <ul className="divide-y divide-slate-800/70">
            {data.payout_methods.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="text-slate-200">{m.label || m.method_type.toUpperCase()}</p>
                  <p className="truncate font-mono text-xs text-slate-500">{m.masked_details}</p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {m.is_verified && (
                    <span className="rounded bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-300">Verified</span>
                  )}
                  {m.is_primary && (
                    <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-400">Primary</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

/* ---------------------------------- KYC tab --------------------------------- */

const isImage = (url = '') => /\.(png|jpe?g|webp|gif)(\?|$)/i.test(url);
const docLabel = (t = '') => t.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function KycTab({ docs, onReview }) {
  if (!docs.length) {
    return <EmptyState icon={FileText} title="No KYC documents uploaded" hint="The affiliate uploads these from their portal." />;
  }
  const counts = docs.reduce((acc, d) => ({ ...acc, [d.status]: (acc[d.status] || 0) + 1 }), {});

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-400">
        {docs.length} document{docs.length === 1 ? '' : 's'}
        {['pending', 'approved', 'rejected'].filter((k) => counts[k]).map((k) => (
          <span key={k}> · {counts[k]} {k}</span>
        ))}
      </p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {docs.map((doc) => {
          // Older payloads used `type` / `uploaded_at`; the API sends these names.
          const type = doc.document_type ?? doc.type;
          const uploaded = doc.created_at ?? doc.uploaded_at;
          return (
            <Card key={doc.id} className="flex flex-col p-4">
              <div className="mb-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-slate-200">{docLabel(type) || 'Document'}</p>
                  <p className="text-xs text-slate-500">Uploaded {uploaded ? fmtDate(uploaded) : '—'}</p>
                </div>
                <StatusBadge status={doc.status} />
              </div>
              {doc.file_url ? (
                <a
                  href={doc.file_url}
                  target="_blank"
                  rel="noreferrer"
                  className="group relative mb-3 flex h-40 items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-slate-950 text-sm text-slate-400 hover:border-slate-600"
                >
                  {isImage(doc.file_url) ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={doc.file_url} alt={docLabel(type)} className="h-full w-full object-cover" />
                  ) : (
                    <span className="flex items-center gap-2"><FileText className="h-5 w-5" />{doc.original_name || 'Open file'}</span>
                  )}
                  <span className="absolute right-2 top-2 rounded bg-slate-900/90 p-1 text-slate-300 opacity-0 transition group-hover:opacity-100">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </span>
                </a>
              ) : (
                <div className="mb-3 flex h-40 items-center justify-center rounded-lg border border-dashed border-slate-700 text-sm text-slate-500">
                  No file attached
                </div>
              )}
              {doc.status === 'rejected' && doc.rejection_reason && (
                <p className="mb-3 text-xs text-rose-300">Rejected: {doc.rejection_reason}</p>
              )}
              {doc.reviewed_at && doc.status !== 'pending' && (
                <p className="mb-3 text-xs text-slate-500">Reviewed {fmtDate(doc.reviewed_at)}</p>
              )}
              {doc.status === 'pending' && (
                <div className="mt-auto flex gap-2">
                  <Button variant="success" size="sm" className="flex-1" onClick={() => onReview(doc.id, 'approved')}>Approve</Button>
                  <Button variant="danger" size="sm" className="flex-1" onClick={() => onReview(doc.id, 'rejected')}>Reject</Button>
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

/* ----------------------------- Referred users tab --------------------------- */

function ReferredUsersTab({ data }) {
  const rows = data.referred_users;
  const qualified = rows.filter((r) => r.qualified_at).length;
  const deposited = rows.filter((r) => r.ftd_at).length;
  const total = data.stats.signups;

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-400">
        {rows.length < total ? `Latest ${num(rows.length)} of ${num(total)} players` : `${num(rows.length)} players`}
        {' · '}{num(deposited)} deposited · {num(qualified)} qualified for commission
      </p>
      <DataTable
        searchable
        searchKeys={['full_name', 'username', 'player_ref']}
        searchPlaceholder="Search players…"
        emptyMessage="No players referred yet"
        columns={[
          {
            key: 'player_ref',
            label: 'Player',
            render: (r) => (
              <div>
                <p className="font-medium text-white">{r.full_name || r.username || r.player_ref}</p>
                {(r.username || r.full_name) && (
                  <p className="text-xs text-slate-500">{r.username || '—'}</p>
                )}
              </div>
            ),
          },
          { key: 'signed_up_at', label: 'Signed up', render: (r) => fmtDate(r.signed_up_at) },
          { key: 'ftd_at', label: 'First deposit', render: (r) => (r.ftd_at ? fmtDate(r.ftd_at) : <span className="text-slate-600">—</span>) },
          { key: 'lifetime_deposits', label: 'Deposits', align: 'right', render: (r) => <span className="tabular-nums text-emerald-400">{inr(r.lifetime_deposits)}</span> },
          { key: 'deposit_count', label: 'Deposit count', align: 'right', render: (r) => <span className="tabular-nums text-slate-300">{r.deposit_count ?? 0}</span> },
          { key: 'bonus', label: 'Bonus', align: 'right', render: (r) => <span className="tabular-nums text-slate-300">{inr(r.bonus)}</span> },
          { key: 'qualified_at', label: 'Qualified', render: (r) => (r.qualified_at ? fmtDate(r.qualified_at) : <span className="text-slate-600">Not yet</span>) },
          { key: 'lifetime_commission', label: 'Commission', align: 'right', render: (r) => <span className="tabular-nums text-slate-300">{inr(r.lifetime_commission)}</span> },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]}
        rows={rows}
      />
    </div>
  );
}

/* ------------------------------- Commission tab ----------------------------- */

const COMMISSION_TYPE_LABELS = {
  revenue_share: 'Revenue Share',
  cpa: 'CPA (Cost Per Action)',
  hybrid: 'Hybrid',
};

const ordinal = (n) => `${n}${(n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')}`;

// One sentence per cycle, shared by the summary and the form.
const settlementHint = (cycle, days = []) => ({
  default: 'Follows the Global Settings auto-approve rule.',
  daily: 'Approved into the balance at every daily run.',
  weekly: 'The previous Mon–Sun week is approved at Monday’s run.',
  monthly: 'The previous month is approved at the run on the 1st.',
  semi_monthly: 'Approved twice a month: on the 1st (for the 16th–end of last month) and the 16th (for the 1st–15th).',
  custom: days.length
    ? `Approved on the ${days.map(ordinal).join(', ')} of each month — everything up to the day before each date.`
    : 'Pick one or more dates below.',
  manual: 'Nothing auto-approves — use Commission Approvals.',
}[cycle]);

/**
 * Per-affiliate commercial terms.
 *
 * Opens on the eligibility checklist beside a read-only summary of the saved
 * terms; Edit swaps in the form, and a successful save (or Cancel) returns.
 */
function CommissionTab({ data, onSave, busy, refreshing }) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <CommissionForm
        data={data}
        busy={busy}
        onCancel={() => setEditing(false)}
        onSave={async (terms) => {
          if (await onSave(terms)) setEditing(false);
        }}
      />
    );
  }

  const terms = <CommissionTerms data={data} refreshing={refreshing} onEdit={() => setEditing(true)} />;
  if (!data.eligibility) return <div className="max-w-xl">{terms}</div>;

  return (
    <div className={`grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px] transition-opacity ${refreshing ? 'opacity-60' : ''}`}>
      <EligibilityPanel e={data.eligibility} />
      {terms}
    </div>
  );
}

const VERDICT = {
  eligible: { icon: CheckCircle2, cls: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/25' },
  pending: { icon: Clock, cls: 'bg-amber-500/10 text-amber-200 ring-amber-500/25' },
  not_yet: { icon: Clock, cls: 'bg-slate-800/60 text-slate-200 ring-slate-700' },
  blocked: { icon: Ban, cls: 'bg-rose-500/10 text-rose-200 ring-rose-500/25' },
};

// Checks that cannot be judged until some commission exists are shown as
// "not yet", not as failures, so the first real blocker stands out.
const NEEDS_EARNINGS = new Set(['hold', 'threshold']);

const windowLeft = (p) => {
  if (p.days_left == null) return 'No limit';
  if (p.days_left >= 1) return `${p.days_left} day${p.days_left === 1 ? '' : 's'} left`;
  if (p.hours_left >= 1) return `Ends in ${p.hours_left} h`;
  return 'Ends within the hour';
};

/** The gates between a player's deposit and a withdrawable payout, in order. */
function EligibilityPanel({ e }) {
  const a = e.amounts;
  const players = e.players;
  const v = VERDICT[e.verdict] || VERDICT.not_yet;
  const nothingEarned = !Number(a.earned);
  const firstBlocker = e.checks.find((c) => !c.ok && !(nothingEarned && NEEDS_EARNINGS.has(c.key)))?.key;
  const money = [
    { label: 'Available to withdraw', value: a.available, dot: 'bg-emerald-400', text: 'text-emerald-400' },
    { label: 'Due now — next daily run', value: a.due_now, dot: 'bg-sky-400', text: 'text-sky-400' },
    { label: 'Inside settlement period', value: a.waiting, dot: 'bg-amber-400', text: 'text-amber-400' },
    { label: 'Held for fraud review', value: a.blocked, dot: 'bg-rose-400', text: 'text-rose-400' },
    { label: 'Already paid', value: a.paid, dot: 'bg-slate-400', text: 'text-slate-300' },
  ];
  const pct = Number(a.threshold) ? Math.min(100, (Number(a.available) / Number(a.threshold)) * 100) : 100;

  return (
    <Card className="p-5">
      <div className={`flex flex-wrap items-center gap-3 rounded-lg px-4 py-3 ring-1 ring-inset ${v.cls}`}>
        <v.icon className="h-5 w-5 shrink-0" />
        <p className="font-semibold">{e.headline}</p>
        <span className="ml-auto text-sm opacity-80">
          Earned so far <span className="font-semibold tabular-nums">{inr(a.earned)}</span>
        </span>
      </div>

      <div className="mt-5 grid gap-x-8 gap-y-6 lg:grid-cols-2">
        <section>
          <h4 className="mb-2 text-sm font-semibold text-white">Criteria</h4>
          <ol className="space-y-3">
            {e.checks.map((c) => {
              const notYet = !c.ok && nothingEarned && NEEDS_EARNINGS.has(c.key);
              const Icon = c.ok ? Check : notYet ? Minus : X;
              return (
                <li key={c.key} className="flex gap-3">
                  <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${
                    c.ok ? 'bg-emerald-500/15 text-emerald-400'
                      : notYet ? 'bg-slate-800 text-slate-500'
                        : 'bg-rose-500/15 text-rose-400'}`}
                  >
                    <Icon className="h-3 w-3" strokeWidth={3} />
                  </span>
                  <div className="min-w-0">
                    <p className={`text-sm font-medium ${notYet ? 'text-slate-400' : 'text-slate-100'}`}>
                      {c.label}
                      {c.key === firstBlocker && (
                        <span className="ml-2 rounded bg-rose-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-rose-300">
                          Blocking
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-500">{c.detail}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        <section>
          <h4 className="mb-2 text-sm font-semibold text-white">Where the money is</h4>
          <dl>
            {money.map((m) => (
              <Row
                key={m.label}
                label={<span className="inline-flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${m.dot}`} />{m.label}</span>}
              >
                <span className={Number(m.value) ? m.text : 'text-slate-600'}>{inr(m.value)}</span>
              </Row>
            ))}
          </dl>

          <div className="mt-4">
            <div className="mb-1.5 flex justify-between text-xs text-slate-500">
              <span>Toward the {inr(a.threshold)} payout threshold</span>
              <span className="tabular-nums">
                {Number(a.short_of_threshold) ? `${inr(a.short_of_threshold)} short` : 'Reached'}
              </span>
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-slate-800"
              role="progressbar"
              aria-valuenow={Math.round(pct)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Available balance toward the payout threshold"
            >
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
            </div>
          </div>

          {e.release_schedule.length > 0 && (
            <div className="mt-5">
              <h4 className="mb-1 text-sm font-semibold text-white">Upcoming releases</h4>
              <dl>
                {e.release_schedule.map((r) => (
                  <Row key={r.date || 'manual'} label={r.date ? day(r.date) : 'Needs manual approval'}>
                    <span className="text-amber-400">{inr(r.amount)}</span>
                  </Row>
                ))}
              </dl>
            </div>
          )}
        </section>
      </div>

      {players.gated && (
        <section className="mt-6 border-t border-slate-800 pt-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h4 className="text-sm font-semibold text-white">Players still qualifying</h4>
            <p className="text-xs text-slate-500">
              <span className="text-emerald-400">{players.qualified} qualified</span>
              {' · '}{players.in_progress} in progress
              {' · '}{players.expired} can no longer qualify
              {' · '}{players.total} total
            </p>
          </div>
          {players.progress.length === 0 ? (
            <p className="text-sm text-slate-500">No player is still qualifying right now.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-sm">
                <thead className="bg-slate-950/40 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Player</th>
                    <th className="px-3 py-2 text-right font-medium">Deposited</th>
                    <th className="px-3 py-2 text-right font-medium">Still needs</th>
                    <th className="px-3 py-2 text-right font-medium">Deposits used</th>
                    <th className="px-3 py-2 text-right font-medium">Deposits left</th>
                    <th className="px-3 py-2 text-right font-medium">Window</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800 tabular-nums">
                  {players.progress.map((p, i) => (
                    <tr key={i} className="hover:bg-slate-800/30">
                      <td className="px-3 py-2 text-slate-200">{p.player_ref}</td>
                      <td className="px-3 py-2 text-right text-white">{inr(p.deposits)}</td>
                      <td className="px-3 py-2 text-right">
                        {Number(p.deposits_needed) > 0
                          ? <span className="text-amber-400">{inr(p.deposits_needed)}</span>
                          : <Check className="ml-auto h-4 w-4 text-emerald-400" aria-label="Met" />}
                      </td>
                      <td className="px-3 py-2 text-right text-white">
                        {p.deposit_count}{players.deposit_limit > 0 && ` of ${players.deposit_limit}`}
                      </td>
                      <td className={`px-3 py-2 text-right ${p.deposits_left === 1 ? 'text-rose-300' : 'text-slate-400'}`}>
                        {p.deposits_left == null ? 'No limit' : p.deposits_left}
                      </td>
                      <td className={`px-3 py-2 text-right ${p.days_left === 0 ? 'text-rose-300' : 'text-slate-400'}`}>
                        {windowLeft(p)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {players.in_progress > players.progress.length && (
                <p className="border-t border-slate-800 px-3 py-2 text-xs text-slate-500">
                  Showing the {players.progress.length} closest to qualifying of {players.in_progress}. The full list is on Referred Users.
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </Card>
  );
}

function CommissionTerms({ data, refreshing, onEdit }) {
  const type = data.commission_type;
  const revShareUnused = type === 'cpa';
  const cpaUnused = type === 'revenue_share';
  const cycle = data.settlement_cycle ?? 'default';
  const cycleLabel = data.settlement_options?.find((o) => o.value === cycle)?.label ?? 'Programme default';
  const minDeposit = data.min_deposit ?? 4000;
  const minRedeposits = data.min_redeposits ?? 5;
  const qualificationDays = data.qualification_period_days ?? 15;

  return (
    <Panel
      title={(
        <span className="flex items-center gap-2">
          Commission terms
          {refreshing && <Loader2 className="h-4 w-4 animate-spin text-slate-500" />}
        </span>
      )}
      action={(
        <Button variant="secondary" size="sm" icon={Pencil} onClick={onEdit} disabled={refreshing}>
          Edit
        </Button>
      )}
    >
      <dl>
        <Row label="Type">{COMMISSION_TYPE_LABELS[type] ?? type ?? '—'}</Row>
        <Row label="Tier"><span className="text-amber-400">{data.tier_label || '—'}</span></Row>
        <Row label="Rev share" muted={revShareUnused} sub={revShareUnused ? 'Not used for CPA' : undefined}>
          {data.commission_rate ?? 0}%
        </Row>
        <Row label="CPA amount" muted={cpaUnused} sub={cpaUnused ? 'Not used for revenue share' : undefined}>
          {inr(data.cpa_amount)}
        </Row>
        <Row label="Override to parent" sub={data.parent_name ? `Paid to ${data.parent_name}` : 'No parent'}>
          {data.override_rate ?? 0}%
        </Row>
        <Row label="Payout threshold">{inr(data.payout_threshold)}</Row>
        <Row label="Parent affiliate">
          {data.parent_affiliate_id
            ? <>{data.parent_name || 'Affiliate'} <span className="font-mono text-xs text-slate-500">#{data.parent_affiliate_id}</span></>
            : 'Direct partner'}
        </Row>
      </dl>

      <div className="mt-4 border-t border-slate-800 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Settlement</p>
        <p className="mt-1 text-sm font-medium text-slate-100">{cycleLabel}</p>
        <p className="mt-0.5 text-xs text-slate-500">
          {settlementHint(cycle, data.settlement_days ?? [])}
          {data.settlement_next_at ? ` Next: ${day(data.settlement_next_at)}.` : ''}
        </p>
      </div>

      <div className="mt-4 border-t border-slate-800 pt-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Player qualification</p>
        <dl className="mt-1">
          <Row label="Minimum deposit">{inr(minDeposit)}</Row>
          <Row label="Reach it within">first {minRedeposits} {Number(minRedeposits) === 1 ? 'deposit' : 'deposits'}</Row>
          <Row label="Window">{qualificationDays} {Number(qualificationDays) === 1 ? 'day' : 'days'} from signup</Row>
        </dl>
        <p className="mt-2 text-xs text-slate-500">
          A player counts once their deposits add up to at least {inr(minDeposit)} within their
          first {minRedeposits} {Number(minRedeposits) === 1 ? 'deposit' : 'deposits'}, inside{' '}
          {qualificationDays} days of signup.
        </p>
      </div>
    </Panel>
  );
}

/**
 * The edit form. Zero means "inherit the programme default".
 *
 * Mounted fresh each time Edit is pressed, so it always starts from the
 * terms currently saved rather than from a previous, abandoned edit.
 */
function CommissionForm({ data, onSave, onCancel, busy }) {
  const [terms, setTerms] = useState({
    commissionType: data.commission_type,
    commissionRate: data.commission_rate,
    cpaAmount: data.cpa_amount,
    overrideRate: data.override_rate,
    tierLabel: data.tier_label,
    payoutThreshold: data.payout_threshold,
    minDeposit: data.min_deposit ?? 4000,
    minRedeposits: data.min_redeposits ?? 5,
    qualificationPeriodDays: data.qualification_period_days ?? 15,
    parentAffiliateId: data.parent_affiliate_id ?? '',
    settlementCycle: data.settlement_cycle ?? 'default',
    settlementDays: data.settlement_days ?? [],
  });

  const toggleDay = (d) => setTerms((prev) => ({
    ...prev,
    settlementDays: prev.settlementDays.includes(d)
      ? prev.settlementDays.filter((x) => x !== d)
      : [...prev.settlementDays, d].sort((x, y) => x - y),
  }));

  const set = (key) => (e) => setTerms({ ...terms, [key]: e.target.value });

  // Only the active model’s rate is editable; the other stays visible but locked.
  // Hybrid keeps both open. Values are preserved so switching type doesn’t wipe them.
  const revShareLocked = terms.commissionType === 'cpa';
  const cpaLocked = terms.commissionType === 'revenue_share';
  const fullRow = 'sm:col-span-2 xl:col-span-3 2xl:col-span-4';

  return (
    <Card className="p-6">
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(terms);
        }}
      >
        <h3 className="font-semibold text-white">Edit commission terms</h3>

        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          <Field label="Commission type">
            <Select value={terms.commissionType} onChange={set('commissionType')}>
              <option value="revenue_share">Revenue Share</option>
              <option value="cpa">CPA (Cost Per Action)</option>
              <option value="hybrid">Hybrid</option>
            </Select>
          </Field>

          <Field label="Tier">
            <Select value={terms.tierLabel} onChange={set('tierLabel')}>
              <option>Bronze</option>
              <option>Silver</option>
              <option>Gold</option>
              <option>Platinum</option>
            </Select>
          </Field>

          <Field label="Rev share (%)">
            <Input
              type="number"
              min="0"
              max="100"
              step="0.5"
              value={terms.commissionRate}
              onChange={set('commissionRate')}
              readOnly={revShareLocked}
              className={revShareLocked ? 'cursor-not-allowed opacity-60' : ''}
              title={revShareLocked ? 'Not used for CPA commission' : undefined}
            />
          </Field>

          <Field label="CPA amount (₹)">
            <Input
              type="number"
              min="0"
              value={terms.cpaAmount}
              onChange={set('cpaAmount')}
              readOnly={cpaLocked}
              className={cpaLocked ? 'cursor-not-allowed opacity-60' : ''}
              title={cpaLocked ? 'Not used for revenue share commission' : undefined}
            />
          </Field>

          <Field label={`Override to parent (%)${data.parent_name ? ` — ${data.parent_name}` : ''}`}>
            <Input type="number" min="0" max="100" step="0.5" value={terms.overrideRate} onChange={set('overrideRate')} />
          </Field>

          <Field label="Payout threshold (₹)">
            <Input type="number" min="0" value={terms.payoutThreshold} onChange={set('payoutThreshold')} />
          </Field>

          {/* When calculated commission is approved into the withdrawable balance.
              Commission itself is still calculated once a day. */}
          <Field label="Settlement cycle" className="sm:col-span-2">
            <Select value={terms.settlementCycle} onChange={set('settlementCycle')}>
              {(data.settlement_options ?? [{ value: 'default', label: 'Programme default' }]).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </Select>
            <p className="mt-1.5 text-xs text-slate-500">
              {settlementHint(terms.settlementCycle, terms.settlementDays)}
              {terms.settlementCycle === data.settlement_cycle && data.settlement_next_at
                ? ` Next: ${day(data.settlement_next_at)}.` : ''}
            </p>
          </Field>

          {terms.settlementCycle === 'custom' && (
            <div className={fullRow}>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Settlement dates (day of the month)
              </p>
              <div className="grid grid-cols-7 gap-1.5 sm:grid-cols-[repeat(16,minmax(0,1fr))]">
                {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => {
                  const on = terms.settlementDays.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleDay(d)}
                      className={`rounded-md border py-1.5 text-xs font-semibold transition-colors ${
                        on
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500 hover:text-slate-200'
                      }`}
                    >
                      {d}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">
                Up to 10 dates. A date a month does not have (29–31) settles on that month&apos;s last day.
              </p>
            </div>
          )}

          <div className={`${fullRow} border-t border-slate-800 pt-5`}>
            <p className="text-sm font-semibold text-white">Player qualification</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Commission is processed for a player only once their deposits reach the minimum
              amount within their first this-many deposits, inside this many days of signup.
            </p>
          </div>

          <Field label="Minimum deposit (₹)">
            <Input type="number" min="0" value={terms.minDeposit} onChange={set('minDeposit')} />
          </Field>

          <Field label="Within first (deposits)">
            <Input type="number" min="0" step="1" value={terms.minRedeposits} onChange={set('minRedeposits')} />
          </Field>

          <Field label="Qualification period (days)">
            <Input type="number" min="0" step="1" value={terms.qualificationPeriodDays} onChange={set('qualificationPeriodDays')} />
          </Field>

          <Field label="Parent affiliate ID" className={`${fullRow} border-t border-slate-800 pt-5`}>
            <Input
              type="number"
              placeholder="Blank for a direct partner"
              value={terms.parentAffiliateId}
              onChange={set('parentAffiliateId')}
              className="max-w-sm"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              Reassigning the parent moves this affiliate in the network tree. A change
              that would create a loop is refused.
            </p>
          </Field>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-800 pt-5">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" busy={busy}>Save commission terms</Button>
        </div>
      </form>
    </Card>
  );
}
