'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, clearToken } from '../services/api';

const ManagerContext = createContext(null);

/** The signed-in manager. A failed load leaves `me` empty: pages report their own errors. */
export function ManagerProvider({ children }) {
  const [me, setMe] = useState(null);

  useEffect(() => {
    let active = true;
    api('/me')
      .then((data) => {
        if (active) setMe(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const logout = useCallback(() => {
    clearToken();
    // A full navigation, so nothing from this session stays in memory.
    window.location.href = '/login';
  }, []);

  const value = useMemo(() => ({ me, logout }), [me, logout]);
  return <ManagerContext.Provider value={value}>{children}</ManagerContext.Provider>;
}

export function useManager() {
  return useContext(ManagerContext);
}
