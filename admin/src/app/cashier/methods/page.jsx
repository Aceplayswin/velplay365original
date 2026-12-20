'use client';

/**
 * Payment Methods — reference screens `/registerpaymentmethod` and
 * `/Paymentmethodlist` merged into one list-plus-form page.
 *
 * These rows are the PLATFORM's own receiving accounts — the UPI ID, bank
 * account or wallet a player sends money to — not anything belonging to a
 * player. The form therefore asks only for what the player must be shown.
 *
 * It is driven by the Type select: only the destination fields for the chosen
 * type are shown (UPI → UPI ID + QR code; bank → the receiving account; crypto
 * → network + wallet address; e-wallet → wallet id), and the player's deposit
 * page renders exactly that block under the method they pick. The API stores
 * the other types' fields as NULL (backoffice_reports.DESTINATION_FIELDS), so
 * what the admin sees and what the player is told can never disagree.
 *
 * Deliberately NOT here: a logo (no deposit page renders one), per-country and
 * per-currency lists (Front End Configuration Rules owns that gating, per
 * method), and a withdrawal toggle (payouts do not read this table).
 */

import { Smartphone, Landmark, Bitcoin, Wallet, CreditCard, CircleDot, Pencil } from 'lucide-react';
import CrudPage from '@/components/admin/CrudPage';
import { StatusBadge, CardAction, inr } from '@/components/admin/AdminShell';
import { MiniGrid } from '@/components/admin/DetailUI';

const TYPE_LABELS = {
  upi: 'UPI',
  bank: 'Bank account',
  crypto: 'Crypto wallet',
  wallet: 'E-wallet',
  card: 'Card',
  other: 'Other',
};

// Icon + tint per method type, for the tile in the name cell and phone card.
const TYPE_STYLE = {
  upi: { icon: Smartphone, tone: 'bg-indigo-500/10 text-indigo-300 ring-indigo-500/25' },
  bank: { icon: Landmark, tone: 'bg-sky-500/10 text-sky-300 ring-sky-500/25' },
  crypto: { icon: Bitcoin, tone: 'bg-amber-500/10 text-amber-300 ring-amber-500/25' },
  wallet: { icon: Wallet, tone: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/25' },
  card: { icon: CreditCard, tone: 'bg-fuchsia-500/10 text-fuchsia-300 ring-fuchsia-500/25' },
  other: { icon: CircleDot, tone: 'bg-slate-500/10 text-slate-300 ring-slate-500/25' },
};
const typeStyle = (t) => TYPE_STYLE[t] ?? TYPE_STYLE.other;
const typeLabel = (t) => TYPE_LABELS[t] ?? t ?? '—';

const isType = (...types) => (form) => types.includes(form.method_type);

// What the player is told to pay into, compressed to one cell. Account numbers
// and wallet addresses are shortened: the full value is one Edit click away and
// does not belong in a table read over a shoulder.
function destinationSummary(r) {
  switch (r.method_type) {
    case 'upi':
      return r.upi_id || (r.qr_image_url ? 'QR code' : null);
    case 'bank': {
      if (!r.account_number) return null;
      return `${r.bank_name || 'Bank'} · A/C ••••${String(r.account_number).slice(-4)}`;
    }
    case 'crypto': {
      if (!r.wallet_address) return null;
      const addr = String(r.wallet_address);
      const short = addr.length > 14 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
      return r.crypto_network ? `${r.crypto_network} · ${short}` : short;
    }
    case 'wallet':
      return r.account_number || null;
    default:
      return null;
  }
}

const limits = (r) =>
  r.max_amount !== null && r.max_amount !== undefined
    ? `${inr(r.min_amount)} – ${inr(r.max_amount)}`
    : `${inr(r.min_amount)}+`;

function TypeTile({ type, size = 'h-9 w-9' }) {
  const { icon: Icon, tone } = typeStyle(type);
  return (
    <span className={`grid ${size} shrink-0 place-items-center rounded-lg ring-1 ring-inset ${tone}`}>
      <Icon className="h-4 w-4" />
    </span>
  );
}

// Name cell: type tile, name, then code and id underneath.
function MethodCell({ r }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <TypeTile type={r.method_type} />
      <div className="min-w-0">
        <p className="truncate font-semibold text-white">{r.name}</p>
        <p className="truncate font-mono text-[11px] text-slate-500">
          {r.code} · #{r.id}
        </p>
      </div>
    </div>
  );
}

