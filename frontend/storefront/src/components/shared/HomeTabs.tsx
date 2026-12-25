'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { Category } from '@/lib/types';
import { Icon } from './Icon';
import { Photo, isDrawnArt } from './Photo';
import { useUi, type Tint } from './ui-context';

const TINTS: Tint[] = ['orange', 'teal', 'navy'];
const BAR = { orange: 'from-orange-50', teal: 'from-teal-50', navy: 'from-navy-50' } as const;
const RING = { orange: 'border-orange-100', teal: 'border-teal-100', navy: 'border-navy-200' } as const;
const DISC = ['bg-orange-100', 'bg-teal-100', 'bg-navy-100'];

/**
 * Home tabs: All, then one tab per department. The open tab is drawn as a raised tab joined to the band under it, and it gives the header
 * its tint. Under the tabs, round photos: the departments for All, or the open department's categories. Each photo opens that listing.
 */
export function HomeTabs({ categories }: { categories: Category[] }) {
  const ui = useUi();
  const [open, setOpen] = useState('all');
  const idx = open === 'all' ? 0 : categories.findIndex((c) => c.slug === open) + 1;
  const tint = TINTS[idx % TINTS.length]!;
  useEffect(() => { ui.setTint(tint); }, [tint]);
  useEffect(() => () => ui.setTint('orange'), []);
  const cat = categories.find((c) => c.slug === open);
  const circles = cat
    ? [...cat.children.map((k) => ({ key: k.slug, label: k.name, href: `/c/${k.slug}`, image: k.image })), { key: `all-${cat.slug}`, label: `All ${cat.name}`, href: `/c/${cat.slug}`, image: null }]
    : categories.map((c) => ({ key: c.slug, label: c.name, href: `/c/${c.slug}`, image: c.image }));
  if (!categories.length) return null;
  return (
    <section aria-label="Shop by department" className={`bg-gradient-to-b ${BAR[tint]} to-white md:rounded-b-3xl`}>
      <div role="tablist" aria-label="Departments" className={`mx-auto flex max-w-7xl gap-1 overflow-x-auto border-b-2 ${RING[tint]} px-3 [scrollbar-width:none] md:justify-center md:px-6`}>
        {[{ slug: 'all', name: 'All' }, ...categories].map((t) => {
          const on = t.slug === open;
          return (
            <button key={t.slug} type="button" role="tab" aria-selected={on} onClick={() => setOpen(t.slug)} data-testid={`home-tab-${t.slug}`}
              className={`tk-press -mb-[2px] flex min-h-12 shrink-0 items-center rounded-t-3xl px-5 text-[13px] uppercase tracking-[0.14em] md:px-8 ${on ? `border-2 border-b-0 ${RING[tint]} bg-white font-extrabold text-navy` : 'font-medium text-navy/70 hover:text-navy'}`}>
              {t.name}
            </button>
          );
        })}
      </div>
      <ul role="tabpanel" aria-label={cat ? `${cat.name} categories` : 'Departments'} className="mx-auto flex max-w-7xl gap-2 overflow-x-auto px-3 pb-4 pt-4 [scrollbar-width:none] md:justify-center md:gap-6 md:px-6">
        {circles.map((c, n) => {
          const photo = c.image && !isDrawnArt(c.image);
          return (
            <li key={c.key} className="w-[76px] shrink-0 md:w-[104px]">
              <Link href={c.href} className="tk-press group flex flex-col items-center gap-1.5 text-center">
                <span className={`flex aspect-square w-full items-center justify-center overflow-hidden rounded-full ${DISC[n % DISC.length]} ring-2 ring-white transition-shadow group-hover:ring-navy-200`}>
                  {photo ? <Photo src={c.image!} alt="" width={160} height={160} loading="lazy" className="h-full w-full object-cover object-top" /> : c.key.startsWith('all-') ? <Icon name="grid" size={26} className="text-navy" /> : <span aria-hidden className="text-2xl font-extrabold text-navy/70">{c.label.slice(0, 1)}</span>}
                </span>
                <span className="line-clamp-2 text-[12px] font-medium leading-tight text-navy md:text-[13px]">{c.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
