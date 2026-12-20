'use client';

import { Input, Toggle } from '@/components/admin/AdminShell';

/**
 * Building blocks for the Global Settings screen (see memory.md):
 * SettingCard (icon-tile card, anchor id, equal height in a grid),
 * ToggleRow (boxed switch with a one-line note) and UnitInput (number with a unit).
 */

const TONES = {
  indigo: 'bg-indigo-500/10 text-indigo-400 ring-indigo-500/20',
  emerald: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/20',
  amber: 'bg-amber-500/10 text-amber-400 ring-amber-500/20',
  sky: 'bg-sky-500/10 text-sky-400 ring-sky-500/20',
  violet: 'bg-violet-500/10 text-violet-400 ring-violet-500/20',
};

export function SettingCard({ id, icon: Icon, title, tone = 'indigo', action, children, className = '' }) {
  return (
    <section
      id={id}
      className={`flex min-w-0 scroll-mt-24 flex-col rounded-xl border border-slate-800 bg-slate-900 p-4 sm:p-5 ${className}`}
    >
      <div className="mb-4 flex flex-col gap-3 border-b border-slate-800 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="flex min-w-0 items-center gap-2.5 font-semibold text-white">
          <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ring-1 ring-inset ${TONES[tone]}`}>
            <Icon className="h-4 w-4" />
          </span>
          <span className="min-w-0 break-words">{title}</span>
        </h3>
        {action}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
    </section>
  );
}

export function ToggleRow({ checked, onChange, label, hint }) {
  return (
    <div className={`min-w-0 rounded-lg border px-3 py-2.5 transition ${
      checked ? 'border-indigo-500/30 bg-indigo-500/[0.06]' : 'border-slate-800 bg-slate-950/50'
    }`}
    >
      <Toggle checked={checked} onChange={onChange} label={<span className="min-w-0 text-left">{label}</span>} />
      {hint && <p className="mt-1 pl-[2.875rem] text-[11px] leading-snug text-slate-500">{hint}</p>}
    </div>
  );
}

export function UnitInput({ unit, className = '', ...props }) {
  // Right padding sized to the unit text. Inline style, because the base input's
  // `sm:px-3.5` would beat any plain pr-* class from sm up.
  const padRight = `${Math.max(2, String(unit).length * 0.5 + 1.25)}rem`;
  return (
    <div className="relative">
      <Input type="number" {...props} style={{ paddingRight: padRight }} className={`tabular-nums ${className}`} />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-semibold text-slate-500">
        {unit}
      </span>
    </div>
  );
}