const COLUMNS = [
  { key: 'name', label: 'Method', render: (r) => <MethodCell r={r} /> },
  {
    key: 'method_type',
    label: 'Type',
    render: (r) => (
      <span className="whitespace-nowrap rounded-md bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-200">
        {typeLabel(r.method_type)}
      </span>
    ),
  },
  {
    key: 'destination',
    label: 'Player pays to',
    sortable: false,
    render: (r) => (
      <span className="font-mono text-xs text-slate-300">{destinationSummary(r) ?? '—'}</span>
    ),
  },
  {
    key: 'min_amount',
    label: 'Limits',
    render: (r) => <span className="whitespace-nowrap tabular-nums">{limits(r)}</span>,
  },
  {
    key: 'sort_order',
    label: 'Order',
    align: 'center',
    render: (r) => <span className="tabular-nums text-slate-400">{r.sort_order ?? 0}</span>,
  },
  {
    key: 'is_active',
    label: 'Status',
    render: (r) => <StatusBadge status={r.is_active ? 'active' : 'inactive'} />,
  },
];

// Phone card: tile + name/code + status, the pay-to line (wraps), then figures.
function methodCard(r, { openEdit }) {
  return (
    <>
      <div className="flex items-start gap-3">
        <TypeTile type={r.method_type} size="h-10 w-10" />
        <div className="min-w-0 flex-1">
          <p className="break-all font-semibold text-white">{r.name}</p>
          <p className="break-all font-mono text-[11px] text-slate-500">
            {r.code} · #{r.id}
          </p>
        </div>
        <div className="shrink-0">
          <StatusBadge status={r.is_active ? 'active' : 'inactive'} />
        </div>
      </div>
      <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2">
        <p className="text-[9px] font-semibold uppercase tracking-wider text-slate-500">Player pays to</p>
        <p className="mt-0.5 break-all font-mono text-xs text-slate-200">{destinationSummary(r) ?? '—'}</p>
      </div>
      <MiniGrid
        cols="grid-cols-3"
        items={[
          ['Type', typeLabel(r.method_type)],
          ['Limits', limits(r)],
          ['Order', r.sort_order ?? 0],
        ]}
      />
      <div className="mt-3 grid grid-cols-1 gap-2">
        <CardAction icon={Pencil} onClick={() => openEdit(r)}>
          Edit
        </CardAction>
      </div>
    </>
  );
}

// Label + value only. Active / Hidden count the rows on screen.
const summary = (rows, total) => {
  const active = rows.filter((r) => r.is_active).length;
  const types = new Set(rows.map((r) => r.method_type).filter(Boolean)).size;
  return [
    { label: 'Methods', value: total.toLocaleString('en-IN') },
    { label: 'Active', value: active, tone: 'text-emerald-400' },
    { label: 'Hidden', value: rows.length - active, tone: 'text-slate-400' },
    { label: 'Types', value: types },
  ];
};

// Status is a server filter (isActive) shown as chips in the table header.
const STATUS_FILTER = {
  name: 'isActive',
  items: [
    { key: '', label: 'All' },
    { key: 'true', label: 'Active', dot: 'bg-emerald-400' },
    { key: 'false', label: 'Hidden', dot: 'bg-slate-500' },
  ],
};

