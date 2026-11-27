
'use client';

import { useState } from 'react';

import {
  Calendar,
  Sun,
  Moon,
  ChevronDown,
  X
} from 'lucide-react';

import { useAffiliate } from '../../../context/AffiliateContext';

import {
  NotificationBell,
  UserMenu
} from '../../../components/plus/HeaderMenus';

const PRESETS = [
  { label: 'Today', key: 'today' },
  { label: 'Yesterday', key: 'yesterday' },
  { label: 'Last 7 Days', key: '7d' },
  { label: 'Last 30 Days', key: '30d' },
  { label: 'Last 90 Days', key: '90d' }
];

export default function Header({ theme, toggleTheme }) {

  const {
    range,
    applyPreset,
    setCustomRange
  } = useAffiliate();

  const [showDateOptions, setShowDateOptions] = useState(false);
  const [showCustomDates, setShowCustomDates] = useState(false);

  const activePreset =
    PRESETS.find((p) => p.key === range.preset)?.label ||
    'Custom Range';

  return (

    <header className="relative z-30 min-h-16 shrink-0 flex items-center justify-between flex-wrap gap-2 px-3 sm:px-4 md:px-6 py-2 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm transition-colors duration-300">

      {/* LEFT: Date filters */}
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">

        <Calendar className="w-4 h-4 shrink-0 text-slate-400" />

        {/* Desktop date presets */}
        <div className="hidden sm:flex items-center gap-1 bg-slate-100 dark:bg-slate-800 rounded-lg p-0.5">

          {PRESETS.map((p) => (

            <button
              key={p.key}
              type="button"
              onClick={() => applyPreset(p.key)}
              className={`
                px-2 sm:px-2.5 py-1.5 rounded-md
                text-[10px] sm:text-[11px]
                font-semibold whitespace-nowrap transition-all
                ${
                  range.preset === p.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }
              `}
            >
              {p.label}
            </button>

          ))}

        </div>

        {/* Mobile date preset dropdown */}
        <div className="relative sm:hidden">

          <button
            type="button"
            onClick={() => {
              setShowDateOptions(!showDateOptions);
              setShowCustomDates(false);
            }}
            className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
          >
            <span className="whitespace-nowrap">
              {activePreset}
            </span>

            <ChevronDown className="w-3.5 h-3.5" />
          </button>

          {showDateOptions && (

            <div className="absolute left-0 top-full mt-2 z-50 w-44 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-1">

              {PRESETS.map((p) => (

                <button
                  key={p.key}
                  type="button"
                  onClick={() => {
                    applyPreset(p.key);
                    setShowDateOptions(false);
                  }}
                  className={`
                    block w-full text-left px-3 py-2.5
                    rounded-lg text-xs font-medium
                    ${
                      range.preset === p.key
                        ? 'bg-brand-500/10 text-brand-600 dark:text-brand-400'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }
                  `}
                >
                  {p.label}
                </button>

              ))}

            </div>

          )}

        </div>

        {/* Desktop custom date range */}
        <div className="hidden md:flex items-center gap-1.5 text-xs text-slate-500">

          <input
            type="date"
            value={range.from}
            onChange={(e) =>
              setCustomRange(e.target.value, range.to)
            }
            className="w-32 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 text-[11px] focus:outline-none focus:border-brand-500"
          />

          <span className="dark:text-slate-500">→</span>

          <input
            type="date"
            value={range.to}
            onChange={(e) =>
              setCustomRange(range.from, e.target.value)
            }
            className="w-32 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 text-[11px] focus:outline-none focus:border-brand-500"
          />

        </div>

        {/* Mobile custom date button */}
        <button
          type="button"
          onClick={() => {
            setShowCustomDates(!showCustomDates);
            setShowDateOptions(false);
          }}
          className="md:hidden flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          title="Custom date range"
          aria-label="Custom date range"
        >
          <Calendar className="w-4 h-4" />
        </button>

      </div>

      {/* RIGHT: Theme, Notifications and User */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">

        {/* Theme toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          title={
            theme === 'dark'
              ? 'Switch to Light Mode'
              : 'Switch to Dark Mode'
          }
          aria-label="Toggle theme"
          className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
        >

          {theme === 'dark' ? (
            <Sun className="w-4 h-4 text-amber-500" />
          ) : (
            <Moon className="w-4 h-4" />
          )}

        </button>

        {/* Notifications */}
        <NotificationBell />

        {/* User menu */}
        <UserMenu />

      </div>

      {/* Mobile custom date panel */}
      {showCustomDates && (

        <div className="absolute top-full left-3 right-3 z-50 mt-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-4 space-y-3 sm:max-w-sm sm:left-4">

          <div className="flex items-center justify-between">

            <p className="text-sm font-semibold text-slate-800 dark:text-white">
              Custom Date Range
            </p>

            <button
              type="button"
              onClick={() => setShowCustomDates(false)}
              aria-label="Close custom dates"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>

          </div>

          <div className="space-y-2">

            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
              From Date
            </label>

            <input
              type="date"
              value={range.from}
              onChange={(e) =>
                setCustomRange(e.target.value, range.to)
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-700 dark:text-white"
            />

            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400">
              To Date
            </label>

            <input
              type="date"
              value={range.to}
              onChange={(e) =>
                setCustomRange(range.from, e.target.value)
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm text-slate-700 dark:text-white"
            />

          </div>

          <button
            type="button"
            onClick={() => setShowCustomDates(false)}
            className="w-full rounded-lg bg-brand-500 px-4 py-2.5 text-sm font-semibold text-black hover:opacity-90"
          >
            Apply
          </button>

        </div>

      )}

    </header>

  );
}
