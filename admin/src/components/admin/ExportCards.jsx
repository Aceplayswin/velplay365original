'use client';

// Shared pieces of the export pages (System > Reports and System > Database):
// the authorised download hook and the clickable cards that open SheetViewer.

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { dataEnvHeaders, getAdminToken } from '@/services/adminApi';
import { toast } from '@/components/admin/AdminShell';

// Date + time to the second, UTC, matching the stamp the API puts on the file
// it serves — the download attribute overrides that filename, so the two
// formats have to agree or the precision is lost on the way through.
export const exportStamp = () =>
  new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

/**
 * Downloads stream from the API with the admin token attached, so a download
 * is a fetch + blob rather than a plain link (a link cannot carry the
 * Authorization header). `busy` is the id of the download in flight.
 */
export function useExportDownload() {
  const [busy, setBusy] = useState(null);

  const grab = async (id, url, filename) => {
    setBusy(id);
    try {
      const res = await fetch(url, {
        // In the Demo section this exports from the demo database.
        headers: { Authorization: `Bearer ${getAdminToken()}`, ...dataEnvHeaders() },
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
      toast.success('Download started');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(null);
    }
  };

  return { busy, grab };
}

// A card that opens its viewer when clicked. Clicks on its own buttons
// (downloads) are ignored, so they still download.
export function OpenCard({ onOpen, className = '', children }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={(e) => {
        if (e.target.closest('button, a, input')) return;
        onOpen();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className={`group flex h-full min-w-0 cursor-pointer flex-col rounded-xl border border-slate-800 bg-slate-900 transition hover:border-indigo-500/40 hover:bg-slate-900/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 ${className}`}
    >
      {children}
    </div>
  );
}

// A card button: neutral by default, indigo-tinted for the main download.
export function ActionButton({ icon: Icon, primary = false, busy = false, busyLabel, onClick, children }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className={`inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold transition disabled:cursor-wait disabled:opacity-70 ${
        primary
          ? 'bg-indigo-600 text-white hover:bg-indigo-500'
          : 'border border-slate-700 text-slate-200 hover:bg-slate-800'
      }`}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
      {busy && busyLabel ? busyLabel : children}
    </button>
  );
}

// CSV + Excel as one joined control (the card itself opens the viewer).
export function FormatActions({ onCsv, onXlsx, busy, csvId, xlsxId, className = '' }) {
  const seg = 'inline-flex h-9 items-center justify-center gap-1.5 px-2 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 disabled:cursor-wait disabled:opacity-70';
  return (
    <div className={className}>
      <div className="grid grid-cols-2 divide-x divide-slate-700 overflow-hidden rounded-lg border border-slate-700">
        <button type="button" className={seg} disabled={busy === csvId} onClick={onCsv}>
          {busy === csvId
            ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
            : <Download className="h-3.5 w-3.5" />}
          CSV
        </button>
        <button type="button" className={seg} disabled={busy === xlsxId} onClick={onXlsx}>
          {busy === xlsxId
            ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
            : <Download className="h-3.5 w-3.5" />}
          Excel
        </button>
      </div>
    </div>
  );
}

export function Metric({ label, value }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/40 px-2.5 py-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="font-semibold tabular-nums text-slate-200">{value}</p>
    </div>
  );
}

export function SkeletonGrid() {
  return (
    <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="h-36 animate-pulse rounded-xl bg-slate-900" />
      ))}
    </div>
  );
}
