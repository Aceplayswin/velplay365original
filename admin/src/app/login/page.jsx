'use client';

// Standalone admin sign-in. Because the console is now its own app (its own
// origin), it can no longer defer to the player web app's unified login — the
// admin_token must be minted and stored here. This form posts username/password
// to /api/v1/admin/auth/login (via adminLogin) and lands on the dashboard.
//
// Look: the brand artwork (public/login/hero.png — logo, Mahakal, cricket,
// casino) fills the screen on desktop; its dark right half holds a frosted
// sign-in card in the artwork's violet. On phones the artwork becomes a hero at the
// top that fades into black, with the same card below it. Drifting violet
// embers sit on top (off when the user prefers reduced motion). Inputs use a
// 16px font so iOS Safari does not zoom on focus.

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, Eye, EyeOff, Info, Loader2, Lock, ShieldCheck, User as UserIcon } from 'lucide-react';
import Swal from 'sweetalert2';
import { adminLogin, getAdminToken, takeSignoutReason } from '@/services/adminApi';
import { useBranding } from '@/hooks/useBranding';

const SWAL_BASE = { confirmButtonColor: '#7c3aed', background: '#0b0a1a', color: '#ede9fe' };

const HERO = '/login/hero.png';

// Fixed ember positions (no randomness, so server and client render the same).
const EMBERS = [
  [6, 9, 0], [14, 13, 2.4], [23, 11, 5.1], [31, 15, 1.2], [42, 10, 3.6], [51, 14, 6.3],
  [58, 12, 0.8], [66, 16, 4.2], [73, 11, 2.0], [81, 13, 5.7], [88, 15, 3.0], [95, 10, 1.6],
  [18, 17, 7.0], [47, 18, 7.8], [77, 17, 6.8], [36, 12, 8.4],
];

const KEYFRAMES = `
@keyframes mw-ember {
  0%   { transform: translate3d(0, 0, 0) scale(1); opacity: 0; }
  10%  { opacity: .9; }
  100% { transform: translate3d(14px, -78vh, 0) scale(.35); opacity: 0; }
}
@keyframes mw-glow { 0%, 100% { opacity: .55; } 50% { opacity: .9; } }
@keyframes mw-shine { 0% { transform: translateX(-120%); } 60%, 100% { transform: translateX(220%); } }
@media (prefers-reduced-motion: reduce) {
  .mw-ember, .mw-glow, .mw-shine { animation: none !important; }
  .mw-ember { display: none; }
}
`;

function Embers() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {EMBERS.map(([left, dur, delay], i) => (
        <span
          key={i}
          className="mw-ember absolute bottom-[-10px] rounded-full bg-violet-300 shadow-[0_0_10px_3px_rgba(139,92,246,0.6)]"
          style={{
            left: `${left}%`,
            width: i % 3 === 0 ? 4 : 3,
            height: i % 3 === 0 ? 4 : 3,
            animation: `mw-ember ${dur}s linear ${delay}s infinite`,
          }}
        />
      ))}
    </div>
  );
}

// Small violet ornament between the heading and the form: line · trident · line.
function Ornament() {
  return (
    <div aria-hidden className="flex items-center justify-center gap-3 text-violet-400/80">
      <span className="h-px w-12 bg-gradient-to-r from-transparent to-violet-400/70" />
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3v18M12 3l-1.6 2.6M12 3l1.6 2.6" />
        <path d="M5 5c0 4.5 2.6 6.5 7 6.5S19 9.5 19 5" />
        <path d="M5 5l-1 1.8M19 5l1 1.8M9 15h6" />
      </svg>
      <span className="h-px w-12 bg-gradient-to-l from-transparent to-violet-400/70" />
    </div>
  );
}

