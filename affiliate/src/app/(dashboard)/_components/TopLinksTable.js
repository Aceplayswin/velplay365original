'use client';

import { useState } from 'react';
import NextLink from 'next/link';
import { Check, Copy, Link as LinkIcon } from 'lucide-react';
import { useAffiliateData } from '../../../hooks/useAffiliateData';
import { DataState, TableSkeleton } from '../../../components/ui/DataState';
import { inr, num } from '../../../lib/format';
import { Section } from './DashboardSection';

const SHOWN = 5;

/**
 * The partner's best links. The API lists links newest first, so taking the
 * first five (as this used to) showed the five most recently created links
 * under a "Top performing" title. Ranking happens here instead. Per-link stats
 * are lifetime figures, which the subtitle now says.
 */
function rank(records) {
  return [...records]
    .sort((a, b) =>
      (Number(b.commission) || 0) - (Number(a.commission) || 0)
      || (Number(b.ftds) || 0) - (Number(a.ftds) || 0)
      || (Number(b.clicks) || 0) - (Number(a.clicks) || 0))
    .slice(0, SHOWN);
}

function conversion(link) {
  const clicks = Number(link.clicks) || 0;
  if (!clicks) return '—';
  const pct = ((Number(link.ftds) || 0) / clicks) * 100;
  return `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
}

const th = 'px-4 py-2.5 text-[12px] font-medium text-slate-500 dark:text-slate-400';
const td = 'px-4 py-3 text-[13px] tabular-nums text-slate-700 dark:text-slate-300 text-right';

export default function TopLinksTable() {
  const [copiedId, setCopiedId] = useState(null);
  const { data, loading, error, reload } = useAffiliateData('/api/v1/affiliate/links?limit=100', []);
  const records = data?.records ?? [];
  const links = rank(records);
  const total = data?.total ?? records.length;

  const handleCopy = (link) => {
    navigator.clipboard?.writeText(link.tracking_url).then(() => {
      setCopiedId(link.id);
      setTimeout(() => setCopiedId(null), 2000);
    }).catch(() => {});
  };

  return (
    <Section
      title="Best links"
      icon={LinkIcon}
      description={
        total > SHOWN
          ? `Your top ${SHOWN} of ${num(total)} links, ranked by commission. All-time figures.`
          : 'Your links, ranked by commission. All-time figures.'
      }
      actions={
        <NextLink
          href="/links"
          className="rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          Manage links
        </NextLink>
      }
      className="overflow-hidden"
    >
      <div className="mt-4">
        {!loading && !error && !links.length ? (
          <div className="px-5 pb-5">
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center dark:border-slate-700">
              <LinkIcon className="h-7 w-7 text-slate-400" aria-hidden />
              <p className="font-medium text-slate-700 dark:text-slate-200">No tracking links yet</p>
              <p className="max-w-sm text-[13px] text-slate-500 dark:text-slate-400">
                Create a link for each place you promote, so you can see which one brings players.
              </p>
              <NextLink
                href="/links"
                className="mt-2 rounded-lg bg-brand-500 px-3.5 py-2 text-[13px] font-semibold text-black hover:bg-brand-400"
              >
                Create a link
              </NextLink>
            </div>
          </div>
        ) : (
          <div className={loading || error ? 'px-5 pb-5' : ''}>
            <DataState
              loading={loading}
              error={error}
              onRetry={reload}
              skeleton={<TableSkeleton rows={SHOWN} cols={6} />}
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left">
                  <thead className="border-y border-slate-100 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-950/40">
                    <tr>
                      <th scope="col" className={`${th} pl-5`}>Link</th>
                      <th scope="col" className={`${th} text-right`}>Clicks</th>
                      <th scope="col" className={`${th} text-right`}>Signups</th>
                      <th scope="col" className={`${th} text-right`}>First deposits</th>
                      <th scope="col" className={`${th} text-right`} title="First deposits as a share of clicks">Conversion</th>
                      <th scope="col" className={`${th} text-right`}>Commission</th>
                      <th scope="col" className={`${th} pr-5 text-right`}><span className="sr-only">Copy link</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {links.map((link) => {
                      const copied = copiedId === link.id;
                      return (
                        <tr key={link.id} className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 pl-5 pr-4">
                            <span className="block text-[13px] font-semibold text-slate-900 dark:text-slate-100">{link.name}</span>
                            <span className="mt-0.5 block font-mono text-[11px] text-slate-400 dark:text-slate-500">
                              {link.sub_id ? `sub=${link.sub_id}` : link.code}
                            </span>
                          </td>
                          <td className={td}>{num(link.clicks)}</td>
                          <td className={td}>{num(link.signups)}</td>
                          <td className={td}>{num(link.ftds)}</td>
                          <td className={td}>{conversion(link)}</td>
                          <td className={`${td} font-semibold text-slate-900 dark:text-slate-100`}>{inr(link.commission)}</td>
                          <td className="py-3 pl-4 pr-5 text-right">
                            <button
                              type="button"
                              onClick={() => handleCopy(link)}
                              aria-label={`Copy tracking link for ${link.name}`}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                                copied
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300'
                                  : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                              }`}
                            >
                              {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                              {copied ? 'Copied' : 'Copy'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </DataState>
          </div>
        )}
      </div>
    </Section>
  );
}
