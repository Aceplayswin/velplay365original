// Shared building blocks for the redesigned admin pages (see memory.md):
// SummaryStrip (stat boxes), TabEmpty (empty-state card), MiniGrid (phone-card figures),
// Panel (icon-header card) and Row (label/value row).

export function SummaryStrip({ cells, cols = 'sm:grid-cols-4' }) {
  return (
    <dl className={`grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-800 bg-slate-800 ${cols}`}>
      {cells.map((c) => (
        <div key={c.label} className="min-w-0 bg-slate-900 px-3 py-2.5 sm:px-4 sm:py-3">
          <dt className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-[11px]">{c.label}</dt>
          <dd className={`mt-1 truncate text-base font-bold tabular-nums leading-tight sm:text-lg ${c.tone || 'text-white'}`}>{c.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function TabEmpty({ icon: Icon, title, hint, action }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-slate-800 bg-slate-900 px-6 py-12 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-xl bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
        <Icon className="h-6 w-6" />
      </span>
      <p className="mt-4 font-semibold text-white">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-slate-500">{hint}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/**
 * Status / filter chips with counts — use as a DataTable `toolbar` or a panel action.
 * items: [{ key, label, count, dot? }] · dot = Tailwind bg class for a status dot.
 * Phones: a 6-column grid where every row is full — 1–3 chips share one row,
 * 4 → 2×2, 5 → 3+2, 6 → 3+3, 7 → 3+3+1; a shorter last row stretches to the
 * full width. sm+: one wrapping row (the grid spans are ignored by flex).
 */
export function StatusChips({ items, value, onChange, className = '' }) {
  const n = items.length;
  const perRow = n <= 3 ? Math.max(n, 1) : n === 4 ? 2 : 3;
  const lastRowStart = n - (n % perRow || perRow);
  const lastRowCount = n - lastRowStart;
  const span = (i) => 6 / (i >= lastRowStart ? lastRowCount : perRow);
  // One segmented box (filter-bar standard): bordered, p-1, chips h-8 inside,
  // so on sm+ it is 42px tall like Select / Input / DateRangeInput.
  return (
    <div
      className={`grid w-full gap-1 rounded-lg border border-slate-700 bg-slate-950 p-1 sm:inline-flex sm:w-auto sm:flex-wrap ${className}`}
      style={{ gridTemplateColumns: 'repeat(6, minmax(0, 1fr))' }}
    >
      {items.map((c, i) => {
        const active = value === c.key;
        return (
          <button
            key={c.key}
            type="button"
            onClick={() => onChange(c.key)}
            aria-pressed={active}
            style={{ gridColumn: `span ${span(i)} / span ${span(i)}` }}
            className={`inline-flex h-8 min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold capitalize transition sm:px-3 ${
              active ? 'bg-indigo-600 text-white shadow-sm shadow-black/30' : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            {c.dot && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.dot}`} />}
            <span className="truncate">{c.label}</span>
            {c.count !== undefined && c.count !== null && (
              <span className={`tabular-nums ${active ? 'text-indigo-200' : 'text-slate-500'}`}>{Number(c.count).toLocaleString('en-IN')}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Date preset dropdown (filter-bar standard) — replaces rows of preset buttons.
 * options: [{ label, from, to }] (YYYY-MM-DD, '' for open ends). Shows the
 * option matching the current from/to, or "Custom range" when none matches.
 * Pair it with DateRangeInput for custom dates.
 */
export function PeriodSelect({ options, from, to, onChange, className = '' }) {
  const idx = options.findIndex((o) => (o.from || '') === (from || '') && (o.to || '') === (to || ''));
  return (
    <select
      aria-label="Period"
      value={idx >= 0 ? String(idx) : 'custom'}
      onChange={(e) => {
        const o = options[Number(e.target.value)];
        if (o) onChange({ from: o.from, to: o.to });
      }}
      className={`h-[42px] w-full min-w-0 cursor-pointer rounded-lg border border-slate-700 bg-slate-950 px-3 text-base font-medium text-white transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 sm:w-40 sm:flex-none sm:text-sm ${className}`}
    >
      {options.map((o, i) => (
        <option key={o.label} value={String(i)}>{o.label}</option>
      ))}
      {idx < 0 && <option value="custom" disabled>Custom range</option>}
    </select>
  );
}

/** Small label/value boxes for phone cards. */
export function MiniGrid({ items, cols = 'grid-cols-2' }) {
  return (
    <dl className={`mt-3 grid gap-px overflow-hidden rounded-lg border border-slate-800 bg-slate-800 text-xs ${cols}`}>
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0 bg-slate-950 px-2.5 py-1.5">
          <dt className="truncate text-[9px] uppercase tracking-wider text-slate-500">{label}</dt>
          <dd className="truncate font-semibold text-slate-200">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Card with an icon header and an optional action; the body is a column so footers can use mt-auto. */
export function Panel({ title, icon: Icon, action, children, className = '' }) {
  return (
    <div className={`flex min-w-0 flex-col rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <h3 className="flex min-w-0 items-center gap-2.5 font-semibold text-white">
            {Icon && (
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
                <Icon className="h-3.5 w-3.5" />
              </span>
            )}
            <span className="truncate">{title}</span>
          </h3>
          {action}
        </div>
      )}
      {children}
    </div>
  );
}

/** Label/value row; labels wrap on phones so values stay on screen. */
export function Row({ label, children, sub }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-slate-800/70 py-2 last:border-0 sm:gap-4">
      <dt className="min-w-0 text-xs text-slate-500 sm:shrink-0 sm:text-sm">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className="text-sm font-medium tabular-nums text-slate-100">{children}</span>
        {sub && <span className="block text-xs text-slate-500">{sub}</span>}
      </dd>
    </div>
  );
}