const FORM = [
  { name: 'name', label: 'Name', required: true, placeholder: 'e.g. Google Pay, Axis Bank, USDT' },
  {
    name: 'code',
    label: 'Code',
    required: true,
    placeholder: 'e.g. upi, axis-bank, usdt-trc20',
    hint: 'Unique key',
  },
  {
    name: 'method_type',
    label: 'Type',
    type: 'select',
    default: 'upi',
    options: Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })),
  },

  // What the player sees after picking this method — one block per type.
  {
    type: 'section',
    label: 'Shown to the player',
  },
  // UPI: the QR is what most players scan; the ID is the fallback they type.
  { key: 'upi:id', name: 'upi_id', label: 'UPI ID', required: true, placeholder: 'name@bank', showWhen: isType('upi') },
  { key: 'upi:qr', name: 'qr_image_url', label: 'UPI QR code', type: 'image', placeholder: 'https://…/qr.png', showWhen: isType('upi') },
  { key: 'upi:payee', name: 'account_name', label: 'Payee name', placeholder: 'Mahakal World Pvt Ltd', showWhen: isType('upi') },
  // Bank: the receiving account, as the player must enter it in their app.
  { key: 'bank:holder', name: 'account_name', label: 'Account holder name', required: true, placeholder: 'Mahakal World Pvt Ltd', showWhen: isType('bank') },
  { key: 'bank:number', name: 'account_number', label: 'Account number', required: true, showWhen: isType('bank') },
  { key: 'bank:ifsc', name: 'ifsc_code', label: 'IFSC code', required: true, placeholder: 'UTIB0001234', showWhen: isType('bank') },
  { key: 'bank:name', name: 'bank_name', label: 'Bank name', placeholder: 'Axis Bank', showWhen: isType('bank') },
  { key: 'bank:branch', name: 'branch_name', label: 'Branch name', showWhen: isType('bank') },
  // Crypto: the address is useless without the chain it lives on.
  {
    key: 'crypto:network',
    name: 'crypto_network',
    label: 'Network',
    placeholder: 'USDT · TRC20',
    showWhen: isType('crypto'),
  },
  {
    key: 'crypto:address',
    name: 'wallet_address',
    label: 'Wallet address',
    required: true,
    full: true,
    placeholder: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
    showWhen: isType('crypto'),
  },
  { key: 'crypto:qr', name: 'qr_image_url', label: 'Wallet QR code', type: 'image', showWhen: isType('crypto') },
  // E-wallet (Paytm wallet, etc.): identified by a wallet id or mobile number.
  { key: 'wallet:holder', name: 'account_name', label: 'Wallet holder name', showWhen: isType('wallet') },
  { key: 'wallet:number', name: 'account_number', label: 'Wallet ID / mobile number', required: true, showWhen: isType('wallet') },
  { key: 'wallet:qr', name: 'qr_image_url', label: 'Wallet QR code', type: 'image', showWhen: isType('wallet') },
  // Card / other have nothing to pay into; the instructions carry the how-to.
  {
    name: 'instructions',
    label: 'Instructions for player',
    type: 'textarea',
    full: true,
    placeholder: 'e.g. Add your username in the payment note',
  },

  // Deposit limits and ordering for this one account. Per-country / per-currency
  // gating is not here: Front End Configuration Rules owns that, per method.
  { type: 'section', label: 'Limits & availability' },
  { name: 'min_amount', label: 'Min deposit', type: 'number', default: '0' },
  { name: 'max_amount', label: 'Max deposit', type: 'number' },
  {
    name: 'sort_order',
    label: 'Sort order',
    type: 'number',
    default: '0',
    hint: 'Lower shows first',
  },
  {
    name: 'is_active',
    label: 'Show on deposit page',
    type: 'toggle',
    default: true,
  },
  // This screen only registers accounts players pay INTO, so every row it
  // saves is deposit-capable. Kept as a hidden constant rather than a toggle:
  // without it, editing a row that predates this screen would silently
  // re-save supports_deposit=false and keep it off the deposit page forever.
  { name: 'supports_deposit', type: 'hidden', value: true },
];

const FILTERS = [{ name: 'name', label: 'Name', placeholder: 'Search by name' }];

export default function PaymentMethodsPage() {
  return (
    <CrudPage
      title="Payment Methods"
      subtitle="Accounts players pay into"
      path="/api/v1/admin/bo/payment-methods"
      createPath="/api/v1/admin/bo/payment-methods/create"
      filterFields={FILTERS}
      columns={COLUMNS}
      formFields={FORM}
      tableTitle="Payment Methods"
      createLabel="Register payment method"
      itemLabel="payment method"
      summary={summary}
      statusFilter={STATUS_FILTER}
      mobileCard={methodCard}
      emptyIcon={CreditCard}
    />
  );
}
