// src/app/(dashboard)/dashboard/page.js
'use client';

import { useAffiliate } from '../../../context/AffiliateContext';
import { useAffiliateData } from '../../../hooks/useAffiliateData';
import { usePollingData } from '../../../hooks/usePollingData';
import PartnerOverview from '../../../components/plus/PartnerOverview';
import LiveCycle, { RecentRounds, TierProgress } from '../../../components/plus/LiveCycle';
import PerformanceSummary from '../_components/PerformanceSummary';
import DailyTrendChart from '../_components/DailyTrendChart';
import ActivityFeed from '../_components/ActivityFeed';
import TopLinksTable from '../_components/TopLinksTable';

/**
 * Read top to bottom, the page answers:
 *   1. Who am I, what is my deal, where is my money?    (not range-scoped)
 *   2. What is accruing right now?                       (since last settlement)
 *   3. How did my traffic do in the selected range?      (range-scoped)
 *   4. Which links work, and what just happened?
 * Every block states the period it covers, so no two numbers on the page can
 * be compared by mistake.
 */
export default function DashboardPage() {
  const { range, rangeQuery, features, refreshSeconds } = useAffiliate();

  // Keyed on the range so the header's date picker re-queries.
  const dashboard = useAffiliateData(
    `/api/v1/affiliate/dashboard?${rangeQuery}`,
    [range.from, range.to],
  );

  // One poll, shared by the cycle panel and the recent-rounds table.
  const live = usePollingData(
    features.live_estimate ? '/api/v1/affiliate/live' : null,
    refreshSeconds,
  );

  return (
    <div className="space-y-5 animate-fade-up">
      <PartnerOverview />

      <LiveCycle live={live} />

      <PerformanceSummary {...dashboard} />

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <DailyTrendChart />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <ActivityFeed />
        </div>
      </div>

      <TopLinksTable />

      <RecentRounds live={live} />

      <TierProgress />
    </div>
  );
}
