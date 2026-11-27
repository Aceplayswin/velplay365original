'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';

/**
 * Load `path`, and again whenever it changes. The previous data stays in place
 * during a reload, so paging a table does not flash a skeleton.
 */
export function useApi(path) {
  const [state, setState] = useState({ data: null, loading: true, error: null, status: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setState((s) => ({ ...s, loading: true, error: null, status: null }));
    api(path)
      .then((data) => {
        if (active) setState({ data, loading: false, error: null, status: null });
      })
      .catch((e) => {
        if (active) setState({ data: null, loading: false, error: e.message, status: e.status });
      });
    return () => {
      active = false;
    };
  }, [path, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}
