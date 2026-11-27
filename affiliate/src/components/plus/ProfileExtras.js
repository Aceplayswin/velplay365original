'use client';

import { useEffect, useRef, useState } from 'react';
import { BadgeCheck, Check, Copy, FileText, Globe, Loader2, ShieldAlert, Upload } from 'lucide-react';
import { useAffiliate } from '../../context/AffiliateContext';
import { useAffiliateData } from '../../hooks/useAffiliateData';
import { affiliateApi, affiliateUpload } from '../../services/affiliateApi';
import { Badge, inputClass } from './ui';
import { fmtDate, label } from '../../lib/format';
import { toast } from '../../lib/toast';

const DOC_TYPES = [
  ['id_proof', 'ID proof (passport, national ID, driving licence)'],
  ['address_proof', 'Address proof (utility bill, bank statement)'],
  ['company_registration', 'Company registration'],
  ['tax_certificate', 'Tax certificate'],
  ['bank_proof', 'Bank proof'],
];
const KYC_TONE = { verified: 'green', approved: 'green', pending: 'amber', rejected: 'red', none: 'slate' };

/** Permanent affiliate code (copyable) and the website / traffic source field. */
export function CodeAndWebsite() {
  const { me, overview, refreshOverview } = useAffiliate();
  const [website, setWebsite] = useState('');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setWebsite(overview?.profile?.website || '');
  }, [overview?.profile?.website]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await affiliateApi('/api/v1/affiliate/profile/extra', {
        method: 'PUT', body: JSON.stringify({ website }),
      });
      setWebsite(res.website || '');
      toast.success('Website saved');
      refreshOverview();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const copy = () => {
    navigator.clipboard.writeText(me?.code || '').then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <section className="rounded-3xl bg-white dark:bg-slate-900 border p-5 shadow-sm">
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <h2 className="text-sm font-semibold uppercase text-slate-500">Your affiliate code</h2>
          <p className="mt-1 text-xs text-slate-400">Permanent — it identifies you on every link and can be used to sign in.</p>
          <div className="mt-3 flex items-center gap-2">
            <span className="rounded-xl border border-dashed border-brand-400 bg-brand-500/5 px-4 py-2 font-mono text-lg font-black tracking-wider text-slate-900 dark:text-slate-100">
              {me?.code ?? '—'}
            </span>
            <button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold dark:border-slate-700">
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy code'}
            </button>
          </div>
        </div>
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold uppercase text-slate-500">
            <Globe className="h-4 w-4" /> Website / traffic source
          </h2>
          <p className="mt-1 text-xs text-slate-400">Where you promote us — your site, channel or social profile.</p>
          <div className="mt-3 flex gap-2">
            <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://example.com" className={inputClass} />
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-brand-400 to-brand-600 px-4 py-2 text-xs font-bold text-black disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Save
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** KYC status, reviewer notes, submitted documents and a re-upload form. */
export function KycSection() {
  const { data, loading, error, reload } = useAffiliateData('/api/v1/affiliate/onboarding', []);
  const [docType, setDocType] = useState('id_proof');
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);

  const status = data?.kyc_status || 'none';
  const docs = data?.documents ?? [];
  const rejected = docs.filter((d) => d.status === 'rejected');
  const verified = status === 'verified';

  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Files must be 5 MB or smaller.');
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('documentType', docType);
      await affiliateUpload('/api/v1/affiliate/onboarding/kyc', form);
      toast.success('Document submitted for review');
      reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <section className="rounded-3xl bg-white dark:bg-slate-900 border p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold uppercase text-slate-500">
            <BadgeCheck className="h-4 w-4" /> KYC verification
          </h2>
          <p className="mt-1 text-xs text-slate-400">Identity and compliance documents reviewed by the partner team.</p>
        </div>
        <Badge tone={KYC_TONE[status] || 'slate'}>{status === 'none' ? 'Not submitted' : label(status)}</Badge>
      </div>

      {loading && !data && <Loader2 className="h-5 w-5 animate-spin text-brand-500" />}
      {error && <p className="text-xs text-rose-600">{error}</p>}

      {verified && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-emerald-800 dark:border-emerald-900/30 dark:bg-emerald-950/20 dark:text-emerald-300">
          Your identity is verified. To change verified documents, contact partner support.
        </div>
      )}
      {rejected.length > 0 && !verified && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-xs text-rose-800 dark:border-rose-900/30 dark:bg-rose-950/20 dark:text-rose-300">
          <div className="flex items-center gap-1.5 font-bold"><ShieldAlert className="h-3.5 w-3.5" /> A document was not accepted</div>
          {rejected.map((d) => (
            <p key={d.id} className="mt-1">{label(d.document_type)}: {d.rejection_reason || 'No reason given.'}</p>
          ))}
          <p className="mt-1">Upload a replacement below.</p>
        </div>
      )}

      {docs.length > 0 ? (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {docs.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                <div className="min-w-0">
                  <div className="font-semibold text-slate-800 dark:text-slate-100">{label(d.document_type)}</div>
                  <div className="truncate text-slate-400">{d.original_name || 'Document'} · {fmtDate(d.created_at)}</div>
                </div>
              </div>
              <Badge tone={KYC_TONE[d.status] || 'slate'}>{label(d.status)}</Badge>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-400">No KYC documents submitted yet.</p>
      )}

      {!verified && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={docType} onChange={(e) => setDocType(e.target.value)} className={`${inputClass} w-auto text-xs`}>
            {DOC_TYPES.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
          <input ref={fileRef} type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={upload} className="hidden" />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            Upload document
          </button>
          <span className="text-[11px] text-slate-400">JPG, PNG or PDF · max 5 MB</span>
        </div>
      )}
    </section>
  );
}
