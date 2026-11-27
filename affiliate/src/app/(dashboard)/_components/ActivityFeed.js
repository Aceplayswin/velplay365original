'use client';

import { Activity, CreditCard, UserPlus, Wallet } from 'lucide-react';
import styles from './ActivityFeed.module.css';
import { useAffiliateData } from '../../../hooks/useAffiliateData';
import { DataState } from '../../../components/ui/DataState';
import { relativeTime } from '../../../lib/format';
import { Section, Skeleton } from './DashboardSection';

const KINDS = {
  signup: { icon: UserPlus, tint: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300' },
  deposit: { icon: CreditCard, tint: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' },
  payout: { icon: Wallet, tint: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300' },
};

/**
 * Latest events across the account. Not scoped to the date range — it is the
 * last 12 things that happened, whenever they happened.
 *
 * On wide screens the list is positioned inside the panel rather than flowing,
 * so the row height comes from the chart beside it and the list scrolls within
 * that, instead of the feed stretching the whole row.
 */
export default function ActivityFeed() {
  const { data, loading, error, reload } = useAffiliateData(
    '/api/v1/affiliate/activity?limit=12',
    [],
  );
  const events = data?.records ?? [];

  return (
    <Section
      title="Recent activity"
      icon={Activity}
      description="Latest signups, deposits and payouts"
      className="flex h-full flex-col"
    >
      <div className="relative mt-3 flex-1 lg:min-h-[260px]">
        <div className={`${styles.niceScroll} max-h-[360px] overflow-y-auto px-5 pb-5 lg:absolute lg:inset-0 lg:max-h-none`}>
          <DataState
            loading={loading}
            error={error}
            onRetry={reload}
            empty={!events.length}
            emptyTitle="No activity yet"
            emptyHint="Signups and deposits from your links will appear here."
            emptyIcon={Activity}
            skeleton={
              <div className="space-y-3 pt-1">
                {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10" />)}
              </div>
            }
          >
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {events.map((event, idx) => {
                const kind = KINDS[event.type] || KINDS.signup;
                const Icon = kind.icon;
                return (
                  <li key={`${event.type}-${event.at}-${idx}`} className="flex items-start gap-3 py-3 first:pt-1">
                    <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${kind.tint}`}>
                      <Icon className="h-4 w-4" aria-hidden />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] leading-snug text-slate-700 dark:text-slate-200">{event.text}</p>
                      <time dateTime={event.at} className="mt-0.5 block text-[12px] text-slate-400 dark:text-slate-500">
                        {relativeTime(event.at)}
                      </time>
                    </div>
                  </li>
                );
              })}
            </ul>
          </DataState>
        </div>
      </div>
    </Section>
  );
}