export default function AdminLoginPage() {
  const router = useRouter();
  const branding = useBranding();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  // Set when this browser was signed out because the account signed in
  // elsewhere or its password changed.
  const [signoutReason, setSignoutReason] = useState(null);

  // Already signed in → skip the form.
  useEffect(() => {
    if (getAdminToken()) {
      router.replace('/');
    } else {
      setSignoutReason(takeSignoutReason());
      setChecking(false);
    }
  }, [router]);

  const submit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    try {
      await adminLogin(username.trim(), password);
      await Swal.fire({
        title: 'Admin verified',
        text: 'Redirecting to the console…',
        icon: 'success',
        timer: 1200,
        showConfirmButton: false,
        ...SWAL_BASE,
      });
      router.replace('/');
    } catch (err) {
      Swal.fire({
        title: 'Login failed',
        text: err instanceof Error ? err.message : 'Invalid username or password',
        icon: 'error',
        ...SWAL_BASE,
      });
    } finally {
      setLoading(false);
    }
  };

  const consoleName = branding?.product_name ? `${branding.product_name}` : 'Mahakal World';
  const year = new Date().getFullYear();

  if (checking) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[#050613]">
        <Loader2 className="h-7 w-7 animate-spin text-violet-400" />
      </div>
    );
  }

  const fieldWrap =
    'group flex h-12 items-center gap-3 rounded-xl border border-white/10 bg-black/50 px-3.5 transition hover:border-violet-500/30 focus-within:border-violet-400/70 focus-within:bg-black/70 focus-within:ring-4 focus-within:ring-violet-500/15';
  const inputCls =
    'h-full w-full min-w-0 bg-transparent text-[16px] text-stone-100 placeholder-stone-600 outline-none sm:text-[15px]';
  const iconCls = 'h-[18px] w-[18px] shrink-0 text-stone-500 transition group-focus-within:text-violet-400';

  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-[#050613] text-stone-100">
      <style>{KEYFRAMES}</style>

      {/* ---------- Desktop: artwork fills the screen ---------- */}
      <div aria-hidden className="pointer-events-none absolute inset-0 hidden lg:block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={HERO} alt="" className="h-full w-full object-cover object-left" />
        {/* Darken toward the form side so the card always reads cleanly */}
        <div className="absolute inset-0 bg-gradient-to-r from-transparent via-[#050613]/10 to-[#050613]/85" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#050613]/80 to-transparent" />
      </div>

      {/* ---------- Phones / tablets: artwork as a hero on top ---------- */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[46dvh] min-h-[280px] lg:hidden">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={HERO} alt="" className="h-full w-full object-cover object-left" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#050613]/10 via-[#050613]/20 to-[#050613]" />
      </div>

      <Embers />

      <div className="relative flex min-h-[100dvh] items-end justify-center px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[38dvh] sm:px-6 lg:items-center lg:justify-end lg:px-[6vw] lg:pb-10 lg:pt-10 xl:px-[9vw]">
        <div className="relative isolate w-full max-w-[430px] animate-fade-up">
          {/* Warm glow behind the card */}
          <div aria-hidden className="mw-glow absolute -inset-10 -z-10 rounded-[3rem] bg-violet-500/15 blur-3xl" style={{ animation: 'mw-glow 6s ease-in-out infinite' }} />

          <div className="relative overflow-hidden rounded-3xl border border-violet-500/20 bg-[#0a0a1f]/70 p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)] ring-1 ring-inset ring-white/5 backdrop-blur-xl sm:p-8">
            {/* Gold hairline along the top edge */}
            <div aria-hidden className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-violet-400/80 to-transparent" />

            {/* Heading */}
            <div className="text-center">
              <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-violet-400/90">Admin Console</p>
              <h1 className="mt-2 bg-gradient-to-b from-white via-violet-200 to-violet-400 bg-clip-text font-display text-3xl font-bold tracking-tight text-transparent sm:text-[2rem]">
                Welcome back
              </h1>
              <p className="mt-1.5 text-sm text-stone-400">
                Sign in to <span className="text-stone-200">{consoleName}</span>
              </p>
              <div className="mt-4">
                <Ornament />
              </div>
            </div>

            <form onSubmit={submit} className="mt-6 space-y-4">
              {signoutReason && (
                <p
                  role="status"
                  className="flex gap-2.5 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3.5 py-3 text-sm leading-relaxed text-violet-200"
                >
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{signoutReason}</span>
                </p>
              )}

              <div>
                <label htmlFor="admin-username" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-stone-400">
                  Username or email
                </label>
                <div className={fieldWrap}>
                  <UserIcon className={iconCls} />
                  <input
                    id="admin-username"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    className={inputCls}
                    placeholder="you@company.com"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="admin-password" className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-stone-400">
                  Password
                </label>
                <div className={fieldWrap}>
                  <Lock className={iconCls} />
                  <input
                    id="admin-password"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className={inputCls}
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    className="-mr-2 grid h-10 w-10 shrink-0 place-items-center rounded-lg text-stone-500 transition hover:bg-white/5 hover:text-violet-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                  >
                    {showPw ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="group relative flex h-12 w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-gradient-to-b from-violet-400 via-violet-600 to-indigo-700 text-[15px] font-bold text-white shadow-[0_10px_30px_-8px_rgba(124,58,237,0.7)] ring-1 ring-inset ring-violet-300/40 transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-500/40 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {/* Light sweep across the button */}
                <span
                  aria-hidden
                  className="mw-shine pointer-events-none absolute inset-y-0 left-0 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                  style={{ animation: 'mw-shine 3.6s ease-in-out infinite' }}
                />
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Signing in…
                  </>
                ) : (
                  <>
                    Enter console
                    <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-white/5 pt-4 text-center text-xs text-stone-500">
              <ShieldCheck className="h-3.5 w-3.5 text-violet-500/70" />
              Protected area · authorized staff only
            </div>
          </div>

          <p className="mt-4 text-center text-[11px] text-stone-600">
            © {year} {consoleName}
          </p>
        </div>
      </div>
    </div>
  );
}
