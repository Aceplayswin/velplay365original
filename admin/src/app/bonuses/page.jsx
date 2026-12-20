'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import {
  Gift,
  Plus,
  Pencil,
  Trash2,
  Copy,
  Send,
  Play,
  Pause,
  Users,
  Wallet,
  Percent,
  Ban,
  Ticket,
  RefreshCw,
} from 'lucide-react';
import { adminApi, isDemoPath } from '@/services/adminApi';
import {
  AdminShell,
  DataTable,
  StatusBadge,
  StatCard,
  Button,
  Modal,
  Field,
  Input,
  Textarea,
  Select,
  toast,
  useAdminData,
  inr,
  fmtDate,
} from '@/components/admin/AdminShell';

// Each bonus type is a distinct money-based engine. The hint tells the admin
// exactly what money event triggers it and what the value is computed from.
const BONUS_TYPES = [
  { value: 'joining', label: 'Joining / Welcome', hint: 'Auto-credited once when a new player registers.' },
  { value: 'deposit', label: 'Deposit match', hint: "Credited when an admin confirms a player's deposit. % is of the deposit." },
  { value: 'referral', label: 'Referral', hint: 'Pays the referrer when someone joins/deposits with their code.' },
  { value: 'game', label: 'Game / Play', hint: 'Rewards gameplay activity. Grant manually or via promo code.' },
  { value: 'cashback', label: 'Cashback', hint: 'Rebates net losses over a period. % is of the loss amount.' },
  { value: 'no_deposit', label: 'No deposit', hint: 'Flat reward not tied to a deposit.' },
  { value: 'free_spins', label: 'Free spins', hint: 'Spins reward — grant manually or via code.' },
  { value: 'loyalty', label: 'Loyalty', hint: 'Tiered / VIP reward, granted manually.' },
  { value: 'reload', label: 'Reload', hint: 'Repeat-deposit top-up bonus.' },
  { value: 'manual', label: 'Manual grant', hint: 'Only ever pushed to a player by an admin.' },
];

const typeMeta = (t) => BONUS_TYPES.find((x) => x.value === t) || { label: t, hint: '' };

const emptyBonus = {
  name: '',
  display_title: '',
  description: '',
  bonus_type: 'joining',
  value_type: 'fixed',
  value_amount: 100,
  min_deposit: 0,
  max_bonus_cap: '',
  referrer_reward: 0,
  wagering_multiplier: 35,
  credit_target: 'bonus',
  status: 'draft',
  claim_method: 'auto',
  promo_code: '',
  per_user_limit: 1,
  total_budget: '',
  bonus_validity_days: 30,
  // Who may receive this campaign: everybody, only selected affiliates'
  // players, or everybody except selected affiliates' players.
  affiliate_rule: 'all',
  // Old players. `is_new_player_only` is the exclude switch; `old_player_rule`
  // says who counts as old — registered before this bonus starts, or more
  // than `new_player_days` days ago. See bonus_services.old_player_cutoff.
  is_new_player_only: false,
  old_player_rule: 'since_start',
  new_player_days: 7,
  // Claim conditions — blank = no requirement. The player's Bonus page shows
  // the offer with a disabled Claim button until every one of these is met.
  claim_min_balance: '',
  claim_min_wagering: '',
  claim_min_deposit_total: '',
  start_date: '',
  end_date: '',
};

// API sends ISO timestamps; <input type="datetime-local"> wants YYYY-MM-DDTHH:mm.
const toLocalInput = (iso) => (iso ? iso.slice(0, 16) : '');

// What the chosen old-player rule means for the player, shown under the picker.
const OLD_PLAYER_HINT = {
  include: 'Every registered player can take this bonus.',
  since_start:
    'Accounts opened before the start date (or before the bonus is created, when it has no start date) see the offer but cannot claim it.',
  days: 'Accounts older than this many days at the time of claiming see the offer but cannot claim it.',
};

