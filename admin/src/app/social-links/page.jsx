'use client';

// Social / support links — URLs shown in player footers and the floating
// WhatsApp button. Empty fields are hidden on the live site.

import { useEffect, useState } from 'react';
import {
  Info,
  ExternalLink,
  Facebook,
  Instagram,
  MessageCircle,
  Save,
  Share2,
  Twitter,
} from 'lucide-react';
import { adminApi } from '@/services/adminApi';
import {
  AdminShell,
  Button,
  Card,
  toast,
  useAdminData,
} from '@/components/admin/AdminShell';

const WEB_URL = process.env.NEXT_PUBLIC_WEB_URL ?? 'http://localhost:3000';

// `tone` only styles the icon tile — the flat tints used elsewhere in the console.
const FIELDS = [
  {
    key: 'whatsapp',
    label: 'WhatsApp',
    icon: MessageCircle,
    tone: 'bg-emerald-500/10 text-emerald-400 ring-emerald-500/20',
    placeholder: 'https://wa.me/91… or https://wa.link/…',
    hint: 'Support CTA in every theme footer and the floating button',
  },
  {
    key: 'facebook',
    label: 'Facebook',
    icon: Facebook,
    tone: 'bg-blue-500/10 text-blue-400 ring-blue-500/20',
    placeholder: 'https://facebook.com/…',
    hint: 'Shown in the social icon row when set',
  },
  {
    key: 'instagram',
    label: 'Instagram',
    icon: Instagram,
    tone: 'bg-pink-500/10 text-pink-400 ring-pink-500/20',
    placeholder: 'https://instagram.com/…',
    hint: 'Shown in the social icon row when set',
  },
  {
    key: 'twitter',
    label: 'X (Twitter)',
    icon: Twitter,
    tone: 'bg-slate-500/10 text-slate-300 ring-slate-500/20',
    placeholder: 'https://x.com/…',
    hint: 'Shown in the social icon row when set',
  },
];

const BLANK = {
  facebook: '',
  instagram: '',
  twitter: '',
  whatsapp: '',
};

const fromData = (data) => ({
  facebook: data?.facebook ?? '',
  instagram: data?.instagram ?? '',
  twitter: data?.twitter ?? '',
  whatsapp: data?.whatsapp ?? '',
});

// Short, readable form of a profile URL for the overview tiles.
function shortUrl(url) {
  const v = (url || '').trim();
  if (!v) return '';
  return v.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}

function StatusDot({ on }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 text-[11px] font-semibold ${
        on ? 'text-emerald-300' : 'text-slate-500'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-emerald-400' : 'bg-slate-600'}`} />
      {on ? 'Visible' : 'Hidden'}
    </span>
  );
}

