'use client';

import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { toast } from '@/components/admin/AdminShell';

/** Small inline icon that copies `value` to the clipboard. Renders nothing for an empty value. */
export default function CopyButton({ value, label = 'Value', className = '' }) {
  const [copied, setCopied] = useState(false);
  if (value === null || value === undefined || value === '') return null;

  const copy = async (e) => {
    // Table rows can be clickable; copying shouldn't also open the row.
    e.stopPropagation();
    e.preventDefault();
    try {
      await navigator.clipboard.writeText(String(value));
      setCopied(true);
      toast.success(`${label} copied`);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      toast.error('Could not copy');
    }
  };

  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      onClick={copy}
      title={`Copy ${label.toLowerCase()}`}
      aria-label={`Copy ${label.toLowerCase()}`}
      className={`ml-1 inline-flex shrink-0 items-center rounded p-0.5 align-middle text-slate-500 transition hover:bg-white/10 hover:text-slate-200 ${className}`}
    >
      <Icon className={`h-3 w-3 ${copied ? 'text-emerald-400' : ''}`} />
    </button>
  );
}
