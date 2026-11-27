'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, Eye, EyeOff, Loader2, Lock, UserRound } from 'lucide-react';
import { useBranding } from '../../hooks/useBranding';
import { getToken, login, takeNotice } from '../../services/api';

const inputClasses =
  'w-full rounded-xl border border-slate-300 bg-white py-3 pl-11 pr-11 text-slate-900 placeholder-slate-400 '
  + 'focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30';

export default function LoginPage() {
  const router = useRouter();
  const { product_name: productName, logo_url: logoUrl } = useBranding();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (getToken()) {
      router.replace('/dashboard');
      return;
    }
    // Set when the API ended the session, so the reason is not lost in the redirect.
    setError(takeNotice());
  }, [router]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await login(loginId.trim(), password);
      router.replace('/dashboard');
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 text-center">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- white-label logo from any host
            <img src={logoUrl} alt={productName || 'Logo'} className="mx-auto mb-4 h-10 w-auto object-contain" />
          )}
          <h1 className="font-display text-2xl font-bold text-slate-900">Affiliate Manager</h1>
          <p className="mt-1 text-slate-500">
            Sign in with the ID your administrator gave you
          </p>
        </div>

        {error && (
          <div role="alert" className="mb-5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label htmlFor="login-id" className="mb-1.5 block text-sm font-medium text-slate-700">
              Login ID
            </label>
            <div className="relative">
              <UserRound className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="login-id"
                required
                autoFocus
                autoCapitalize="none"
                autoComplete="username"
                spellCheck={false}
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                className={inputClasses}
              />
            </div>
          </div>

          <div>
            <label htmlFor="login-password" className="mb-1.5 block text-sm font-medium text-slate-700">
              Password
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="login-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClasses}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-600"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center rounded-xl bg-brand-500 py-3 font-semibold text-slate-900 hover:bg-brand-400 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Sign in'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-500">
          Forgot your password? Ask your administrator to reset it.
        </p>
      </div>
    </main>
  );
}