export default function AdminBonusesPage() {
  // In the Demo section campaigns are a copy of live's, refreshed from live:
  // they can be granted to demo players and revoked, but are edited on live.
  const demo = isDemoPath(usePathname());
  const { data: bonuses, loading, reload } = useAdminData('/api/v1/admin/bonuses');
  const { data: stats, reload: reloadStats } = useAdminData('/api/v1/admin/bonuses/stats');
  // `view=options`: the picker needs names only, not each affiliate's
  // lifetime player money figures (which the full list computes).
  const { data: affiliateData } = useAdminData('/api/v1/admin/affiliates?limit=1000&view=options');
  const affiliates = Array.isArray(affiliateData)
    ? affiliateData
    : affiliateData?.records ?? [];
  const [tab, setTab] = useState('campaigns');
  const { data: issued, loading: issuedLoading, reload: reloadIssued } = useAdminData(
    '/api/v1/admin/bonuses/issued',
  );
  // Coupon-code redemptions: who typed which code, and what it paid out.
  const {
    data: redemptions,
    loading: redemptionsLoading,
    reload: reloadRedemptions,
  } = useAdminData('/api/v1/admin/bonuses/redemptions');

  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyBonus);
  const [selectedAffiliates, setSelectedAffiliates] = useState([]);
  const [busy, setBusy] = useState(false);
  const [granting, setGranting] = useState(null); // the bonus being granted
  const [grant, setGrant] = useState({ userId: '', amount: '', notes: '' });

  const refreshAll = () => {
    reload();
    reloadStats();
    reloadIssued();
    reloadRedemptions();
  };

  const save = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast.error('Internal name is required');
      return;
    }
    if (
      form.is_new_player_only &&
      form.old_player_rule === 'days' &&
      !(Number(form.new_player_days) >= 1)
    ) {
      toast.error('Days since registration must be at least 1');
      return;
    }
    if (form.affiliate_rule !== 'all' && selectedAffiliates.length === 0) {
      toast.error('Select at least one affiliate for this rule');
      return;
    }
    setBusy(true);
    // Empty strings → null so the backend clears optional numerics/dates.
    const { old_player_rule, affiliate_rule, ...fields } = form;
    const payload = {
      ...fields,
      // An empty exclude list is the persisted representation of "all".
      affiliate_rule: affiliate_rule === 'include' ? 'include' : 'exclude',
      // 0 = "registered before this bonus starts"; N = "more than N days ago".
      new_player_days: old_player_rule === 'days' ? Number(form.new_player_days) : 0,
      max_bonus_cap: form.max_bonus_cap === '' ? null : form.max_bonus_cap,
      total_budget: form.total_budget === '' ? null : form.total_budget,
      per_user_limit: form.per_user_limit === '' ? null : form.per_user_limit,
      claim_min_balance: form.claim_min_balance === '' ? null : form.claim_min_balance,
      claim_min_wagering: form.claim_min_wagering === '' ? null : form.claim_min_wagering,
      claim_min_deposit_total:
        form.claim_min_deposit_total === '' ? null : form.claim_min_deposit_total,
      promo_code: form.promo_code?.trim() || null,
      start_date: form.start_date || null,
      end_date: form.end_date || null,
    };
    try {
      let bonusId = editing;
      if (editing === 'new') {
        const created = await adminApi('/api/v1/admin/bonuses/create', { method: 'POST', body: JSON.stringify(payload) });
        bonusId = created.id;
        toast.success('Bonus created');
      } else {
        await adminApi(`/api/v1/admin/bonuses/${editing}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast.success('Bonus updated');
      }
      await adminApi(`/api/v1/admin/bo/bonuses/${bonusId}/excluded-affiliates`, {
        method: 'PUT',
        body: JSON.stringify({
          affiliate_ids: affiliate_rule === 'all' ? [] : selectedAffiliates,
        }),
      });
      setEditing(null);
      refreshAll();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (row, status) => {
    try {
      await adminApi(`/api/v1/admin/bonuses/${row.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      toast.success(status === 'active' ? 'Bonus activated' : `Bonus ${status}`);
      reload();
      reloadStats();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const duplicate = async (row) => {
    try {
      await adminApi(`/api/v1/admin/bonuses/${row.id}/duplicate`, { method: 'POST' });
      toast.success('Duplicated as a draft');
      reload();
      reloadStats();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const remove = async (row) => {
    if (!window.confirm(`Delete "${row.display_title || row.name}"? Awarded bonuses keep their history.`)) return;
    try {
      await adminApi(`/api/v1/admin/bonuses/${row.id}`, { method: 'DELETE' });
      toast.success('Bonus deleted');
      refreshAll();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const submitGrant = async (e) => {
    e.preventDefault();
    if (!grant.userId) {
      toast.error('Enter a player Member ID');
      return;
    }
    setBusy(true);
    try {
      const res = await adminApi(`/api/v1/admin/bonuses/${granting.id}/grant`, {
        method: 'POST',
        body: JSON.stringify({ userId: grant.userId, amount: grant.amount || null, notes: grant.notes }),
      });
      toast.success(`Granted ${inr(res.amount)} to user #${grant.userId}`);
      setGranting(null);
      setGrant({ userId: '', amount: '', notes: '' });
      refreshAll();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (row) => {
    if (!window.confirm('Revoke this bonus and claw back any locked funds?')) return;
    try {
      await adminApi(`/api/v1/admin/bonuses/issued/${row.id}/revoke`, { method: 'POST' });
      toast.success('Bonus revoked');
      reloadIssued();
    } catch (err) {
      toast.error(err.message);
    }
  };

  // Mint a fresh, unused code into the form. Server-side generation keeps the
  // uniqueness check (and the unambiguous alphabet) in one place.
  const generateCode = async () => {
    try {
      const res = await adminApi('/api/v1/admin/bonuses/generate-code', {
        method: 'POST',
        body: JSON.stringify({ length: 8 }),
      });
      setForm((f) => ({ ...f, promo_code: res.code, claim_method: 'code' }));
      toast.success(`Generated ${res.code}`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const copyCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      toast.success(`Copied ${code}`);
    } catch {
      toast.error('Could not copy the code');
    }
  };

  const openCreate = () => {
    setSelectedAffiliates([]);
    setForm(emptyBonus);
    setEditing('new');
  };

  const openEdit = async (r) => {
    let affiliateIds = [];
    try {
      const result = await adminApi(
        `/api/v1/admin/bo/bonuses/${r.id}/excluded-affiliates`,
      );
      affiliateIds = result?.excluded ?? [];
    } catch (err) {
      toast.error(`Could not load affiliate rule: ${err.message}`);
    }
    setSelectedAffiliates(affiliateIds);
    setForm({
      name: r.name,
      display_title: r.display_title || '',
      description: r.description || '',
      bonus_type: r.bonus_type,
      value_type: r.value_type,
      value_amount: r.value_amount,
      min_deposit: r.min_deposit,
      max_bonus_cap: r.max_bonus_cap ?? '',
      referrer_reward: r.referrer_reward ?? 0,
      wagering_multiplier: r.wagering_multiplier,
      credit_target: r.credit_target,
      status: r.status,
      claim_method: r.claim_method,
      promo_code: r.promo_code || '',
      per_user_limit: r.per_user_limit ?? '',
      total_budget: r.total_budget ?? '',
      bonus_validity_days: r.bonus_validity_days ?? 30,
      affiliate_rule:
        affiliateIds.length === 0 ? 'all' : (r.affiliate_rule || 'exclude'),
      is_new_player_only: !!r.is_new_player_only,
      old_player_rule: r.new_player_days > 0 ? 'days' : 'since_start',
      new_player_days: r.new_player_days > 0 ? r.new_player_days : 7,
      claim_min_balance: r.claim_min_balance ?? '',
      claim_min_wagering: r.claim_min_wagering ?? '',
      claim_min_deposit_total: r.claim_min_deposit_total ?? '',
      start_date: toLocalInput(r.start_date),
      end_date: toLocalInput(r.end_date),
    });
    setEditing(r.id);
  };

  const columns = [
    {
      key: 'name',
      label: 'Bonus',
      render: (r) => (
        <div>
          <p className="font-medium text-white">{r.display_title || r.name}</p>
          <p className="text-xs text-slate-500">{r.name}</p>
          {r.is_new_player_only && (
            <span
              className="mt-1 inline-block whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-400 ring-1 ring-amber-500/30"
              title={
                r.new_player_days > 0
                  ? `Old players excluded: accounts older than ${r.new_player_days} days`
                  : 'Old players excluded: accounts registered before the bonus started'
              }
            >
              New players only
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'bonus_type',
      label: 'Type',
      render: (r) => <span className="text-slate-300">{typeMeta(r.bonus_type).label}</span>,
      filter: 'select',
      filterLabel: 'Type',
      filterAccessor: (r) => typeMeta(r.bonus_type).label,
    },
    {
      key: 'value_amount',
      label: 'Reward',
      render: (r) => (
        <div>
          <span className="font-medium text-white">
            {r.value_type === 'percentage' ? `${r.value_amount}%` : inr(r.value_amount)}
          </span>
          {r.bonus_type === 'referral' && r.referrer_reward > 0 && (
            <span className="block text-xs text-slate-500">referrer {inr(r.referrer_reward)}</span>
          )}
        </div>
      ),
    },
    {
      key: 'promo_code',
      label: 'Coupon',
      render: (r) =>
        r.promo_code ? (
          <div>
            <button
              type="button"
              onClick={() => copyCode(r.promo_code)}
              title="Copy code"
              className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-xs font-semibold tracking-wider text-indigo-300 transition hover:bg-indigo-500/20"
            >
              {r.promo_code}
            </button>
            <span className="mt-0.5 block text-xs text-slate-500">
              {r.redeemed_count} redeemed
            </span>
          </div>
        ) : (
          <span className="text-xs text-slate-600">—</span>
        ),
    },
    {
      key: 'credit_target',
      label: 'Credits',
      render: (r) => (
        <span className="inline-flex items-center gap-1 text-xs text-slate-400">
          {r.credit_target === 'main' ? <Wallet className="h-3 w-3" /> : <Gift className="h-3 w-3" />}
          {r.credit_target === 'main' ? 'Main (cash)' : `Bonus · ${r.wagering_multiplier}×`}
        </span>
      ),
    },
    {
      key: 'total_awarded',
      label: 'Awarded',
      render: (r) => (
        <div>
          <span className="text-slate-300">{inr(r.total_awarded)}</span>
          <span className="block text-xs text-slate-500">{r.total_claims} claims</span>
        </div>
      ),
    },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} />, filter: 'select' },
    {
      key: 'actions',
      label: '',
      render: (r) => (
        <div className="flex justify-end gap-1.5">
          {!demo && (r.status === 'active' ? (
            <Button variant="secondary" size="sm" icon={Pause} onClick={() => setStatus(r, 'paused')} title="Pause">
              Pause
            </Button>
          ) : (
            <Button variant="success" size="sm" icon={Play} onClick={() => setStatus(r, 'active')} title="Activate">
              Activate
            </Button>
          ))}
          <Button
            variant="secondary"
            size="sm"
            icon={Send}
            onClick={() => { setGranting(r); setGrant({ userId: '', amount: '', notes: '' }); }}
            title={demo ? 'Grant to a demo player' : 'Grant to a player'}
          >
            Grant
          </Button>
          {!demo && (
            <>
              <Button variant="secondary" size="sm" icon={Pencil} onClick={() => openEdit(r)} title="Edit">
                Edit
              </Button>
              <Button variant="secondary" size="sm" icon={Copy} onClick={() => duplicate(r)} title="Duplicate" />
              <Button variant="secondary" size="sm" icon={Trash2} onClick={() => remove(r)} title="Delete" />
            </>
          )}
        </div>
      ),
    },
  ];

  const issuedColumns = [
    { key: 'username', label: 'Player', render: (r) => (
      <div>
        <p className="font-medium text-white">{r.username}</p>
        <p className="text-xs text-slate-500">#{r.user_id}</p>
      </div>
    ) },
    { key: 'bonus', label: 'Bonus', render: (r) => <span className="text-slate-300">{r.bonus}</span> },
    { key: 'source', label: 'Source', render: (r) => <span className="capitalize text-slate-400">{r.source}</span>, filter: 'select' },
    { key: 'amount', label: 'Amount', render: (r) => <span className="font-medium text-white">{inr(r.amount)}</span> },
    {
      key: 'wagering',
      label: 'Wagering',
      render: (r) =>
        r.wagering_required > 0 ? (
          <span className="text-xs text-slate-400">
            {inr(r.wagering_completed)} / {inr(r.wagering_required)}
          </span>
        ) : (
          <span className="text-xs text-slate-500">—</span>
        ),
    },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} />, filter: 'select' },
    { key: 'created_at', label: 'Granted', render: (r) => <span className="text-xs text-slate-500">{fmtDate(r.created_at)}</span>, filter: 'date' },
    {
      key: 'actions',
      label: '',
      render: (r) =>
        r.status === 'active' ? (
          <div className="flex justify-end">
            <Button variant="secondary" size="sm" icon={Ban} onClick={() => revoke(r)} title="Revoke & claw back">
              Revoke
            </Button>
          </div>
        ) : null,
    },
  ];

  const redemptionColumns = [
    {
      key: 'username',
      label: 'Player',
      render: (r) => (
        <div>
          <p className="font-medium text-white">{r.username}</p>
          <p className="text-xs text-slate-500">#{r.user_id}</p>
        </div>
      ),
    },
    {
      key: 'code',
      label: 'Code',
      render: (r) =>
        r.code ? (
          <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono text-xs font-semibold tracking-wider text-indigo-300">
            {r.code}
          </span>
        ) : (
          <span className="text-xs text-slate-600">—</span>
        ),
      filter: 'select',
    },
    { key: 'bonus', label: 'Campaign', render: (r) => <span className="text-slate-300">{r.bonus}</span> },
    {
      key: 'amount',
      label: 'Amount',
      render: (r) => <span className="font-medium text-white">{inr(r.amount)}</span>,
    },
    {
      key: 'wagering',
      label: 'Wagering',
      render: (r) =>
        r.wagering_required > 0 ? (
          <span className="text-xs text-slate-400">
            {inr(r.wagering_completed)} / {inr(r.wagering_required)}
          </span>
        ) : (
          <span className="text-xs text-slate-500">—</span>
        ),
    },
    { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} />, filter: 'select' },
    {
      key: 'redeemed_at',
      label: 'Redeemed',
      render: (r) => <span className="text-xs text-slate-500">{fmtDate(r.redeemed_at)}</span>,
      filter: 'date',
    },
  ];

  const isPercent = form.value_type === 'percentage';
  const meta = typeMeta(form.bonus_type);

  return (
    <AdminShell
      title="Bonuses & Promotions"
      subtitle={
        demo
          ? 'Live campaigns, copied into demo — grant and revoke them on demo players'
          : 'Fully controllable, money-based bonus engine'
      }
      actions={
        demo ? null : (
          <Button icon={Plus} onClick={openCreate}>Add bonus</Button>
        )
      }
    >
      {demo && (
        <div className="mb-5 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-100">
          Campaigns here are a copy of the live console&apos;s and refresh from it automatically. Create,
          edit or pause campaigns in the live console; totals, claims and grants on this page are demo only.
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:mb-6 sm:gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Campaigns" value={stats?.total ?? '—'} icon={Gift} accent="brand" />
        <StatCard label="Active now" value={stats?.active ?? '—'} icon={Play} accent="emerald" />
        <StatCard label="Total awarded" value={stats ? inr(stats.total_awarded) : '—'} icon={Wallet} accent="sky" />
        <StatCard label="Total claims" value={stats?.total_claims ?? '—'} icon={Users} accent="rose" />
        <StatCard
          label="Coupon redemptions"
          value={redemptions?.length ?? '—'}
          icon={Ticket}
          accent="amber"
        />
      </div>

      {/* Section switcher: full width, equal tabs, same look as the cashier
          status tabs. Counts come from data this page already loads. */}
      <div
        role="tablist"
        aria-label="Bonus sections"
        className="mb-3 grid w-full grid-cols-3 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 sm:mb-4"
      >
        {[
          ['campaigns', 'Campaigns', 'Campaigns', Gift, bonuses?.length],
          ['issued', 'Issued bonuses', 'Issued', Send, issued?.length],
          ['redemptions', 'Coupon redemptions', 'Coupons', Ticket, redemptions?.length],
        ].map(([key, label, short, Icon, count]) => {
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(key)}
              className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-2 text-xs font-semibold transition sm:gap-2 sm:px-4 sm:py-2.5 sm:text-sm md:justify-between ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm shadow-black/30'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
              }`}
            >
              <span className="flex min-w-0 items-center gap-1.5 sm:gap-2">
                <Icon className={`hidden h-4 w-4 shrink-0 min-[400px]:block ${active ? 'text-white' : 'text-slate-500'}`} />
                <span className="truncate sm:hidden">{short}</span>
                <span className="hidden truncate sm:inline">{label}</span>
              </span>
              {count != null && (
                <span
                  className={`grid h-5 min-w-[1.25rem] shrink-0 place-items-center rounded-full px-1.5 text-[10px] font-bold tabular-nums sm:text-[11px] ${
                    active ? 'bg-white/20 text-white' : 'bg-slate-800 text-slate-500'
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tab === 'campaigns' && (
        <DataTable
          stickyHeader
          columns={columns}
          rows={bonuses}
          loading={loading}
          searchable
          searchKeys={['name', 'display_title', 'bonus_type', 'promo_code']}
          searchPlaceholder="Search bonuses…"
          noun="bonus"
          emptyIcon={Gift}
          emptyMessage="No bonuses configured"
        />
      )}
      {tab === 'issued' && (
        <DataTable
          stickyHeader
          columns={issuedColumns}
          rows={issued}
          loading={issuedLoading}
          searchable
          searchKeys={['username', 'bonus', 'source']}
          searchPlaceholder="Search issued bonuses…"
          noun="issued bonus"
          emptyIcon={Wallet}
          emptyMessage="No bonuses have been awarded yet"
        />
      )}
      {tab === 'redemptions' && (
        <DataTable
          stickyHeader
          columns={redemptionColumns}
          rows={redemptions}
          loading={redemptionsLoading}
          searchable
          searchKeys={['username', 'code', 'bonus']}
          searchPlaceholder="Search redemptions…"
          noun="redemption"
          emptyIcon={Ticket}
          emptyMessage="No coupon codes have been redeemed yet"
        />
      )}

      {/* --- Deep control editor --- */}
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'Add bonus' : 'Edit bonus'}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
            <Button form="bonus-form" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save bonus'}</Button>
          </>
        }
      >
        <form id="bonus-form" onSubmit={save} className="grid gap-5">
          {/* Basics */}
          <section className="grid gap-4 sm:grid-cols-2">
            <Field label="Internal name">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="welcome100" required />
            </Field>
            <Field label="Display title (shown to players)">
              <Input value={form.display_title} onChange={(e) => setForm({ ...form, display_title: e.target.value })} placeholder="Welcome Bonus ₹100" />
            </Field>
            <div className="sm:col-span-2">
              <Field label="Description">
                <Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Shown on the promotions page." />
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="Bonus type">
                <Select value={form.bonus_type} onChange={(e) => setForm({ ...form, bonus_type: e.target.value })}>
                  {BONUS_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </Select>
              </Field>
              {meta.hint && <p className="mt-1.5 text-xs text-indigo-300/80">{meta.hint}</p>}
            </div>
          </section>

          <hr className="border-slate-800" />

          {/* Reward & money */}
          <section>
            <p className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <Percent className="h-3.5 w-3.5" /> Reward &amp; money
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Value type">
                <Select value={form.value_type} onChange={(e) => setForm({ ...form, value_type: e.target.value })}>
                  <option value="fixed">Fixed (₹)</option>
                  <option value="percentage">Percentage (%)</option>
                </Select>
              </Field>
              <Field label={isPercent ? 'Percentage' : 'Amount (₹)'}>
                <Input type="number" step="0.01" value={form.value_amount} onChange={(e) => setForm({ ...form, value_amount: e.target.value })} />
              </Field>
              <Field label="Min deposit / qualifying amount (₹)">
                <Input type="number" step="0.01" value={form.min_deposit} onChange={(e) => setForm({ ...form, min_deposit: e.target.value })} />
              </Field>
              <Field label="Max bonus cap (₹, blank = no cap)">
                <Input type="number" step="0.01" value={form.max_bonus_cap} onChange={(e) => setForm({ ...form, max_bonus_cap: e.target.value })} placeholder="No cap" />
              </Field>
              {form.bonus_type === 'referral' && (
                <Field label="Referrer reward (₹)">
                  <Input type="number" step="0.01" value={form.referrer_reward} onChange={(e) => setForm({ ...form, referrer_reward: e.target.value })} />
                </Field>
              )}
              <Field label="Credits to">
                <Select value={form.credit_target} onChange={(e) => setForm({ ...form, credit_target: e.target.value })}>
                  <option value="bonus">Bonus balance (locked, needs wagering)</option>
                  <option value="main">Main balance (instantly withdrawable)</option>
                </Select>
              </Field>
              {form.credit_target === 'bonus' && (
                <Field label="Wagering multiplier (×)">
                  <Input type="number" step="0.5" value={form.wagering_multiplier} onChange={(e) => setForm({ ...form, wagering_multiplier: e.target.value })} />
                </Field>
              )}
            </div>
          </section>

          <hr className="border-slate-800" />

          {/* Limits & budget */}
          <section>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Limits &amp; budget</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Max per user (blank = unlimited)">
                <Input type="number" value={form.per_user_limit} onChange={(e) => setForm({ ...form, per_user_limit: e.target.value })} placeholder="Unlimited" />
              </Field>
              <Field label="Total budget cap (₹, blank = uncapped)">
                <Input type="number" step="0.01" value={form.total_budget} onChange={(e) => setForm({ ...form, total_budget: e.target.value })} placeholder="Uncapped" />
              </Field>
              <Field label="Bonus validity (days)">
                <Input type="number" value={form.bonus_validity_days} onChange={(e) => setForm({ ...form, bonus_validity_days: e.target.value })} />
              </Field>
              <Field label="Claim method">
                <Select value={form.claim_method} onChange={(e) => setForm({ ...form, claim_method: e.target.value })}>
                  <option value="auto">Automatic (fires on its trigger)</option>
                  <option value="manual">Manual (admin grants it)</option>
                  <option value="code">Promo code</option>
                  <option value="opt_in">Opt-in</option>
                </Select>
              </Field>
              {(form.claim_method === 'code' || form.promo_code) && (
                <div className="sm:col-span-2">
                  <Field label="Coupon code">
                    <div className="flex gap-2">
                      <Input
                        value={form.promo_code}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            // Codes are stored upper-case and space-free so the
                            // player's input always matches however they type it.
                            promo_code: e.target.value.toUpperCase().replace(/\s+/g, ''),
                          })
                        }
                        placeholder="WELCOME100"
                        className="font-mono tracking-wider"
                      />
                      <Button type="button" variant="secondary" icon={RefreshCw} onClick={generateCode}>
                        Generate
                      </Button>
                    </div>
                  </Field>
                  <p className="mt-1.5 text-xs text-indigo-300/80">
                    Players enter this on their Bonus page to claim it. Codes are
                    unique across campaigns and each player can redeem a code once
                    {form.per_user_limit > 1 ? ` (up to ${form.per_user_limit}× here)` : ''}.
                  </p>
                </div>
              )}
            </div>
          </section>

          <hr className="border-slate-800" />

          {/* Affiliate eligibility */}
          <section>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Affiliate eligibility
            </p>
            <Field label="Include affiliate players in this bonus?">
              <Select
                value={form.affiliate_rule}
                onChange={(e) => {
                  const rule = e.target.value;
                  setForm({ ...form, affiliate_rule: rule });
                  if (rule === 'all') setSelectedAffiliates([]);
                }}
              >
                <option value="all">Yes — include all affiliates</option>
                <option value="include">Yes — include only selected affiliates</option>
                <option value="exclude">No — exclude selected affiliates</option>
              </Select>
            </Field>

            {form.affiliate_rule !== 'all' && (
              <div className="mt-3">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <p className="text-xs text-slate-400">
                    Select affiliates ({selectedAffiliates.length} selected)
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setSelectedAffiliates(
                        selectedAffiliates.length === affiliates.length
                          ? []
                          : affiliates.map((affiliate) => affiliate.id),
                      )
                    }
                  >
                    {selectedAffiliates.length === affiliates.length
                      ? 'Unselect all'
                      : 'Select all'}
                  </Button>
                </div>
                {affiliates.length === 0 ? (
                  <p className="rounded-lg border border-slate-800 p-4 text-sm text-slate-500">
                    No affiliates are available.
                  </p>
                ) : (
                  <div className="max-h-44 divide-y divide-slate-800 overflow-y-auto rounded-lg border border-slate-800">
                    {affiliates.map((affiliate) => (
                      <label
                        key={affiliate.id}
                        className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800/50"
                      >
                        <input
                          type="checkbox"
                          checked={selectedAffiliates.includes(affiliate.id)}
                          onChange={() =>
                            setSelectedAffiliates((current) =>
                              current.includes(affiliate.id)
                                ? current.filter((id) => id !== affiliate.id)
                                : [...current, affiliate.id],
                            )
                          }
                          className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-indigo-500"
                        />
                        <span>
                          {affiliate.name || affiliate.email || `Affiliate ${affiliate.id}`}
                          {affiliate.code ? (
                            <span className="ml-1 font-mono text-xs text-slate-500">
                              ({affiliate.code})
                            </span>
                          ) : null}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            )}
            <p className="mt-2 text-xs text-indigo-300/80">
              {form.affiliate_rule === 'all'
                ? 'Players from every affiliate, plus direct signups, can receive this bonus.'
                : form.affiliate_rule === 'include'
                  ? 'Only players referred by the selected affiliates can receive this bonus.'
                  : 'Players referred by the selected affiliates cannot receive this bonus; all others can.'}
            </p>
          </section>

          <hr className="border-slate-800" />

          {/* Old players */}
          <section>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Old players</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Old players">
                <Select
                  value={form.is_new_player_only ? 'exclude' : 'include'}
                  onChange={(e) => setForm({ ...form, is_new_player_only: e.target.value === 'exclude' })}
                >
                  <option value="include">Include (every player can claim)</option>
                  <option value="exclude">Exclude (new registrations only)</option>
                </Select>
              </Field>
              {form.is_new_player_only && (
                <Field label="Who counts as old">
                  <Select value={form.old_player_rule} onChange={(e) => setForm({ ...form, old_player_rule: e.target.value })}>
                    <option value="since_start">Registered before this bonus starts</option>
                    <option value="days">Registered more than N days ago</option>
                  </Select>
                </Field>
              )}
              {form.is_new_player_only && form.old_player_rule === 'days' && (
                <Field label="Days since registration (N)">
                  <Input type="number" min="1" value={form.new_player_days} onChange={(e) => setForm({ ...form, new_player_days: e.target.value })} />
                </Field>
              )}
            </div>
            <p className="mt-1.5 text-xs text-indigo-300/80">
              {OLD_PLAYER_HINT[form.is_new_player_only ? form.old_player_rule : 'include']}
            </p>
          </section>

          <hr className="border-slate-800" />

          {/* Claim conditions */}
          <section>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Claim conditions</p>
            <p className="mb-3 text-xs text-slate-400">
              What a player must have before they can claim. Blank = no requirement. Players see the
              offer with a disabled Claim button until every condition is met; wagering and deposits
              only count between the start and end dates below.
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Min real balance (₹)">
                <Input type="number" step="0.01" min="0" value={form.claim_min_balance} onChange={(e) => setForm({ ...form, claim_min_balance: e.target.value })} placeholder="None" />
              </Field>
              <Field label="Min wagered during offer (₹)">
                <Input type="number" step="0.01" min="0" value={form.claim_min_wagering} onChange={(e) => setForm({ ...form, claim_min_wagering: e.target.value })} placeholder="None" />
              </Field>
              <Field label="Min deposited during offer (₹)">
                <Input type="number" step="0.01" min="0" value={form.claim_min_deposit_total} onChange={(e) => setForm({ ...form, claim_min_deposit_total: e.target.value })} placeholder="None" />
              </Field>
            </div>
          </section>

          <hr className="border-slate-800" />

          {/* Schedule & status */}
          <section>
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">Schedule &amp; status</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts (blank = immediately)">
                <Input type="datetime-local" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
              </Field>
              <Field label="Ends (blank = never)">
                <Input type="datetime-local" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Status">
                  <Select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                    <option value="draft">Draft (hidden, not firing)</option>
                    <option value="active">Active (live)</option>
                    <option value="paused">Paused (temporarily off)</option>
                    <option value="expired">Expired</option>
                  </Select>
                </Field>
              </div>
            </div>
          </section>
        </form>
      </Modal>

      {/* --- Manual grant --- */}
      <Modal
        open={!!granting}
        onClose={() => setGranting(null)}
        title={granting ? `Grant "${granting.display_title || granting.name}"` : 'Grant bonus'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setGranting(null)}>Cancel</Button>
            <Button form="grant-form" type="submit" disabled={busy}>{busy ? 'Granting…' : 'Grant bonus'}</Button>
          </>
        }
      >
        <form id="grant-form" onSubmit={submitGrant} className="grid gap-4">
          <p className="text-sm text-slate-400">
            Pushes this bonus straight to a player's wallet, honoring its credit target and wagering rules.
          </p>
          <Field label="Member ID">
            <Input type="text" inputMode="numeric" value={grant.userId} onChange={(e) => setGrant({ ...grant, userId: e.target.value })} placeholder="e.g. 10000011" required />
          </Field>
          <Field label="Amount override (₹, blank = the bonus's configured value)">
            <Input type="number" step="0.01" value={grant.amount} onChange={(e) => setGrant({ ...grant, amount: e.target.value })} placeholder={granting ? String(granting.value_amount) : ''} />
          </Field>
          <Field label="Note (optional)">
            <Input value={grant.notes} onChange={(e) => setGrant({ ...grant, notes: e.target.value })} placeholder="Reason / campaign" />
          </Field>
        </form>
      </Modal>
    </AdminShell>
  );
}
