'use client';

// Theme5 promotion card. The admin picks a layout per promotion (Content →
// Promotions): "Full image" keeps the shared image-only poster; "Image left"
// and "Image right" draw a SplitBanner — image one side, text the other.

import PromotionPosterCard from '@/components/PromotionPosterCard';
import SplitBanner, { CardLink, isSplitLayout } from './SplitBanner';

export default function PromotionCard({ poster, className = '' }) {
  if (!isSplitLayout(poster.layout)) {
    return <PromotionPosterCard poster={poster} className={className} />;
  }

  return (
    <CardLink href={poster.link_url} className={`group block overflow-hidden rounded-xl ${className}`}>
      <SplitBanner item={poster} />
    </CardLink>
  );
}
