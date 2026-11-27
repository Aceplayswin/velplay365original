'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { affiliateApi } from '../services/affiliateApi';

/**
 * Like useAffiliateData, but keeps the result fresh.
 *
 * The first load shows a loading state; later refreshes swap the data in
 * silently so a live panel does not flash a skeleton every few seconds. Polling
 * pauses while the tab is hidden and stops entirely when `seconds` is falsy.
 */
export function usePollingData(path, seconds, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const pathRef = useRef(path);
  pathRef.current = path;

  const load = useCallback(async (silent) => {
    const current = pathRef.current;
    if (!current) return;
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await affiliateApi(current);
      if (pathRef.current === current) {
        setData(res);
        setError(null);
        setUpdatedAt(new Date());
      }
    } catch (e) {
      if (!silent) setError(e.message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!path) {
      setData(null);
      setLoading(false);
      return;
    }
    load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);

  useEffect(() => {
    if (!path || !seconds) return undefined;
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        load(true);
      }
    }, Math.max(seconds, 5) * 1000);
    return () => clearInterval(timer);
  }, [path, seconds, load]);

  return { data, loading, error, updatedAt, reload: () => load(false), refresh: () => load(true) };
}
