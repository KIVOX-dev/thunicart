'use client';
import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { useUi } from './ui-context';

export const SEARCH_HINTS = ['Kurtis', 'Leggings', 'Nighties', 'Bras', 'Kurti sets', 'Dhotis', 'Shawls'];

/**
 * Looks like a search field and opens the full search page. The hint below the icon changes every few seconds ("Kurtis", "Leggings"...),
 * so shoppers see what they can look for. Reduced motion keeps the first hint.
 */
export function SearchTrigger({ hints = SEARCH_HINTS, className = '' }: { hints?: string[]; className?: string }) {
  const ui = useUi();
  const [n, setN] = useState(0);
  useEffect(() => {
    if (hints.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setN((x) => (x + 1) % hints.length), 2600);
    return () => clearInterval(t);
  }, [hints.length]);
  return (
    <button type="button" onClick={() => ui.setSearchOpen(true)} aria-label="Open search" data-testid="search-trigger"
      className={`tk-press flex min-h-12 w-full items-center gap-3 rounded-2xl border-2 border-navy-100 bg-white px-4 text-left text-[15px] text-muted shadow-soft hover:border-navy-200 ${className}`}>
      <Icon name="search" size={20} className="shrink-0 text-navy" />
      <span className="min-w-0 flex-1 truncate">Search for <span key={n} className="tk-fade inline-block font-medium text-navy/70">&quot;{hints[n % hints.length]}&quot;</span></span>
    </button>
  );
}
