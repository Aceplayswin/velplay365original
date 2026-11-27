// Same formats as the other panels. The programme is in INR.

/** Whole rupees stay whole. Anything else shows both decimals: ₹48,250.50, not ₹48,250.5. */
export function inr(value) {
  const amount = Number(value || 0);
  const digits = Number.isInteger(amount) ? 0 : 2;
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function num(value) {
  return Number(value || 0).toLocaleString('en-IN');
}

export function pct(value) {
  return `${Number(value || 0).toFixed(1)}%`;
}

/** "12 Mar 2024, 10:00:45 pm" */
export function fmtDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

/** "12 Mar 2024", for a period boundary that has no time. */
export function fmtDay(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** "revenue_share" becomes "Revenue Share". */
export function label(value) {
  if (!value) return '—';
  return String(value)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The deal, in the words the rest of the programme uses. */
export function plan(row) {
  if (row.commission_type === 'cpa') return `${inr(row.cpa_amount)} CPA`;
  if (row.commission_type === 'hybrid') {
    return `${pct(row.commission_rate)} + ${inr(row.cpa_amount)} hybrid`;
  }
  return `${pct(row.commission_rate)} revenue share`;
}
