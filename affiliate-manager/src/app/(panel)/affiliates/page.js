'use client';

import { useState } from 'react';
import { PageHeader } from '../../../components/ui';
import { todayRange } from '../../../components/DateRangeBar';
import AffiliateList from './_components/AffiliateList';
import ShareLink from './_components/ShareLink';

export default function AffiliatesPage() {
  // The figures in each row cover this range. Today by default.
  const [range, setRange] = useState(todayRange);

  return (
    <>
      <PageHeader title="My affiliates" subtitle="The affiliates assigned to you">
        <ShareLink />
      </PageHeader>
      <AffiliateList range={range} onRangeChange={setRange} />
    </>
  );
}
