'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertCircle, CheckCircle2, KeyRound, Lock } from 'lucide-react';
import AuthShell, { inputClasses, labelClasses, primaryBtn, Spinner } from '../_components/AuthShell';
import { API_URL } from '../../../services/tenant';

/**
 * Second half of password recovery: the link in the reset email lands here
 * with `?token=`, which the API exchanges (once) for a new password.
 */
function ResetForm() {
  const params = useSearchParams();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) {
      setError('Use at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/v1/affiliate/auth/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeToken: token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'This reset link is no longer valid.');
      setDone(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="animate-fade-up text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-emerald-500/20 bg-emerald-500/10 text-emerald-600">
          <CheckCircle2 className="h-6 w-6" />
        </div>
        <h1 className="font-display text-2xl font-extrabold text-slate-900">Password updated</h1>
        <p className="mx-auto mt-3 max-w-sm text-sm text-slate-500">Sign in with your new password.</p>
        <Link href="/login" className={`${primaryBtn} mt-8 inline-flex justify-center`}>Go to sign in</Link>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="animate-fade-up text-center">
        <h1 className="font-display text-2xl font-extrabold text-slate-900">Reset link missing</h1>
        <p className="mx-auto mt-3 max-w-sm text-sm text-slate-500">
          Open the link from your reset email, or request a new one.
        </p>
        <Link href="/login/forgot" className={`${primaryBtn} mt-8 inline-flex justify-center`}>Request a new link</Link>
      </div>
    );
  }

  return (
    <div className="animate-fade-up">
      <div className="mb-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-brand-500/20 bg-brand-500/10 text-brand-600">
          <KeyRound className="h-6 w-6" />
        </div>
        <h1 className="font-display text-2xl font-extrabold text-slate-900">Choose a new password</h1>
        <p className="mt-2 text-xs text-slate-500">The link works once and expires 30 minutes after it was sent.</p>
      </div>
      <form onSubmit={submit} className="space-y-5">
        <div>
          <label className={labelClasses}>New password</label>
          <div className="relative">
            <Lock className="absolute left-4 top-3.5 h-4 w-4 text-slate-400" />
            <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 8 characters" className={inputClasses} />
          </div>
        </div>
        <div>
          <label className={labelClasses}>Confirm new password</label>
          <div className="relative">
            <Lock className="absolute left-4 top-3.5 h-4 w-4 text-slate-400" />
            <input type="password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Re-enter it" className={inputClasses} />
          </div>
        </div>
        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-danger-400/40 bg-danger-500/10 px-3 py-2.5 text-xs text-danger-600">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> <span>{error}</span>
          </div>
        )}
        <button type="submit" disabled={busy} className={primaryBtn}>
          {busy ? <Spinner /> : 'Update password'}
        </button>
      </form>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthShell backHref="/login" backLabel="Back to Login">
      <Suspense fallback={null}>
        <ResetForm />
      </Suspense>
    </AuthShell>
  );
}
