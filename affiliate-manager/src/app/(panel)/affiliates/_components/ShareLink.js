'use client';

// The manager's signup link and code. Applications using either are assigned to them.

import { useEffect, useRef, useState } from 'react';
import { Copy, Share2, X } from 'lucide-react';
import { toast } from '../../../../lib/toast';
import { api } from '../../../../services/api';

const secondaryButton =
  'inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50';

function CopyRow({ label, value, children }) {
  const input = useRef(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      // Clipboard needs https or localhost, so leave it selected to copy by hand.
      input.current?.select();
      toast.error('Could not copy. Copy the selected text by hand.');
    }
  };

  return (
    <div className="mt-3">
      <p className="mb-1 text-xs font-medium text-slate-500">{label}</p>
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          readOnly
          value={value}
          aria-label={label}
          onFocus={(e) => e.target.select()}
          className="min-w-52 flex-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-700 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
        />
        <button type="button" onClick={copy} className={secondaryButton}>
          <Copy className="h-4 w-4" /> Copy
        </button>
        {children}
      </div>
    </div>
  );
}

export default function ShareLink() {
  const [invite, setInvite] = useState(null);
  const [busy, setBusy] = useState(false);
  const [canShare, setCanShare] = useState(false);

  // Only known in the browser, so checking during render would not match the server.
  useEffect(() => {
    setCanShare(typeof navigator.share === 'function');
  }, []);

  const open = async () => {
    setBusy(true);
    try {
      setInvite(await api('/invite-link'));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    try {
      await navigator.share({ title: 'Join as an affiliate', url: invite.url });
    } catch (err) {
      // AbortError just means they closed the share sheet.
      if (err.name !== 'AbortError') toast.error('Could not open sharing. Copy the link instead.');
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={open}
        disabled={busy}
        className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-4 py-2 font-semibold text-slate-900 hover:bg-brand-400 disabled:opacity-60"
      >
        <Share2 className="h-4 w-4" />
        {busy ? 'Loading…' : 'Share link'}
      </button>

      {invite && (
        <div className="w-full rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Your signup link</h2>
              <p className="mt-0.5 text-sm text-slate-500">
                Affiliates who apply through this link, or enter your code on the form, come under you.
                They appear in your list once approved.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInvite(null)}
              aria-label="Close"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <CopyRow label="Link" value={invite.url}>
            {canShare && (
              <button type="button" onClick={share} className={secondaryButton}>
                <Share2 className="h-4 w-4" /> Share
              </button>
            )}
          </CopyRow>
          <CopyRow label="Code" value={invite.code} />
        </div>
      )}
    </>
  );
}
