'use client';

export default function Error({ reset }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="font-display text-2xl font-bold text-slate-900">Something went wrong</h1>
      <p className="text-slate-500">This page could not be shown.</p>
      <button
        type="button"
        onClick={reset}
        className="rounded-lg bg-brand-500 px-4 py-2 font-semibold text-slate-900 hover:bg-brand-400"
      >
        Try again
      </button>
    </div>
  );
}
