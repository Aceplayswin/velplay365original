'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { API_URL } from '../services/api';

const DEFAULT_BRANDING = { product_name: '', logo_url: '', favicon_url: '' };

const BrandContext = createContext(DEFAULT_BRANDING);

export function useBranding() {
  return useContext(BrandContext);
}

function applyFavicon(url) {
  if (!url) return;
  document.querySelectorAll("link[rel~='icon']").forEach((link) => {
    link.href = url;
    link.removeAttribute('sizes');
    link.removeAttribute('type');
  });
}

/** White-label name and logo, from the same keyless endpoint the other apps use. */
export function BrandProvider({ children }) {
  const [branding, setBranding] = useState(DEFAULT_BRANDING);

  useEffect(() => {
    let active = true;
    fetch(`${API_URL}/api/v1/branding`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        setBranding({ ...DEFAULT_BRANDING, ...data });
        if (data.product_name) document.title = `${data.product_name} Affiliate Manager`;
        applyFavicon(data.favicon_url || data.logo_url);
      })
      // Branding is decoration. The panel works without it.
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return <BrandContext.Provider value={branding}>{children}</BrandContext.Provider>;
}
