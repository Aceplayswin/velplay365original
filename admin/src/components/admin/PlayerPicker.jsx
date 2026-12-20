'use client';

/**
 * Search for a player and pick one. Matches the Users page search: name,
 * username, phone or the numeric player ID. A picked player shows as a chip
 * with a clear button; `onChange` gets `{ id, username, full_name }` or null.
 *
 * Optional: `label={null}` hides the label (for one-row filter bars), and
 * `onTermChange(text)` gets what is typed so the page can also filter its own
 * table with it (one box, two jobs: filter rows + pick a player).
 */

import { useEffect, useId, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { adminApi } from '@/services/adminApi';

const MIN_CHARS = 2;
const DEBOUNCE_MS = 300;
const LIMIT = 8;

/** "Ravi Kumar (ravi_k)", or the username alone when there is no name. */
export const playerLabel = (p) =>
  !p ? '' : p.full_name ? `${p.full_name} (${p.username})` : p.username;

export default function PlayerPicker({
  label = 'Player',
  value,
  onChange,
  placeholder = 'Search name, username, phone or ID…',
  onTermChange,
}) {
  const id = useId();
  const listId = `${id}-results`;
  const boxRef = useRef(null);
  const [term, setTerm] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  // { query, rows } once a search answered; error when it failed.
  const [found, setFound] = useState({ query: '', rows: [], error: false });

  const query = term.trim();
  const searchable = query.length >= MIN_CHARS || /^\d+$/.test(query);
  const loading = searchable && found.query !== query;

  useEffect(() => {
    if (!searchable) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      adminApi(`/api/v1/admin/users?search=${encodeURIComponent(query)}&limit=${LIMIT}`)
        .then((rows) => {
          if (!live) return;
          setFound({ query, rows: Array.isArray(rows) ? rows : [], error: false });
          setActive(0);
        })
        .catch(() => live && setFound({ query, rows: [], error: true }));
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, searchable]);

  // A click anywhere else closes the list.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!boxRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const rows = searchable && !loading ? found.rows : [];

  const pick = (p) => {
    onChange({ id: p.id, username: p.username, full_name: p.full_name || '' });
    setTerm('');
    onTermChange?.('');
    setOpen(false);
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' && rows.length) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % rows.length);
    } else if (e.key === 'ArrowUp' && rows.length) {
      e.preventDefault();
      setActive((i) => (i - 1 + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && rows[active]) pick(rows[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  let status = null;
  if (!searchable) status = `Type at least ${MIN_CHARS} letters, or a player ID.`;
  else if (loading) status = 'Searching…';
  else if (found.error) status = 'Search failed. Try again.';
  else if (!rows.length) status = `No player matches “${query}”.`;

  return (
    <div ref={boxRef} className="relative">
      {/* Names the search box; the chip's clear button has its own label. */}
      {label ? (
        <label
          htmlFor={value ? undefined : id}
          className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-500"
        >
          {label}
        </label>
      ) : null}

      {value ? (
        <div className="flex h-[46px] items-center justify-between gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3.5 text-sm sm:h-[42px]">
          <span className="min-w-0 truncate">
            <span className="font-medium text-white">{value.full_name || value.username}</span>
            <span className="text-slate-400">
              {value.full_name ? ` · ${value.username}` : ''} · #{value.id}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label="Clear player"
            title="Clear player"
            className="shrink-0 rounded text-slate-400 transition hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            id={id}
            aria-label={label ? undefined : 'Search player'}
            type="search"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && rows[active] ? `${listId}-${rows[active].id}` : undefined}
            autoComplete="off"
            value={term}
            placeholder={placeholder}
            onChange={(e) => {
              setTerm(e.target.value);
              onTermChange?.(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            className="h-[46px] w-full rounded-lg border border-slate-700 bg-slate-950 pl-10 pr-9 text-base text-white sm:h-[42px] sm:text-sm placeholder-slate-500 transition focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
          {loading && (
            <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-indigo-400" />
          )}
        </div>
      )}

      {open && !value && query && (
        <div
          id={listId}
          role="listbox"
          aria-label="Players"
          className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-700 bg-slate-900 py-1 shadow-xl"
        >
          {onTermChange && (
            <p className="border-b border-slate-800 px-3.5 pb-2 pt-1.5 text-[11px] text-slate-500">
              Table filtered by “{query}”. Pick a player to narrow the cards too.
            </p>
          )}
          {status ? (
            <p className="px-3.5 py-2.5 text-sm text-slate-400">{status}</p>
          ) : (
            rows.map((p, i) => (
              <button
                key={p.id}
                id={`${listId}-${p.id}`}
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(p)}
                className={`block w-full px-3.5 py-2 text-left transition ${
                  i === active ? 'bg-indigo-500/15' : 'hover:bg-slate-800'
                }`}
              >
                <span className="block text-sm font-medium text-white">
                  {p.full_name || p.username}
                </span>
                <span className="block text-xs text-slate-500">
                  {p.username} · #{p.id}
                  {p.phone ? ` · ${p.phone}` : ''}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
