
'use client';

import { useState, useEffect } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { Loader2, Menu, X } from 'lucide-react';

import Sidebar from './_components/Sidebar';
import Header from './_components/Header';

import { AffiliateProvider } from '../../context/AffiliateContext';
import { getAffiliateToken } from '../../services/affiliateApi';

export default function DashboardLayout({ children }) {
  const router = useRouter();
  const pathname = usePathname();

  const [theme, setTheme] = useState('light');
  const [ready, setReady] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!getAffiliateToken()) {
      router.replace('/login');
      return;
    }

    const savedTheme = localStorage.getItem('affiliate-theme') || 'light';

    setTheme(savedTheme);
    setReady(true);
  }, [router]);

  // Close sidebar whenever the user changes pages.
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  // Close menu using Escape key.
  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };

    window.addEventListener('keydown', handleEscape);

    return () => {
      window.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const toggleTheme = () => {
    const newTheme = theme === 'light' ? 'dark' : 'light';

    setTheme(newTheme);
    localStorage.setItem('affiliate-theme', newTheme);
  };

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4F6FA] dark:bg-slate-950">
        <Loader2 className="h-7 w-7 animate-spin text-brand-500" />
      </div>
    );
  }

  return (
    <div className={`${theme === 'dark' ? 'dark' : ''} h-dvh w-full overflow-hidden`}>

      <AffiliateProvider>
        <div className="relative flex h-full w-full overflow-hidden bg-[#F4F6FA] dark:bg-slate-950 text-slate-800 dark:text-slate-100">

          {/* Mobile overlay */}
          {mobileMenuOpen && (
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setMobileMenuOpen(false)}
              className="fixed inset-0 z-40 bg-black/50 md:hidden"
            />
          )}

          {/* Sidebar */}
          <Sidebar
            mobileMenuOpen={mobileMenuOpen}
            onClose={() => setMobileMenuOpen(false)}
          />

          {/* Main area */}
          <div className="flex min-w-0 flex-1 flex-col h-full overflow-hidden">

            {/* Mobile navigation bar */}
            <div className="md:hidden h-14 shrink-0 flex items-center justify-between px-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">

              <button
                type="button"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={mobileMenuOpen}
                className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-700 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {mobileMenuOpen ? (
                  <X className="h-6 w-6" />
                ) : (
                  <Menu className="h-6 w-6" />
                )}
              </button>

              <span className="text-sm font-bold text-slate-800 dark:text-white">
                Affiliate Portal
              </span>

              <div className="w-10" />
            </div>

            {/* Header */}
            <Header
              theme={theme}
              toggleTheme={toggleTheme}
            />

            {/* Page content */}
            <main className="min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-3 sm:p-4 md:p-6 bg-[#F4F6FA] dark:bg-slate-950 transition-colors duration-300">
              {children}
            </main>

          </div>
        </div>
      </AffiliateProvider>

    </div>
  );
}
