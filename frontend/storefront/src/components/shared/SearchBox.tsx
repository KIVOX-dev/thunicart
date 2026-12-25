'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { capi } from '@/lib/client-api';
import { formatPaise } from '@/lib/format';
import type { Category, Product, ProductList } from '@/lib/types';
import { Icon } from './Icon';
import { Photo, isDrawnArt } from './Photo';
import { SEARCH_HINTS } from './SearchTrigger';
import { useUi } from './ui-context';
import { useWish } from './wish-context';

interface Suggestion { slug: string; name: string; image: string; price: number }
const RECENT = 'tk_searches';
const readRecent = (): string[] => { try { return JSON.parse(localStorage.getItem(RECENT) ?? '[]'); } catch { return []; } };
const saveRecent = (q: string) => { try { localStorage.setItem(RECENT, JSON.stringify([q, ...readRecent().filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 8))); } catch { /* private mode */ } };

/**
 * The search page. Phones get it full screen; a wide screen gets a large panel under the header.
 * Before typing: recent searches, popular searches and the products looked at lately. While typing: live suggestions with photo and price.
 * Enter (or "Search for ...") opens the full results.
 */
export function SearchPanel({ categories = [] }: { categories?: Category[] }) {
  const { searchOpen, setSearchOpen } = useUi();
  const { recent: recentIds } = useWish();
  const [q, setQ] = useState('');
  const [list, setList] = useState<Suggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [seen, setSeen] = useState<Product[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();
  const close = () => { setSearchOpen(false); setQ(''); };

  useEffect(() => {
    if (!searchOpen) return;
    setRecent(readRecent());
    const t = setTimeout(() => input.current?.focus(), 30);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', esc); document.body.style.overflow = 'hidden';
    return () => { clearTimeout(t); window.removeEventListener('keydown', esc); document.body.style.overflow = ''; };
  }, [searchOpen]);
  useEffect(() => {
    const ids = recentIds.slice(0, 6).join(',');
    if (!searchOpen || !ids) { setSeen([]); return; }
    capi<ProductList>('GET', `/catalog/products?ids=${ids}&pageSize=8`).then((r) => setSeen(r.items)).catch(() => setSeen([]));
  }, [searchOpen, recentIds]);
  useEffect(() => {
    if (q.trim().length < 2) { setList([]); setLoading(false); return; }
    setLoading(true);
    const t = setTimeout(async () => { try { setList(await capi<Suggestion[]>('GET', `/catalog/suggest?q=${encodeURIComponent(q.trim())}`)); } catch { setList([]); } finally { setLoading(false); } }, 150);
    return () => clearTimeout(t);
  }, [q]);

  const go = (term = q) => { const s = term.trim(); if (!s) return; saveRecent(s); close(); router.push(`/search?q=${encodeURIComponent(s)}`); };
  if (!searchOpen) return null;
  const popular = [...categories.flatMap((c) => c.children.map((k) => ({ label: k.name, href: `/c/${k.slug}` }))), ...SEARCH_HINTS.map((h) => ({ label: h, href: '' }))].filter((x, i, a) => a.findIndex((y) => y.label === x.label) === i).slice(0, 10);
  const chip = 'tk-press flex min-h-10 items-center gap-1.5 rounded-full border-2 border-navy-100 bg-white px-4 text-sm text-navy hover:border-navy';

  return (
    <div role="dialog" aria-modal="true" aria-label="Search" className="fixed inset-0 z-[60] flex flex-col bg-white md:items-center md:bg-navy/40 md:p-6 md:pt-20" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="flex min-h-0 w-full flex-1 flex-col bg-white md:max-h-[80vh] md:max-w-2xl md:flex-none md:overflow-hidden md:rounded-3xl md:shadow-overlay">
        <form role="search" onSubmit={(e) => { e.preventDefault(); go(); }} className="flex items-center gap-1 border-b-2 border-navy-50 bg-gradient-to-b from-orange-50 to-white px-2 py-2 md:px-4 md:py-3">
          <button type="button" onClick={close} aria-label="Close search" className="tk-press flex h-11 w-11 shrink-0 items-center justify-center rounded-full"><Icon name="back" size={22} /></button>
          <div className="flex min-h-12 flex-1 items-center gap-2 rounded-2xl border-2 border-navy-100 bg-white px-3 focus-within:border-teal">
            <Icon name="search" size={20} className="shrink-0 text-navy" />
            <input ref={input} aria-label="Search the store" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search kurtis, leggings, bras…" enterKeyHint="search"
              className="min-w-0 flex-1 bg-transparent text-base text-navy placeholder:text-muted focus:outline-none [&::-webkit-search-cancel-button]:hidden" />
            {q && <button type="button" onClick={() => { setQ(''); input.current?.focus(); }} aria-label="Clear" className="flex h-9 w-9 items-center justify-center rounded-full text-muted"><Icon name="close" size={18} /></button>}
          </div>
          <button type="submit" className="sr-only">Search</button>
        </form>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4">
          {q.trim().length >= 2 ? (
            <>
              <button type="button" onClick={() => go()} className="tk-press flex min-h-12 w-full items-center gap-3 rounded-xl px-1 text-left text-sm font-semibold"><Icon name="search" size={18} className="text-teal-700" />Search for &quot;{q.trim()}&quot;</button>
              <ul className="divide-y divide-line" aria-label="Suggestions">
                {list.map((s) => (
                  <li key={s.slug}><Link href={`/p/${s.slug}`} onClick={() => { saveRecent(q.trim()); close(); }} className="flex min-h-16 items-center gap-3 py-2">
                    <Photo src={s.image} alt="" width={48} height={64} className="h-16 w-12 shrink-0 rounded-lg object-cover" />
                    <span className="min-w-0 flex-1 text-sm">{s.name}</span><span className="text-sm font-bold">{formatPaise(s.price)}</span>
                  </Link></li>
                ))}
              </ul>
              {!loading && list.length === 0 && <p className="mt-3 text-sm text-muted">No quick matches. Press search to look through everything.</p>}
            </>
          ) : (
            <div className="flex flex-col gap-7">
              {recent.length > 0 && (
                <section aria-label="Recent searches">
                  <div className="mb-3 flex items-center justify-between"><h2 className="text-base">Recent searches</h2><button type="button" onClick={() => { try { localStorage.removeItem(RECENT); } catch { /* */ } setRecent([]); }} className="min-h-11 text-xs font-semibold text-muted underline">Clear</button></div>
                  <ul className="flex flex-wrap gap-2">{recent.map((r) => <li key={r}><button type="button" onClick={() => go(r)} className={chip}><Icon name="clock" size={15} className="text-muted" />{r}</button></li>)}</ul>
                </section>
              )}
              <section aria-label="Popular searches">
                <h2 className="mb-3 flex items-center gap-2 text-base"><Icon name="trend" size={18} className="text-orange-600" />Popular on Thunikart</h2>
                <ul className="flex flex-wrap gap-2">{popular.map((p) => <li key={p.label}>{p.href ? <Link href={p.href} onClick={close} className={chip}>{p.label}</Link> : <button type="button" onClick={() => go(p.label)} className={chip}>{p.label}</button>}</li>)}</ul>
              </section>
              {seen.length > 0 && (
                <section aria-label="Continue browsing">
                  <h2 className="mb-3 text-base">Continue browsing</h2>
                  <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none]">
                    {seen.map((p) => (
                      <li key={p.id} className="w-32 shrink-0"><Link href={`/p/${p.slug}`} onClick={close} className="block overflow-hidden rounded-2xl border-2 border-navy-100">
                        {p.images[0] && !isDrawnArt(p.images[0]) ? <Photo src={p.images[0]} alt="" width={128} height={160} className="aspect-[4/5] w-full object-cover" /> : <span className="flex aspect-[4/5] w-full items-center justify-center bg-orange-50"><Icon name="bag" className="text-navy/30" /></span>}
                        <span className="block truncate px-2 pt-2 text-xs font-bold uppercase tracking-wide">{p.brand || p.category}</span>
                        <span className="block truncate px-2 pb-2 text-xs text-muted">{p.name}</span>
                      </Link></li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
