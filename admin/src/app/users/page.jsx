'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Users, Wallet, PlusCircle, MinusCircle, UserPlus, ChevronUp } from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import PlayerProfileModal from '@/components/admin/PlayerProfileModal';
import {
  DateRangeInput,
  ADJUSTMENT_WALLETS,
  AdminShell,
  DataTable,
  StatusBadge,
  Select,
  Modal,
  Button,
  Field,
  Input,
  toast,
  useAdminData,
  inr,
  fmtDateOnly,
  fmtTime,
} from '@/components/admin/AdminShell';

const money = (n) =>
  `₹${Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

function Money({ value, tone = 'plain' }) {
  const amount = Number(value || 0);
  const color =
    tone === 'pl'
      ? amount > 0
        ? 'text-emerald-400'
        : amount < 0
          ? 'text-rose-400'
          : 'text-slate-300'
      : tone === 'win' && amount > 0
        ? 'text-emerald-400'
        : tone === 'loss' && amount > 0
          ? 'text-rose-400'
          : 'text-slate-200';
  // Zeros are dimmed so the figures that matter stand out in a wide grid.
  const shade = amount === 0 ? 'text-slate-600' : color;
  return <span className={`whitespace-nowrap tabular-nums ${shade}`}>{money(amount)}</span>;
}

function userHeading(r) {
  const username = r.username || '';
  const name = r.full_name && r.full_name !== username ? r.full_name : '';
  return name ? `${name} (${username || '—'})` : username || '—';
}

function userAffiliate(r) {
  const name = r.affiliate_name || r.agent_name;
  return name ? { name, code: r.affiliate_name ? r.affiliate_code : null } : null;
}

// Figures shown on each phone card, in reading order.
const CARD_FIGURES = [
  ['deposits', 'Deposits'],
  ['withdrawals', 'W/D'],
  ['bonus_given', 'Bonus'],
  ['total_bet', 'Bet'],
  ['winning', 'Win', 'win'],
  ['loss', 'Loss', 'loss'],
  ['casino_pl', 'Casino P/L', 'pl'],
  ['sports_pl', 'Sports P/L', 'pl'],
  ['affiliate_earning', 'Aff. earn'],
];

function sumFooter(key, tone) {
  return (_pageRows, allRows) => (
    <Money
      tone={tone}
      value={(allRows || []).reduce((sum, row) => sum + Number(row[key] || 0), 0)}
    />
  );
}

// Phone totals bar: the first three are always on screen, the rest open with
// "More". Same keys and tones as the desktop footer (sumFooter).
const BAR_TOTALS = [
  ['main_balance', 'Balance'],
  ['deposits', 'Deposits'],
  ['withdrawals', 'W/D'],
  ['bonus_given', 'Bonus'],
  ['total_bet', 'Bet'],
  ['winning', 'Win', 'win'],
  ['loss', 'Loss', 'loss'],
  ['affiliate_earning', 'Aff. earn'],
  ['casino_bet', 'Casino'],
  ['casino_pl', 'Cas. P/L', 'pl'],
  ['sports_bet', 'Sports'],
  ['sports_pl', 'Sp. P/L', 'pl'],
];

const emptySearch = {
  dateFrom: '',
  dateTo: '',
  affiliateId: '',
};

function usersListPath(applied, serverQuery) {
  const params = new URLSearchParams();
  if (serverQuery) params.set('search', serverQuery);
  if (applied.dateFrom) params.set('dateFrom', applied.dateFrom);
  if (applied.dateTo) params.set('dateTo', applied.dateTo);
  if (applied.affiliateId) params.set('affiliateId', applied.affiliateId);
  const qs = params.toString();
  return `/api/v1/admin/users${qs ? `?${qs}` : ''}`;
}

export default function AdminUsersPage() {
  // Search panel above the table. `draft` is what the operator is typing;
  // `applied` is what actually filters the rows, so nothing narrows until Search.
  const [draft, setDraft] = useState(emptySearch);
  const [applied, setApplied] = useState(emptySearch);
  // Term from the table search box. Sent to the API so the match is looked up
  // across every player, not only the rows already on screen.
  const [serverQuery, setServerQuery] = useState('');

  const listPath = useMemo(
    () => usersListPath(applied, serverQuery),
    [applied, serverQuery],
  );
  const { data: users, loading, reload } = useAdminData(listPath, [listPath]);
  // `view=options`: names for the filter only, without each affiliate's
  // lifetime player money figures (which the full list computes).
  const { data: affiliateData } = useAdminData('/api/v1/admin/affiliates?limit=1000&view=options');
  const affiliates = Array.isArray(affiliateData)
    ? affiliateData
    : affiliateData?.records ?? [];

  const setDraftField = (key) => (e) =>
    setDraft((f) => ({ ...f, [key]: e.target.value }));

  const searchActive = Object.values(applied).some((v) => v !== '');
  const narrowed = searchActive || !!serverQuery;

  const handleServerSearch = useCallback(
    (term) => {
      if (term === serverQuery) return;
      setServerQuery(term);
    },
    [serverQuery],
  );

  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [adjustUser, setAdjustUser] = useState(null);
  const [adjustMode, setAdjustMode] = useState('add'); // 'add' | 'deduct'
  // '' until the admin picks Real Money or Bonus Money; never preselected.
  const [adjustWallet, setAdjustWallet] = useState('');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustNotes, setAdjustNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const emptyCreateForm = {
    full_name: '',
    phone: '',
    password: '',
    country_code: 'IN',
    initial_balance: '',
  };
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(emptyCreateForm);
  const [creating, setCreating] = useState(false);

  const openCreate = () => {
    setCreateForm(emptyCreateForm);
    setCreateOpen(true);
  };

  const setCreateField = (key) => (e) =>
    setCreateForm((f) => ({ ...f, [key]: e.target.value }));

  const submitCreate = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      await adminApi('/api/v1/admin/users/create', {
        method: 'POST',
        body: JSON.stringify({
          full_name: createForm.full_name,
          phone: createForm.phone,
          password: createForm.password,
          country_code: createForm.country_code || 'IN',
          initial_balance: parseFloat(createForm.initial_balance) || 0,
        }),
      });
      toast.success('User created');
      setCreateOpen(false);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCreating(false);
    }
  };

  const adjustWalletMeta = ADJUSTMENT_WALLETS.find((w) => w.value === adjustWallet) ?? null;
  const adjustCurrentBalance = adjustWalletMeta
    ? Number(adjustUser?.[adjustWalletMeta.balanceKey]) || 0
    : null;

  const openAdjust = (user) => {
    setAdjustUser(user);
    setAdjustMode('add');
    setAdjustWallet('');
    setAdjustAmount('');
    setAdjustNotes('');
  };

  const patchUser = async (userId, body, msg) => {
    try {
      await adminApi(`/api/v1/admin/users/${userId}/status`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      toast.success(msg);
      reload();
    } catch (e) {
      toast.error(e.message);
    }
  };

  const openDetail = async (userId) => {
    setDetailLoading(true);
    setDetail({ id: userId });
    try {
      const data = await adminApi(`/api/v1/admin/users/${userId}`);
      setDetail(data);
    } catch (e) {
      toast.error(e.message);
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
  };

  // Re-read the open profile in place — no skeleton, so its tables keep their
  // page — after something inside it moved money (a round result set by hand).
  const refreshDetail = async () => {
    const userId = detail?.id;
    if (!userId) return;
    reload();
    try {
      const data = await adminApi(`/api/v1/admin/users/${userId}`);
      setDetail((d) => (d?.id === userId ? data : d));
    } catch (e) {
      toast.error(e.message);
    }
  };

  // ---- Profile popup actions -------------------------------------------
  // Each opens its own sub-modal or fires a status change; the profile stays
  // open behind them so the operator keeps their place.
  const [editUser, setEditUser] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [resetUser, setResetUser] = useState(null);
  const [resetPassword, setResetPassword] = useState('');
  const [duplicates, setDuplicates] = useState(null);
  const [duplicatesLoading, setDuplicatesLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const openEdit = (u) => {
    setEditForm({
      username: u.username || '',
      full_name: u.full_name || '',
      phone: u.phone || '',
      account_status: u.account_status || 'active',
      fraud_score: u.fraud_score ?? 0,
    });
    setEditUser(u);
  };

  const submitEdit = async (e) => {
    e.preventDefault();
    setActionBusy(true);
    try {
      const updated = await adminApi(`/api/v1/admin/users/${editUser.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          username: editForm.username.trim(),
          full_name: editForm.full_name.trim(),
          phone: editForm.phone.trim(),
          account_status: editForm.account_status,
          fraud_score: Number(editForm.fraud_score) || 0,
        }),
      });
      toast.success('User updated');
      setDetail((d) => (d ? { ...d, ...updated } : d));
      setEditUser(null);
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const openReset = (u) => {
    setResetPassword('');
    setResetUser(u);
  };

  const submitReset = async (e) => {
    e.preventDefault();
    setActionBusy(true);
    try {
      await adminApi(`/api/v1/admin/users/${resetUser.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ password: resetPassword }),
      });
      toast.success('Password reset');
      setResetUser(null);
      setResetPassword('');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setActionBusy(false);
    }
  };

  const openDuplicates = async (u) => {
    setDuplicatesLoading(true);
    setDuplicates({ user: u, rows: [] });
    try {
      const rows = await adminApi(`/api/v1/admin/users/${u.id}/duplicates`);
      setDuplicates({ user: u, rows });
    } catch (err) {
      toast.error(err.message);
      setDuplicates(null);
    } finally {
      setDuplicatesLoading(false);
    }
  };

  // Kicking a player out ends their access by deactivating the account; the
  // API has no session-revocation endpoint, so this is the closest real effect.
  const kickOut = async (u) => {
    await patchUser(u.id, { account_status: 'inactive' }, 'Player kicked out');
    setDetail((d) => (d ? { ...d, account_status: 'inactive' } : d));
  };

  const toggleFreeze = async (u) => {
    const next = u.account_status === 'suspended' ? 'active' : 'suspended';
    await patchUser(
      u.id,
      { account_status: next },
      next === 'suspended' ? 'Account frozen' : 'Account unfrozen',
    );
    setDetail((d) => (d ? { ...d, account_status: next } : d));
  };

  const submitAdjust = async (e) => {
    e.preventDefault();
    if (!adjustWalletMeta) {
      toast.error('Choose the wallet: Real Money or Bonus Money');
      return;
    }
    const magnitude = Math.abs(parseFloat(adjustAmount) || 0);
    if (!magnitude) {
      toast.error('Enter an amount greater than 0');
      return;
    }
    const signedAmount = adjustMode === 'deduct' ? -magnitude : magnitude;
    setBusy(true);
    try {
      await adminApi(`/api/v1/admin/users/${adjustUser.id}/wallet/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          amount: signedAmount,
          notes: adjustNotes,
          wallet_category: adjustWalletMeta.value,
        }),
      });
      toast.success(
        `${inr(magnitude)} ${adjustMode === 'deduct' ? 'deducted from' : 'added to'} ${adjustWalletMeta.label}`,
      );
      setAdjustUser(null);
      setAdjustAmount('');
      setAdjustNotes('');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Phone totals bar. Portalled to <body>: AdminShell's <main> keeps a
  // transform from its fade-in animation, which would pin a `fixed` child to
  // <main> instead of the screen.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [totalsOpen, setTotalsOpen] = useState(false);
  const totals = useMemo(() => {
    const out = {};
    BAR_TOTALS.forEach(([key]) => {
      out[key] = (users || []).reduce((sum, row) => sum + Number(row[key] || 0), 0);
    });
    return out;
  }, [users]);
  const totalCell = ([key, label, tone]) => (
    <div key={key} className="min-w-0 px-3 py-2">
      <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className="truncate text-sm font-bold">
        <Money value={totals[key]} tone={tone} />
      </dd>
    </div>
  );

  const columns = [
    {
      key: 'username',
      label: 'User',
      title: 'Name, username and mobile',
      sticky: true,
      render: (r) => (
        <div className="max-w-[15rem]">
          <div className="truncate font-semibold text-white" title={userHeading(r)}>
            {userHeading(r)}
          </div>
          <div className="whitespace-nowrap font-mono text-[11px] text-slate-500">
            {r.phone || '—'}
          </div>
        </div>
      ),
      sortValue: (r) => r.username || r.full_name || '',
    },
    {
      key: 'affiliate_name',
      label: 'Affiliate',
      title: 'Affiliate / sponsor',
      render: (r) => {
        const aff = userAffiliate(r);
        if (!aff) return <span className="text-slate-600">—</span>;
        return (
          <div className="max-w-[10rem] whitespace-nowrap">
            <div className="truncate font-medium text-sky-300" title={aff.name}>{aff.name}</div>
            {aff.code ? <div className="font-mono text-[11px] text-slate-500">{aff.code}</div> : null}
          </div>
        );
      },
      sortValue: (r) => r.affiliate_name || r.agent_name || '',
    },
    {
      key: 'created_at',
      label: 'Created',
      title: 'Created date and time',
      render: (r) => (
        <div className="whitespace-nowrap text-xs leading-tight text-slate-300">
          <div>{fmtDateOnly(r.created_at)}</div>
          <div className="text-slate-500">{fmtTime(r.created_at)}</div>
        </div>
      ),
    },
    {
      key: 'ip',
      label: 'IP',
      title: 'IP address',
      render: (r) => <span className="whitespace-nowrap font-mono text-xs">{r.ip || '—'}</span>,
    },
    {
      key: 'main_balance',
      label: 'Balance',
      align: 'right',
      render: (r) => <Money value={r.main_balance} />,
      footer: sumFooter('main_balance'),
    },
    {
      key: 'deposits',
      label: 'Deposits',
      align: 'right',
      render: (r) => <Money value={r.deposits} />,
      footer: sumFooter('deposits'),
    },
    {
      key: 'bonus_given',
      label: 'Bonus',
      align: 'right',
      render: (r) => <Money value={r.bonus_given} />,
      footer: sumFooter('bonus_given'),
    },
    {
      key: 'withdrawals',
      label: 'W/D',
      title: 'Withdraws',
      align: 'right',
      render: (r) => <Money value={r.withdrawals} />,
      footer: sumFooter('withdrawals'),
    },
    {
      key: 'total_bet',
      label: 'Bet',
      title: 'Total bet',
      align: 'right',
      render: (r) => <Money value={r.total_bet} />,
      footer: sumFooter('total_bet'),
    },
    {
      key: 'winning',
      label: 'Win',
      title: 'Winning',
      align: 'right',
      render: (r) => <Money value={r.winning} tone="win" />,
      footer: sumFooter('winning', 'win'),
    },
    {
      key: 'loss',
      label: 'Loss',
      align: 'right',
      render: (r) => <Money value={r.loss} tone="loss" />,
      footer: sumFooter('loss', 'loss'),
    },
    {
      key: 'affiliate_earning',
      label: 'Aff. earn',
      title: 'Affiliate earning',
      align: 'right',
      render: (r) => <Money value={r.affiliate_earning} />,
      footer: sumFooter('affiliate_earning'),
    },
    {
      key: 'casino_bet',
      label: 'Casino',
      title: 'Casino bet',
      align: 'right',
      render: (r) => <Money value={r.casino_bet} />,
      footer: sumFooter('casino_bet'),
    },
    {
      key: 'casino_pl',
      label: 'Cas. P/L',
      title: 'Casino P/L',
      align: 'right',
      render: (r) => <Money value={r.casino_pl} tone="pl" />,
      footer: sumFooter('casino_pl', 'pl'),
    },
    {
      key: 'sports_bet',
      label: 'Sports',
      title: 'Sports bet',
      align: 'right',
      render: (r) => <Money value={r.sports_bet} />,
      footer: sumFooter('sports_bet'),
    },
    {
      key: 'sports_pl',
      label: 'Sp. P/L',
      title: 'Sports P/L',
      align: 'right',
      render: (r) => <Money value={r.sports_pl} tone="pl" />,
      footer: sumFooter('sports_pl', 'pl'),
    },
    {
      key: 'actions',
      label: 'Action',
      render: (r) => (
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" icon={Wallet} onClick={() => openAdjust(r)}>
            Adjust
          </Button>
        </div>
      ),
    },
  ];

  return (
    <AdminShell
      title="Users"
      subtitle={
        narrowed
          ? `${users?.length ?? 0} players match`
          : `${users?.length ?? 0} registered players`
      }
      actions={
        <Button icon={UserPlus} onClick={openCreate}>
          Create user
        </Button>
      }
    >
      <DataTable
        columns={columns}
        rows={users}
        compact
        stickyHeader
        onRowClick={(row) => openDetail(row.id)}
        mobileCard={(r, i) => {
          const aff = userAffiliate(r);
          return (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{userHeading(r)}</p>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                    {r.phone || '—'}
                    {r.ip ? ` · ${r.ip}` : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Balance</p>
                  <p className="text-sm font-bold">
                    <Money value={r.main_balance} />
                  </p>
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                <span>
                  {fmtDateOnly(r.created_at)} · {fmtTime(r.created_at)}
                </span>
                {aff && (
                  <span className="min-w-0 truncate text-sky-300">
                    {aff.name}
                    {aff.code ? <span className="ml-1 font-mono text-slate-500">{aff.code}</span> : null}
                  </span>
                )}
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800">
                {CARD_FIGURES.map(([key, label, tone]) => (
                  <div key={key} className="min-w-0 bg-slate-950 px-2 py-1.5">
                    <dt className="truncate text-[10px] uppercase tracking-wide text-slate-500">{label}</dt>
                    <dd className="truncate text-xs font-semibold">
                      <Money value={r[key]} tone={tone} />
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">#{i + 1} · Tap for details</span>
                <Button variant="secondary" size="sm" icon={Wallet} onClick={() => openAdjust(r)}>
                  Adjust
                </Button>
              </div>
            </>
          );
        }}
        inlineFilters
        filters={
          <>
            <Select
              aria-label="Affiliate"
              value={draft.affiliateId}
              onChange={setDraftField('affiliateId')}
              className="sm:w-52 sm:flex-none"
            >
              <option value="">All affiliates</option>
              {affiliates.map((affiliate) => (
                <option key={affiliate.id} value={affiliate.id}>
                  {affiliate.name || affiliate.email || `Affiliate ${affiliate.id}`}
                  {affiliate.code ? ` (${affiliate.code})` : ''}
                </option>
              ))}
            </Select>
            <DateRangeInput
              label="Signup"
              from={draft.dateFrom}
              to={draft.dateTo}
              onFromChange={setDraftField('dateFrom')}
              onToChange={setDraftField('dateTo')}
            />
          </>
        }
        filterActive={searchActive}
        onFilterApply={() => setApplied(draft)}
        onFilterClear={() => {
          setDraft(emptySearch);
          setApplied(emptySearch);
        }}
        loading={loading}
        searchable
        serverSearch
        onServerSearch={handleServerSearch}
        searchingServer={loading && !!serverQuery}
        serverQuery={serverQuery}
        searchKeys={['username', 'full_name', 'phone', 'id', 'ip']}
        searchPlaceholder="Search by name, member ID, phone, IP…"
        noun="user"
        pageSize={15}
        emptyIcon={Users}
        emptyMessage="No users yet"
        emptyHint="Registered players will appear here."
      />

      {/* Create user modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create user"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button form="create-user-form" type="submit" disabled={creating}>
              {creating ? 'Creating…' : 'Create user'}
            </Button>
          </>
        }
      >
        <form id="create-user-form" onSubmit={submitCreate} className="space-y-4">
          <Field label="Full name">
            <Input
              placeholder="e.g. Rahul Sharma"
              value={createForm.full_name}
              onChange={setCreateField('full_name')}
              required
            />
          </Field>
          <Field label="Phone">
            <Input
              placeholder="e.g. 9876543210"
              value={createForm.phone}
              onChange={setCreateField('phone')}
              required
            />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              placeholder="At least 6 characters"
              value={createForm.password}
              onChange={setCreateField('password')}
              required
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Country code">
              <Input
                placeholder="IN"
                value={createForm.country_code}
                onChange={setCreateField('country_code')}
              />
            </Field>
            <Field label="Initial balance">
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="0"
                value={createForm.initial_balance}
                onChange={setCreateField('initial_balance')}
              />
            </Field>
          </div>
        </form>
      </Modal>

      {/* Player profile popup — the full reference player screen */}
      {/* Phone: money totals fixed to the bottom of the screen (DataTable
          footers don't render in mobile cards). Three headline totals, the
          rest behind "More". The spacer keeps the last card and pager clear. */}
      {users && users.length > 0 && (
        <>
          <div className="h-20 md:hidden" aria-hidden />
          {mounted && createPortal(
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-700 bg-slate-950/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(0,0,0,0.45)] backdrop-blur md:hidden">
              {totalsOpen && (
                <dl className="grid max-h-[45dvh] grid-cols-3 divide-x divide-y divide-slate-800 overflow-y-auto border-b border-slate-800">
                  {BAR_TOTALS.slice(3).map(totalCell)}
                </dl>
              )}
              <div className="flex items-stretch">
                <dl className="grid min-w-0 flex-1 grid-cols-3 divide-x divide-slate-800">
                  {BAR_TOTALS.slice(0, 3).map(totalCell)}
                </dl>
                <button
                  type="button"
                  onClick={() => setTotalsOpen((v) => !v)}
                  aria-expanded={totalsOpen}
                  aria-label={totalsOpen ? 'Show fewer totals' : 'Show all totals'}
                  className="flex w-14 shrink-0 flex-col items-center justify-center gap-0.5 border-l border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-indigo-300 transition hover:bg-slate-900"
                >
                  <ChevronUp className={`h-4 w-4 transition-transform ${totalsOpen ? 'rotate-180' : ''}`} />
                  {totalsOpen ? 'Less' : 'More'}
                </button>
              </div>
            </div>,
            document.body,
          )}
        </>
      )}

      <PlayerProfileModal
        open={!!detail}
        detail={detail}
        loading={detailLoading}
        onClose={() => setDetail(null)}
        onEdit={openEdit}
        onResetPassword={openReset}
        onDuplicateAccounts={openDuplicates}
        onKickOut={kickOut}
        onFreeze={toggleFreeze}
        onRefresh={refreshDetail}
      />

      {/* Wallet adjust modal */}
      <Modal
        open={!!adjustUser}
        onClose={() => setAdjustUser(null)}
        title="Wallet adjustment"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdjustUser(null)}>
              Cancel
            </Button>
            <Button
              form="adjust-form"
              type="submit"
              variant={adjustMode === 'deduct' ? 'danger' : 'success'}
              disabled={busy || !adjustWalletMeta}
              title={adjustWalletMeta ? undefined : 'Choose Real Money or Bonus Money first'}
            >
              {busy
                ? 'Applying…'
                : `${adjustMode === 'deduct' ? 'Deduct' : 'Add'} ${
                    adjustWalletMeta ? adjustWalletMeta.label : 'money'
                  }`}
            </Button>
          </>
        }
      >
        <form id="adjust-form" onSubmit={submitAdjust} className="space-y-4">
          <p className="text-sm text-slate-400">
            Adjusting balance for{' '}
            <span className="font-semibold text-white">{adjustUser?.full_name || adjustUser?.username}</span>
          </p>

          {/* Mandatory: the adjustment is booked to the wallet chosen here and
              no other, so nothing is preselected. */}
          <Field label="Wallet (required)">
            <div role="radiogroup" aria-label="Wallet" className="grid grid-cols-2 gap-2">
              {ADJUSTMENT_WALLETS.map((w) => {
                const selected = adjustWallet === w.value;
                return (
                  <button
                    key={w.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setAdjustWallet(w.value)}
                    className={`rounded-lg border px-3.5 py-2.5 text-left transition ${
                      selected
                        ? 'border-indigo-500/60 bg-indigo-500/15'
                        : 'border-slate-700 hover:border-slate-600'
                    }`}
                  >
                    <span
                      className={`block text-sm font-semibold ${
                        selected ? 'text-indigo-200' : 'text-slate-200'
                      }`}
                    >
                      {w.label}
                    </span>
                    <span className="block text-xs text-slate-500">{w.hint}</span>
                    <span className="mt-1 block text-xs tabular-nums text-slate-400">
                      Balance {inr(adjustUser?.[w.balanceKey])}
                    </span>
                  </button>
                );
              })}
            </div>
            {!adjustWalletMeta && (
              <p className="mt-1.5 text-xs text-amber-400">
                Choose Real Money or Bonus Money before adding or deducting.
              </p>
            )}
          </Field>

          <Field label="Action">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustMode('add')}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm font-semibold transition ${
                  adjustMode === 'add'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                    : 'border-slate-700 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                }`}
              >
                <PlusCircle className="h-4 w-4" /> Add money
              </button>
              <button
                type="button"
                onClick={() => setAdjustMode('deduct')}
                className={`flex items-center justify-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm font-semibold transition ${
                  adjustMode === 'deduct'
                    ? 'border-rose-500/50 bg-rose-500/15 text-rose-400'
                    : 'border-slate-700 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                }`}
              >
                <MinusCircle className="h-4 w-4" /> Deduct money
              </button>
            </div>
          </Field>

          <Field label="Amount">
            <div className="relative">
              <span
                className={`absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold ${
                  adjustMode === 'deduct' ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {adjustMode === 'deduct' ? '−' : '+'}
              </span>
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g. 500"
                value={adjustAmount}
                onChange={(e) => setAdjustAmount(e.target.value)}
                className="pl-7"
                required
              />
            </div>
          </Field>

          {adjustWalletMeta && adjustAmount && !Number.isNaN(parseFloat(adjustAmount)) && (
            <div
              className={`rounded-lg border px-3.5 py-2.5 text-sm ${
                adjustMode === 'deduct'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              {adjustMode === 'deduct' ? 'Deducting' : 'Adding'}{' '}
              <span className="font-semibold">{inr(Math.abs(parseFloat(adjustAmount) || 0))}</span>
              {adjustMode === 'deduct' ? ' from ' : ' to '}
              <span className="font-semibold">{adjustWalletMeta.label}</span>
              {' — new balance will be '}
              <span className="font-semibold">
                {inr(
                  adjustCurrentBalance +
                    (adjustMode === 'deduct' ? -1 : 1) * Math.abs(parseFloat(adjustAmount) || 0)
                )}
              </span>
            </div>
          )}

          <Field label="Notes">
            <Input
              placeholder="Reason for adjustment"
              value={adjustNotes}
              onChange={(e) => setAdjustNotes(e.target.value)}
            />
          </Field>
        </form>
      </Modal>

      {/* Edit user */}
      <Modal
        open={!!editUser}
        onClose={() => setEditUser(null)}
        title="Edit user"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditUser(null)}>
              Cancel
            </Button>
            <Button form="edit-user-form" type="submit" disabled={actionBusy}>
              {actionBusy ? 'Saving…' : 'Save changes'}
            </Button>
          </>
        }
      >
        <form id="edit-user-form" onSubmit={submitEdit} className="space-y-4">
          <p className="text-sm text-slate-400">
            Editing{' '}
            <span className="font-semibold text-white">
              {editUser?.full_name || editUser?.username}
            </span>
          </p>
          <Field label="Username">
            <Input
              value={editForm.username}
              onChange={(e) =>
                setEditForm((f) => ({ ...f, username: e.target.value }))
              }
              required
            />
          </Field>
          <Field label="Full name">
            <Input
              value={editForm.full_name}
              onChange={(e) =>
                setEditForm((f) => ({ ...f, full_name: e.target.value }))
              }
              required
            />
          </Field>
          <Field label="Phone">
            <Input
              value={editForm.phone}
              onChange={(e) =>
                setEditForm((f) => ({ ...f, phone: e.target.value }))
              }
              required
            />
          </Field>
          <Field label="Account status">
            <Select
              value={editForm.account_status}
              onChange={(e) =>
                setEditForm((f) => ({ ...f, account_status: e.target.value }))
              }
            >
              <option value="active">active</option>
              <option value="suspended">suspended</option>
              <option value="blocked">blocked</option>
              <option value="inactive">inactive</option>
            </Select>
          </Field>
          <Field label="Fraud score">
            <Input
              type="number"
              min="0"
              max="100"
              value={editForm.fraud_score}
              onChange={(e) =>
                setEditForm((f) => ({ ...f, fraud_score: e.target.value }))
              }
            />
          </Field>
        </form>
      </Modal>

      {/* Reset password */}
      <Modal
        open={!!resetUser}
        onClose={() => setResetUser(null)}
        title="Reset password"
        footer={
          <>
            <Button variant="secondary" onClick={() => setResetUser(null)}>
              Cancel
            </Button>
            <Button form="reset-pw-form" type="submit" disabled={actionBusy}>
              {actionBusy ? 'Resetting…' : 'Reset password'}
            </Button>
          </>
        }
      >
        <form id="reset-pw-form" onSubmit={submitReset} className="space-y-4">
          <p className="text-sm text-slate-400">
            Setting a new password for{' '}
            <span className="font-semibold text-white">
              {resetUser?.full_name || resetUser?.username}
            </span>
            . They will need this to sign in.
          </p>
          <Field label="New password">
            <Input
              type="text"
              placeholder="At least 6 characters"
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              required
              minLength={6}
            />
          </Field>
        </form>
      </Modal>

      {/* Duplicate accounts */}
      <Modal
        open={!!duplicates}
        onClose={() => setDuplicates(null)}
        title="Duplicate accounts"
        size="lg"
      >
        {duplicatesLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-800/60" />
            ))}
          </div>
        ) : duplicates?.rows?.length ? (
          <div className="overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full min-w-max text-left text-sm">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/60">
                  {['ID', 'Username', 'Full Name', 'Phone', 'Signup IP', 'Balance', 'Status', 'Matched on'].map(
                    (h) => (
                      <th key={h} className="whitespace-nowrap px-3 py-2.5 text-xs font-semibold text-slate-300">
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {duplicates.rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-800/60 last:border-0">
                    <td className="px-3 py-2.5 text-slate-300">{r.id}</td>
                    <td className="px-3 py-2.5 font-mono text-xs text-slate-300">{r.username || '—'}</td>
                    <td className="px-3 py-2.5 text-slate-300">{r.full_name || '—'}</td>
                    <td className="px-3 py-2.5 text-slate-300">{r.phone || '—'}</td>
                    <td className="px-3 py-2.5 font-mono text-xs text-slate-300">{r.signup_ip || '—'}</td>
                    <td className="px-3 py-2.5 text-slate-300">
                      {inr((r.main_balance || 0) + (r.bonus_balance || 0))}
                    </td>
                    <td className="px-3 py-2.5"><StatusBadge status={r.account_status} /></td>
                    <td className="px-3 py-2.5 text-xs text-amber-400">{r.matched_on?.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            No other account shares this player&apos;s IP or phone.
          </p>
        )}
      </Modal>

    </AdminShell>
  );
}
