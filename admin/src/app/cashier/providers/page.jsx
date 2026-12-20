'use client';

/**
 * Payment Providers — reference screens `/registerpaymentprovider` and
 * `/paymentproviderslist` merged into one page.
 */

import CrudPage from '@/components/admin/CrudPage';
import { StatusBadge } from '@/components/admin/AdminShell';
import { col } from '@/components/admin/Backoffice';

const COLUMNS = [
  col.number('id', 'ID'),
  col.text('name', 'Name'),
  col.text('code', 'Code'),
  col.text('api_endpoint', 'API Endpoint'),
  {
    key: 'supports_deposit',
    label: 'Deposit',
    render: (r) => (r.supports_deposit ? 'Yes' : 'No'),
  },
  {
    key: 'supports_withdrawal',
    label: 'Withdrawal',
    render: (r) => (r.supports_withdrawal ? 'Yes' : 'No'),
  },
  col.text('currencies', 'Currencies'),
  {
    key: 'is_active',
    label: 'Status',
    render: (r) => <StatusBadge status={r.is_active ? 'active' : 'inactive'} />,
  },
];

// Summary strip: label + value only (counts over the rows on screen).
const summary = (rows, total) => [
  { label: 'Providers', value: total.toLocaleString('en-IN') },
  { label: 'Active', value: rows.filter((r) => r.is_active).length, tone: 'text-emerald-400' },
  { label: 'Deposit', value: rows.filter((r) => r.supports_deposit).length },
  { label: 'Withdrawal', value: rows.filter((r) => r.supports_withdrawal).length },
];

const FORM = [
  { name: 'name', label: 'Name', required: true },
  { name: 'code', label: 'Code', required: true },
  { name: 'api_endpoint', label: 'API endpoint', full: true },
  { name: 'currencies', label: 'Currencies', placeholder: 'INR,USD' },
  { name: 'deposit_countries', label: 'Deposit countries', placeholder: 'IN,NP' },
  { name: 'withdrawal_countries', label: 'Withdrawal countries' },
  { name: 'supports_deposit', label: 'Supports deposit', type: 'toggle', default: true },
  { name: 'supports_withdrawal', label: 'Supports withdrawal', type: 'toggle', default: false },
  { name: 'is_active', label: 'Active', type: 'toggle', default: true },
];

export default function PaymentProvidersPage() {
  return (
    <CrudPage
      title="Payment Providers"
      subtitle="Payment gateways"
      path="/api/v1/admin/bo/payment-providers"
      createPath="/api/v1/admin/bo/payment-providers/create"
      filterFields={[{ name: 'name', label: 'Name', placeholder: 'Search by name' }]}
      columns={COLUMNS}
      formFields={FORM}
      tableTitle="Payment Providers"
      createLabel="Register provider"
      itemLabel="provider"
      summary={summary}
    />
  );
}
