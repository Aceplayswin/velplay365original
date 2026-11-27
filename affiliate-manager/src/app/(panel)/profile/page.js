'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Eye, EyeOff, KeyRound, Loader2 } from 'lucide-react';
import { Card, StatusBadge } from '../../../components/ui';
import { useManager } from '../../../context/ManagerContext';
import { fmtDate, num } from '../../../lib/format';
import { toast } from '../../../lib/toast';
import { api, setToken } from '../../../services/api';

const inputClasses =
  'w-full rounded-lg border border-slate-300 py-2.5 pl-3 pr-10 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30';
const secondaryButton =
  'rounded-lg border border-slate-300 bg-white px-4 py-2.5 font-medium text-slate-700 hover:bg-slate-50';

function PasswordField({ id, label, value, onChange, autoComplete, minLength, hint, autoFocus }) {
  const [visible, setVisible] = useState(false);

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-slate-700">{label}</label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          required
          minLength={minLength}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={inputClasses}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-600"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

function ChangePasswordForm({ onDone }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (next !== confirm) {
      setError('The new passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api('/profile/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      // The old session ended with the change. This token continues it here.
      setToken(res.token);
      toast.success('Password changed');
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 border-t border-slate-100 p-5">
      {error && (
        <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p>
      )}
      <PasswordField
        id="current-password"
        label="Current password"
        value={current}
        onChange={setCurrent}
        autoComplete="current-password"
        autoFocus
      />
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <PasswordField
          id="new-password"
          label="New password"
          value={next}
          onChange={setNext}
          autoComplete="new-password"
          minLength={8}
          hint="At least 8 characters."
        />
        <PasswordField
          id="confirm-password"
          label="Confirm new password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          minLength={8}
        />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onDone} className={secondaryButton}>Cancel</button>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-w-40 items-center justify-center rounded-lg bg-brand-500 px-4 py-2.5 font-semibold text-slate-900 hover:bg-brand-400 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Update password'}
        </button>
      </div>
    </form>
  );
}

function Security() {
  const [editing, setEditing] = useState(false);

  return (
    <Card title="Security">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <KeyRound className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="font-medium text-slate-900">Password</p>
            <p className="text-xs text-slate-500">Changing it signs you out on other devices.</p>
          </div>
        </div>
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className={secondaryButton}>
            Change password
          </button>
        )}
      </div>
      {editing && <ChangePasswordForm onDone={() => setEditing(false)} />}
    </Card>
  );
}

export default function ProfilePage() {
  const { me } = useManager();
  const details = [
    ['Login ID', me?.login_id],
    ['Email', me?.email],
    ['Phone', me?.phone],
    ['Assigned affiliates', me && (
      <Link href="/affiliates" className="hover:underline">{num(me.assigned_count)}</Link>
    )],
    ['Last sign-in', me && fmtDate(me.last_login_at)],
    ['Account created', me && fmtDate(me.created_at)],
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Card>
        <div className="flex flex-wrap items-center gap-4 p-5">
          <span
            aria-hidden="true"
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-brand-500 text-xl font-semibold text-slate-900"
          >
            {me?.name?.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate font-display text-2xl font-bold text-slate-900">{me?.name ?? 'Profile'}</h1>
            <p className="truncate text-slate-500">Affiliate manager</p>
          </div>
          {me && <StatusBadge status={me.status} />}
        </div>
      </Card>

      <Card title="Account details" subtitle="Your administrator manages these details.">
        <dl className="grid gap-x-6 gap-y-5 p-5 sm:grid-cols-2">
          {details.map(([name, value]) => (
            <div key={name} className="min-w-0">
              <dt className="text-xs font-medium text-slate-500">{name}</dt>
              <dd className="mt-1 break-words text-slate-900">{value || 'Not added'}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Security />
    </div>
  );
}