export default function AdminSocialLinksPage() {
  const { data, loading } = useAdminData('/api/v1/admin/social-links');
  const [form, setForm] = useState(BLANK);
  // Last values loaded from / saved to the server, so we can flag unsaved edits.
  const [saved, setSaved] = useState(BLANK);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    const next = fromData(data);
    setForm(next);
    setSaved(next);
  }, [data]);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  const save = async () => {
    setSaving(true);
    try {
      await adminApi('/api/v1/admin/social-links/update', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      setSaved(form);
      toast.success('Social links updated');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const isSet = (key) => Boolean((form[key] || '').trim());
  const filled = FIELDS.filter((f) => isSet(f.key)).length;
  const dirty = FIELDS.some((f) => (form[f.key] ?? '') !== (saved[f.key] ?? ''));
  const pct = Math.round((filled / FIELDS.length) * 100);

  const focusField = (key) => {
    const el = document.getElementById(`social-${key}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.focus({ preventScroll: true });
  };

  return (
    <AdminShell
      title="Social Links"
      subtitle="Manage WhatsApp, Facebook, Instagram and X links shown to players"
      actions={
        <Button icon={Save} onClick={save} disabled={saving || loading}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      }
    >
      <div className="space-y-4 sm:space-y-5">
        {/* ── Overview ─────────────────────────────────────────── */}
        <Card className="p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-indigo-500/10 text-indigo-400 ring-1 ring-inset ring-indigo-500/20">
              <Share2 className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">
                {filled} of {FIELDS.length} links visible to players
              </p>
              <div className="mt-2 h-1.5 max-w-xs overflow-hidden rounded-full bg-slate-800">
                <div className="h-full rounded-full bg-indigo-500 transition-all" style={{ width: `${pct}%` }} />
              </div>
            </div>
            <a
              href={WEB_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-slate-700 px-3 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 max-sm:w-full max-sm:justify-center"
            >
              <ExternalLink className="h-4 w-4" /> View player site
            </a>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
            {FIELDS.map((field) => {
              const Icon = field.icon;
              const on = isSet(field.key);
              return (
                <button
                  key={field.key}
                  type="button"
                  onClick={() => focusField(field.key)}
                  className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/40 p-2.5 text-left transition hover:border-slate-700 hover:bg-slate-800/40 sm:p-3"
                >
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ring-1 ring-inset ${field.tone}`}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold text-white">{field.label}</span>
                      <span className={`h-2 w-2 shrink-0 rounded-full sm:hidden ${on ? 'bg-emerald-400' : 'bg-slate-600'}`} />
                    </span>
                    <span className={`block truncate text-xs ${on ? 'text-slate-400' : 'text-slate-600'}`}>
                      {on ? shortUrl(form[field.key]) : 'Not set'}
                    </span>
                  </span>
                  <span className="hidden sm:inline-flex">
                    <StatusDot on={on} />
                  </span>
                </button>
              );
            })}
          </div>
        </Card>

        {/* ── Profiles ─────────────────────────────────────────── */}
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">Profile URLs</h2>
              <p className="truncate text-xs text-slate-500">Paste the full link for each platform</p>
            </div>
            {dirty && (
              <span className="shrink-0 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-inset ring-amber-500/20">
                Unsaved changes
              </span>
            )}
          </div>

          <div className="divide-y divide-slate-800">
            {FIELDS.map((field) => {
              const Icon = field.icon;
              const value = form[field.key] ?? '';
              const on = isSet(field.key);
              return (
                <div
                  key={field.key}
                  className="grid gap-2.5 px-4 py-3.5 sm:px-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-center lg:gap-6"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ring-1 ring-inset ${field.tone}`}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`social-${field.key}`} className="block text-sm font-semibold text-white">
                        {field.label}
                      </label>
                      <p className="text-xs leading-snug text-slate-500">{field.hint}</p>
                    </div>
                    <span className="lg:hidden">
                      <StatusDot on={on} />
                    </span>
                  </div>

                  {/* Input with an attached "open link" button */}
                  <div className="flex min-w-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-950 transition focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20">
                    <input
                      id={`social-${field.key}`}
                      type="url"
                      value={value}
                      onChange={(e) => set(field.key, e.target.value)}
                      placeholder={field.placeholder}
                      disabled={loading}
                      className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-base text-white placeholder-slate-500 focus:outline-none disabled:opacity-60 sm:px-3.5 sm:text-sm"
                    />
                    {on ? (
                      <a
                        href={value.trim()}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${field.label} link`}
                        title="Open link"
                        className="grid w-11 shrink-0 place-items-center border-l border-slate-800 text-slate-400 transition hover:bg-slate-800 hover:text-white"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </a>
                    ) : (
                      <span
                        aria-hidden
                        className="grid w-11 shrink-0 place-items-center border-l border-slate-800 text-slate-700"
                      >
                        <ExternalLink className="h-4 w-4" />
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex items-start gap-2 border-t border-slate-800 bg-slate-950/30 px-4 py-3 text-xs leading-relaxed text-slate-500 sm:px-5">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <p>
              Empty URLs are hidden on the player site. Changes apply on the next load of the player
              site (and when the tab regains focus).
            </p>
          </div>
        </Card>
      </div>
    </AdminShell>
  );
}
