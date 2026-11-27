'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  affiliateApi,
  clearAffiliateToken,
  getAffiliateToken,
} from '../services/affiliateApi';

/**
 * The portal session.
 *
 * Two things live here that used to have no home:
 *
 * 1. The affiliate's identity — code, name, commission terms, tracking base
 *    URL. Before this, nine components each hardcoded a partner code and eight
 *    hardcoded a site URL, so every one of them was wrong for every real user.
 *
 * 2. The dashboard date range. It used to be local state inside the header,
 *    which meant changing it re-rendered the picker and nothing else. Lifting
 *    it here is what makes the control actually filter the pages below it.
 */

const AffiliateContext = createContext(null);

const PRESETS = [
  { key: 'today', label: 'Today', days: 1 },
  // `offset` shifts the window back: yesterday is a one-day range ending a day ago.
  { key: 'yesterday', label: 'Yesterday', days: 1, offset: 1 },
  { key: '7d', label: 'Last 7 days', days: 7 },
  { key: '30d', label: 'Last 30 days', days: 30 },
  { key: '90d', label: 'Last 90 days', days: 90 },
];

function isoDaysAgo(days) {
  const d = new Date();
  d.setDate(d.getDate() - (days - 1));
  return d.toISOString().slice(0, 10);
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function presetRange(preset) {
  const offset = preset.offset || 0;
  return {
    from: isoDaysAgo(preset.days + offset),
    to: offset ? isoDaysAgo(offset + 1) : todayIso(),
  };
}

const DEFAULT_FEATURES = {
  player_bets: false,
  live_estimate: false,
  sub_affiliate_players: false,
  tier_ladder: false,
  refresh_seconds: 30,
};

export function AffiliateProvider({ children }) {
  const router = useRouter();
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [unread, setUnread] = useState(0);
  // Deal terms, balances, tier and programme feature switches. Fetched beside
  // /me rather than folded into it, so /me keeps its original shape.
  const [overview, setOverview] = useState(null);
  const [range, setRange] = useState({
    preset: '30d',
    from: isoDaysAgo(30),
    to: todayIso(),
  });

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const identity = await affiliateApi('/api/v1/affiliate/me');
      setMe(identity);
      // An approved partner who has not finished onboarding can reach /me but
      // nothing else, so send them where they can actually make progress.
      if (identity && identity.onboarding_complete === false) {
        router.replace('/onboarding');
      }
      return identity;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [router]);

  const refreshUnread = useCallback(async () => {
    try {
      const res = await affiliateApi(
        '/api/v1/affiliate/notifications?unreadOnly=1&limit=1',
      );
      setUnread(res.unread ?? 0);
    } catch {
      // A failed badge count is not worth surfacing to the user.
    }
  }, []);

  const refreshOverview = useCallback(async () => {
    try {
      const res = await affiliateApi('/api/v1/affiliate/overview');
      setOverview(res);
      return res;
    } catch {
      // Older APIs have no /overview; every consumer falls back to defaults.
      return null;
    }
  }, []);

  useEffect(() => {
    if (!getAffiliateToken()) {
      setLoading(false);
      return;
    }
    refresh();
    refreshUnread();
    refreshOverview();
  }, [refresh, refreshUnread, refreshOverview]);

  const features = overview?.features ?? DEFAULT_FEATURES;
  const refreshSeconds = Math.max(Number(features.refresh_seconds) || 30, 10);

  // Live alerts: the bell badge re-syncs on the programme's refresh interval,
  // and only while the tab is visible.
  useEffect(() => {
    if (!getAffiliateToken()) return undefined;
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        refreshUnread();
      }
    }, refreshSeconds * 1000);
    return () => clearInterval(timer);
  }, [refreshUnread, refreshSeconds]);

  const logout = useCallback(() => {
    clearAffiliateToken();
    router.push('/login');
  }, [router]);

  const applyPreset = useCallback((key) => {
    const preset = PRESETS.find((p) => p.key === key);
    if (!preset) return;
    setRange({ preset: key, ...presetRange(preset) });
  }, []);

  const setCustomRange = useCallback((from, to) => {
    setRange({ preset: 'custom', from, to });
  }, []);

  const value = useMemo(
    () => ({
      me,
      loading,
      error,
      refresh,
      logout,
      unread,
      refreshUnread,
      overview,
      refreshOverview,
      features,
      refreshSeconds,
      range,
      presets: PRESETS,
      applyPreset,
      setCustomRange,
      // Convenience for the many screens that append the range to a query.
      rangeQuery: `from=${range.from}&to=${range.to}`,
      trackingUrlFor: (code) =>
        `${me?.tracking_base_url ?? ''}${code ?? me?.code ?? ''}`,
    }),
    [me, loading, error, refresh, logout, unread, refreshUnread, overview,
     refreshOverview, features, refreshSeconds, range, applyPreset, setCustomRange],
  );

  return (
    <AffiliateContext.Provider value={value}>
      {children}
    </AffiliateContext.Provider>
  );
}

export function useAffiliate() {
  const ctx = useContext(AffiliateContext);
  if (!ctx) {
    throw new Error('useAffiliate must be used inside <AffiliateProvider>');
  }
  return ctx;
}
