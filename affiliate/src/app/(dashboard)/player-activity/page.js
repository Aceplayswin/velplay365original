import { redirect } from 'next/navigation';

/**
 * Round-by-round play of referred players is not shown to affiliates: the
 * Referrals page carries each player's stakes and winnings as totals. The
 * route stays as a redirect so old bookmarks land somewhere useful.
 */
export default function PlayerActivityPage() {
  redirect('/referrals');
}
