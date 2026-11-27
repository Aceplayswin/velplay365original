'use client';

import { useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import { API_URL } from '../../services/tenant';
import { inr } from '../../lib/format';

/**
 * Optional tier ladder for the public landing page.
 */
export default function LandingExtras() {
  const [extras, setExtras] = useState(null);
  const [active, setActive] = useState(0);

  useEffect(() => {
    fetch(`${API_URL}/api/v1/affiliate/program/extras`)
      .then((res) => (res.ok ? res.json() : null))
      .then(setExtras)
      .catch(() => setExtras(null));
  }, []);

  const ladder = extras?.tier_ladder ?? [];
  if (!ladder.length) return null;
  const tier = ladder[active] || ladder[0];

  return (
    <>
      {ladder.length > 0 && (
        <section className="py-16 border-t border-slate-200">
          <div className="max-w-5xl mx-auto px-4 sm:px-6">
            <div className="text-center mb-10">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-brand-600">
                <Trophy className="h-4 w-4" /> Partner tiers
              </span>
              <h2 className="mt-2 text-3xl font-extrabold font-display text-slate-900">Grow your tier, grow your rate</h2>
              <p className="mt-2 text-sm text-slate-500">
                Tiers are based on new depositing players you refer in the last {extras.tier_window_days} days.
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {ladder.map((t, i) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => setActive(i)}
                  className={`rounded-xl px-5 py-2.5 text-sm font-bold transition-all ${
                    i === active
                      ? 'bg-gradient-to-r from-brand-400 to-brand-500 text-black shadow-md'
                      : 'bg-white border border-slate-200 text-slate-600 hover:border-brand-400'
                  }`}
                >
                  {t.name}
                </button>
              ))}
            </div>
            {tier && (
              <div className="glass mx-auto mt-6 max-w-xl bg-white/80 border-slate-200 p-6 text-center shadow-lg">
                <h3 className="font-display text-xl font-black text-slate-900">{tier.name}</h3>
                <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {tier.min_ftds}+ new depositing players
                </p>
                <div className="mt-4 flex justify-center gap-8">
                  {tier.revshare > 0 && (
                    <div>
                      <div className="font-display text-3xl font-black text-emerald-600">{tier.revshare}%</div>
                      <div className="text-xs text-slate-500">Revenue share</div>
                    </div>
                  )}
                  {tier.cpa > 0 && (
                    <div>
                      <div className="font-display text-3xl font-black text-sky-600">{inr(tier.cpa)}</div>
                      <div className="text-xs text-slate-500">CPA per player</div>
                    </div>
                  )}
                </div>
                {tier.perks && <p className="mt-4 text-sm text-slate-600">{tier.perks}</p>}
                {!tier.revshare && !tier.cpa && !tier.perks && (
                  <p className="mt-4 text-sm text-slate-500">Standard programme terms apply.</p>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}
