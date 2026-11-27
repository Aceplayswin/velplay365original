'use client';

/**
 * Small presentational pieces shared by the portal extensions, styled to match
 * the existing glass cards so the new panels sit naturally beside the old ones.
 */

export const card =
  'glass rounded-2xl bg-white/70 dark:bg-slate-900/70 border border-slate-200/60 dark:border-slate-800/80 shadow-sm dark:shadow-none transition-colors duration-300';

export function Panel({ title, subtitle, icon: Icon, actions, children, className = '' }) {
  return (
    <section className={`${card} ${className}`}>
      {(title || actions) && (
        <div className="flex flex-col gap-3 border-b border-slate-100 p-5 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-800 dark:text-slate-100">
              {Icon && <Icon className="h-4 w-4 text-brand-600" />}
              <span>{title}</span>
            </h3>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-400 dark:text-slate-500">{subtitle}</p>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Metric({ label, value, hint, tone = 'default', icon: Icon }) {
  const tones = {
    default: 'text-slate-900 dark:text-slate-100',
    good: 'text-emerald-600 dark:text-emerald-400',
    bad: 'text-rose-600 dark:text-rose-400',
    brand: 'text-brand-600 dark:text-brand-400',
    info: 'text-sky-600 dark:text-sky-400',
  };
  return (
    <div className={`${card} p-4`}>
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          {label}
        </span>
        {Icon && <Icon className="h-4 w-4 text-slate-300 dark:text-slate-600" />}
      </div>
      <div className={`mt-2 font-display text-xl font-black ${tones[tone] || tones.default}`}>
        {value}
      </div>
      {hint && <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">{hint}</div>}
    </div>
  );
}

export function Chip({ active, onClick, children, count }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
        active
          ? 'border border-slate-200 bg-white text-slate-900 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100'
          : 'border border-transparent bg-slate-100 text-slate-500 hover:text-slate-800 dark:bg-slate-800/60 dark:text-slate-400 dark:hover:text-slate-200'
      }`}
    >
      {children}
      {count != null && (
        <span className={`rounded-full px-1.5 text-[10px] font-bold ${
          active ? 'bg-brand-500/15 text-brand-700 dark:text-brand-400'
            : 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
        }`}
        >
          {count}
        </span>
      )}
    </button>
  );
}

const BADGE_TONES = {
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/20 dark:text-emerald-400 dark:border-emerald-900/30',
  amber: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/20 dark:text-amber-400 dark:border-amber-900/30',
  red: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/20 dark:text-rose-400 dark:border-rose-900/30',
  blue: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/20 dark:text-sky-400 dark:border-sky-900/30',
  violet: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/20 dark:text-violet-400 dark:border-violet-900/30',
  slate: 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  brand: 'bg-brand-500/10 text-brand-700 border-brand-400/30 dark:text-brand-400',
};

export function Badge({ tone = 'slate', children, className = '' }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${BADGE_TONES[tone] || BADGE_TONES.slate} ${className}`}>
      {children}
    </span>
  );
}

export function SecondaryButton({ children, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function PrimaryButton({ children, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-brand-400 to-brand-600 px-3.5 py-2 text-xs font-bold text-black shadow-sm transition-all hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export const inputClass =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:border-brand-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
