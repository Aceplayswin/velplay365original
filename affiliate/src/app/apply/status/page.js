'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, CheckCircle2, Clock, Loader2, Search, ShieldAlert, XCircle } from 'lucide-react';
import { API_URL } from '../../../services/tenant';
import { fmtDate } from '../../../lib/format';

const STATUS = {
  approved: { icon: CheckCircle2, tone: 'text-emerald-600 bg-emerald-50 border-emerald-200', title: 'Approved & active',
    text: 'Your partner account is live. Sign in to finish onboarding and get your tracking links.' },
  pending: { icon: Clock, tone: 'text-amber-700 bg-amber-50 border-amber-200', title: 'Pending review',
    text: 'Your application is in the queue. Reviews usually complete within one business day.' },
  info_requested: { icon: Clock, tone: 'text-sky-700 bg-sky-50 border-sky-200', title: 'More information needed',
    text: 'The partner team needs a few more details. Check your email for their questions.' },
  rejected: { icon: XCircle, tone: 'text-rose-700 bg-rose-50 border-rose-200', title: 'Not approved',
    text: 'Your application was not approved this time.' },
  suspended: { icon: ShieldAlert, tone: 'text-rose-700 bg-rose-50 border-rose-200', title: 'Account suspended',
    text: 'This partner account has been suspended. Contact the partner team for details.' },
  unknown: { icon: Search, tone: 'text-slate-600 bg-slate-50 border-slate-200', title: 'No application found',
    text: 'We could not find an application for that address. Check the spelling, or apply now.' },
};

function StatusLookup() {
  const params = useSearchParams();
  const [email, setEmail] = useState(params.get('email') || '');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const check = useCallback(async (value) => {
    const address = (value ?? email).trim();
    if (!address) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${API_URL}/api/v1/affiliate/apply/status?email=${encodeURIComponent(address)}`);
      if (!res.ok) throw new Error('Could not check the status right now.');
      setResult(await res.json());
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }, [email]);

  useEffect(() => {
    const initial = params.get('email');
    if (initial) check(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meta = result ? (STATUS[result.status] || STATUS.unknown) : null;
  const Icon = meta?.icon;

  return (
    <div className="min-h-screen px-4 py-12 text-slate-800">
      <div className="mx-auto max-w-lg">
        <Link href="/" className="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-slate-800">
          <ArrowLeft className="h-4 w-4" /> Back to home
        </Link>
        <div className="glass relative border-slate-200 bg-white/80 p-8 shadow-xl">
          <h1 className="text-center font-display text-2xl font-extrabold text-slate-900">Application status</h1>
          <p className="mt-1 text-center text-sm text-slate-500">Check where your partner application stands.</p>

          <form
            onSubmit={(e) => { e.preventDefault(); check(); }}
            className="mt-6 space-y-3"
          >
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500">
              Email you applied with
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="partner@example.com"
              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm focus:border-brand-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-brand-400 to-brand-500 py-3 text-sm font-bold text-black shadow-md disabled:opacity-60"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Check status
            </button>
          </form>

          {error && <p className="mt-4 text-sm text-rose-600">{error}</p>}

          {meta && (
            <div className={`mt-6 rounded-xl border p-4 ${meta.tone}`}>
              <div className="flex items-center gap-2 font-bold">
                <Icon className="h-5 w-5" /> {meta.title}
              </div>
              <p className="mt-1 text-sm">{meta.text}</p>
              {result.applied_at && (
                <p className="mt-2 text-xs opacity-80">Applied {fmtDate(result.applied_at)}</p>
              )}
              {result.rejection_reason && (
                <p className="mt-2 text-xs"><strong>Reviewer note:</strong> {result.rejection_reason}</p>
              )}
              <div className="mt-3">
                {result.status === 'approved' && (
                  <Link href="/login" className="text-sm font-bold underline">Sign in →</Link>
                )}
                {result.status === 'unknown' && (
                  <Link href="/apply" className="text-sm font-bold underline">Apply now →</Link>
                )}
              </div>
            </div>
          )}

          <p className="mt-6 text-center text-xs text-slate-500">
            Already approved? <Link href="/login" className="font-semibold text-brand-600 hover:underline">Sign in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function ApplicationStatusPage() {
  return (
    <Suspense fallback={null}>
      <StatusLookup />
    </Suspense>
  );
}
