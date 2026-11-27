'use client';

import { useEffect, useMemo, useState } from 'react';
import { Calculator, Check, Copy, GitBranch, Megaphone, Share2, Users } from 'lucide-react';
import { useAffiliate } from '../../context/AffiliateContext';
import { fetchProgram } from '../../services/affiliateApi';
import { Modal } from '../ui/Modal';
import { card } from './ui';
import { inr } from '../../lib/format';

function useDefaultOverride() {
  const [rate, setRate] = useState(null);
  useEffect(() => {
    fetchProgram().then((p) => setRate(Number(p.default_override_rate) || 0)).catch(() => setRate(0));
  }, []);
  return rate;
}

/** Recruitment link + quick override calculator, shown above the sub-affiliate table. */
export default function NetworkTools() {
  const { me } = useAffiliate();
  const rate = useDefaultOverride();
  const [copied, setCopied] = useState(false);
  const [partners, setPartners] = useState(5);
  const [commission, setCommission] = useState(20000);

  const inviteUrl = useMemo(() => {
    if (!me?.code || typeof window === 'undefined') return '';
    return `${window.location.origin}/apply?parent_affiliate_code=${encodeURIComponent(me.code)}`;
  }, [me?.code]);

  const copy = () => {
    navigator.clipboard.writeText(inviteUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const monthly = ((rate || 0) / 100) * partners * commission;

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <div className={`${card} p-5 lg:col-span-3`}>
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <Share2 className="h-4 w-4 text-brand-600" /> Your partner recruitment link
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Share with marketers, webmasters or community owners. Anyone who applies through it is
          registered under your code <span className="font-mono font-semibold">{me?.code}</span> once approved.
        </p>
        <div className="mt-3 flex gap-2">
          <input readOnly value={inviteUrl} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-200" />
          <button
            type="button"
            onClick={copy}
            disabled={!inviteUrl}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-brand-400 to-brand-600 px-3 py-2 text-xs font-bold text-black"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
        <p className="mt-2 text-[11px] text-slate-400">
          This link uses the programme&apos;s default override{rate != null ? ` (${rate}%)` : ''}. Use “Invite Sub-Affiliate” to propose a different rate.
        </p>
      </div>

      <div className={`${card} p-5 lg:col-span-2`}>
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <Calculator className="h-4 w-4 text-brand-600" /> Override calculator
        </div>
        <div className="mt-3 space-y-3 text-xs">
          <label className="block">
            <div className="flex justify-between text-slate-500"><span>Active sub-affiliates</span><strong className="text-slate-800 dark:text-slate-100">{partners}</strong></div>
            <input type="range" min="1" max="50" value={partners} onChange={(e) => setPartners(Number(e.target.value))} className="mt-1 w-full accent-amber-500" />
          </label>
          <label className="block">
            <div className="flex justify-between text-slate-500"><span>Commission each earns / month</span><strong className="text-slate-800 dark:text-slate-100">{inr(commission)}</strong></div>
            <input type="range" min="1000" max="200000" step="1000" value={commission} onChange={(e) => setCommission(Number(e.target.value))} className="mt-1 w-full accent-amber-500" />
          </label>
          <div className="flex items-center justify-between rounded-xl bg-brand-500/10 px-3 py-2">
            <span className="font-semibold text-slate-600 dark:text-slate-300">Estimated monthly override</span>
            <span className="font-display text-lg font-black text-brand-700 dark:text-brand-400">{inr(monthly)}</span>
          </div>
          <p className="text-[10px] text-slate-400">
            Illustration only, at {rate ?? '—'}% of your sub-affiliates&apos; commission. The override comes out of their share, not on top.
          </p>
        </div>
      </div>
    </div>
  );
}

export function NetworkGuideModal({ onClose }) {
  const steps = [
    { icon: Share2, title: 'Share your partner link', text: 'Send your recruitment link to marketers, influencers or community owners.' },
    { icon: Users, title: 'They bring players', text: 'Your sub-affiliates promote with their own tracking links and earn their own commission.' },
    { icon: GitBranch, title: 'You earn an override', text: 'You receive a percentage of the commission they earn, every time it is calculated — passive income.' },
  ];
  return (
    <Modal title="How the partner network works" subtitle="Everything you need to know about building a sub-affiliate team" icon={GitBranch} onClose={onClose} size="lg">
      <div className="grid gap-3 sm:grid-cols-3">
        {steps.map(({ icon: Icon, title, text }, i) => (
          <div key={title} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-500/10 text-xs font-black text-brand-700">{i + 1}</span>
              <Icon className="h-4 w-4 text-slate-400" />
            </div>
            <h4 className="mt-2 text-sm font-bold text-slate-800 dark:text-slate-100">{title}</h4>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{text}</p>
          </div>
        ))}
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-950/40">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Player links (Links & Creatives)</h4>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Share with players. You earn your own commission on the players they bring.</p>
        </div>
        <div className="rounded-xl bg-slate-50 p-4 dark:bg-slate-950/40">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Partner link (this page)</h4>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">Share with other affiliates. They register under you and you earn an override on their commission.</p>
        </div>
      </div>
      <div className="mt-5 rounded-xl border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900/30 dark:bg-amber-950/10">
        <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
          <Megaphone className="h-3.5 w-3.5" /> Good places to recruit
        </h4>
        <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700 dark:text-slate-300">
          <li>Telegram and community groups for betting and casino fans.</li>
          <li>Digital agencies and media buyers looking for converting offers.</li>
          <li>Sports tipsters, streamers and influencers with an engaged audience.</li>
        </ul>
      </div>
    </Modal>
  );
}
