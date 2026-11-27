// Shared formatting. Mirrors dollara/affiliate's helpers so the consoles read
// identically — the platform is INR throughout.

/** Money, always two decimals, so a column of numbers lines up. */
export function money(value) {
  return Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function num(value) {
  return Number(value || 0).toLocaleString('en-IN');
}

export function pct(value, digits = 1) {
  return `${Number(value || 0).toFixed(digits)}%`;
}

/**
 * The Tailwind class for a signed number.
 *
 * Every P&L cell on this panel is coloured the same way, so the rule lives in
 * one place: green up, red down, neutral at exactly zero.
 */
export function signClass(value) {
  const n = Number(value || 0);
  if (n > 0) return 'text-up';
  if (n < 0) return 'text-down';
  return 'text-ink-muted';
}

// Dates are shown in full across the platform — day, month, year and a
// wall-clock time down to the second, so two events in the same minute stay
// distinguishable. `dateStyle`/`timeStyle` cannot be mixed with a `second`
// field, so the parts are spelled out explicitly.
const DATE_PARTS = { day: '2-digit', month: 'short', year: 'numeric' };
const TIME_PARTS = { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true };

/** "12 Mar 2024, 10:00:45 pm" */
export function fmtDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { ...DATE_PARTS, ...TIME_PARTS });
}

/**
 * Also the full stamp. Every timestamp off the API carries a time, and the
 * panel shows it, so `fmtDate` and `fmtDateTime` deliberately agree.
 */
export const fmtDate = fmtDateTime;

// `fmtDateTime` above renders in whichever timezone the agent's own device is
// set to, so two agents in different countries read different wall-clock
// times for the same event. Report dates use `fmtDateTimeIst` instead: the
// same instant pinned to IST, the zone the platform stores every time in, so a
// report reads the same regardless of who is looking at it.
const IST_DATE_PARTS = { ...DATE_PARTS, timeZone: 'Asia/Kolkata' };
const IST_TIME_PARTS = { ...TIME_PARTS, timeZone: 'Asia/Kolkata' };

/** Same instant as {@link fmtDateTime}, always in IST. */
export function fmtDateTimeIst(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { ...IST_DATE_PARTS, ...IST_TIME_PARTS });
}

/** "12 Mar 2024" — only where there is genuinely no time, like a range label. */
export function fmtDateOnly(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', DATE_PARTS);
}

/** "10:00:45 pm" — the time half, when the date is already shown alongside. */
export function fmtTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', TIME_PARTS);
}

/** `MM/DD/YYYY`, the format the panel's period control displays. */
export function fmtRangeLabel(from, to) {
  const one = (value) => {
    if (!value) return '';
    const [y, m, d] = value.split('-');
    return `${m}/${d}/${y}`;
  };
  return `${one(from)} - ${one(to)}`;
}

/** Today as `YYYY-MM-DD` in the browser's timezone, not UTC. */
export function todayIso() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

/** Title-cases a snake_case enum value for display. */
export function label(value) {
  if (!value) return '—';
  return String(value)
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
