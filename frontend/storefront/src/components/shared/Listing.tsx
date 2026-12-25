import Link from 'next/link';
import { sget } from '@/lib/server-api';
import type { HomeData, ProductList } from '@/lib/types';
import { FilterSidebar } from '../desktop/FilterSidebar';
import { SortSelect } from '../desktop/SortSelect';
import { FilterSheets } from '../mobile/FilterSheets';
import { Icon } from './Icon';
import { Photo, isDrawnArt } from './Photo';
import { ProductGrid } from './ProductGrid';
import { QuickFilters } from './QuickFilters';

const KEYS = ['size', 'color', 'fabric', 'brand', 'occasion', 'price', 'discount', 'availability', 'sort', 'q'];

/**
 * Product listing for a category, sale, search and so on. It renders on the server for speed and search ranking. Filters and the number of
 * loaded pages are in the URL, so Load More survives the back button and a filtered page can be shared.
 * Layout: picture chips for the categories (the open one ticked), shortcut chips, an offer strip, the title and count, then the grid.
 * Phones sort and filter from the floating bar at the bottom; a wide screen has the filter panel on the left and a sort menu.
 */
export async function Listing({ category, title, search, basePath }: { category?: string; title: string; search?: Record<string, string | string[] | undefined>; basePath: string }) {
  const sp = search ?? {};
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined));
  const pages = Math.max(1, Number(one('pages') ?? 1) || 1);
  const query: Record<string, string> = { pages: String(pages) };
  for (const k of KEYS) { const v = one(k); if (v) query[k] = v; }
  if (category) query.category = category;
  const [data, home] = await Promise.all([sget<ProductList>('/catalog/products', query), sget<HomeData>('/cms/home')]);
  if (!data) return <p className="p-10 text-center text-sm">We could not load the products. Please try again.</p>;
  const next = new URLSearchParams(Object.entries(query).filter(([k]) => k !== 'category' && k !== 'pages'));
  next.set('pages', String((data.nextPage ?? pages)));
  const cats = home?.categories ?? [];
  // The department that is open (or the one holding the open category), and its categories as picture chips.
  const dept = cats.find((c) => c.slug === category) ?? cats.find((c) => c.children.some((k) => k.slug === category));
  const chips = dept
    ? dept.children.map((k) => ({ key: k.slug, label: k.name, href: k.slug === category ? `/c/${dept.slug}` : `/c/${k.slug}`, image: k.image ?? dept.image, on: k.slug === category }))
    : cats.map((c) => ({ key: c.slug, label: c.name, href: `/c/${c.slug}`, image: c.image, on: false }));
  const shortcuts = [{ key: 'sale', label: 'On sale', icon: 'tag' }, { key: 'bestseller', label: 'Bestsellers', icon: 'trend' }, { key: 'new-arrivals', label: 'New arrivals', icon: 'clock' }];
  return (
    <>
      <div className="mx-auto max-w-7xl md:px-6">
        {/* Shortcut chips, then the category picture chips. */}
        <div className="flex gap-2 overflow-x-auto px-3 pt-3 [scrollbar-width:none] md:px-0 md:pt-6">
          {shortcuts.map((s) => (
            <Link key={s.key} href={`/c/${s.key}`} aria-current={category === s.key ? 'page' : undefined}
              className={`tk-press flex min-h-11 shrink-0 items-center gap-2 rounded-full border-2 px-4 text-sm font-semibold ${category === s.key ? 'border-orange bg-orange-50 text-navy' : 'border-navy-100 bg-white text-navy hover:border-navy-200'}`}><Icon name={s.icon} size={17} />{s.label}</Link>
          ))}
        </div>
        {chips.length > 0 && (
          <ul aria-label={dept ? `${dept.name} categories` : 'Departments'} className="flex gap-2 overflow-x-auto px-3 pt-3 [scrollbar-width:none] md:flex-wrap md:px-0">
            {chips.map((c) => (
              <li key={c.key} className="shrink-0">
                <Link href={c.href} aria-current={c.on ? 'page' : undefined} className={`tk-press relative flex h-12 items-center gap-2 overflow-visible rounded-xl border-2 pr-4 text-sm ${c.on ? 'border-orange bg-orange-50 font-bold text-navy' : 'border-navy-100 bg-white text-navy hover:border-navy-200'}`}>
                  <span className="h-full w-10 overflow-hidden rounded-l-[10px] bg-navy-50">{c.image && !isDrawnArt(c.image) ? <Photo src={c.image} alt="" width={40} height={48} className="h-full w-full object-cover object-top" /> : <span className="flex h-full items-center justify-center text-xs font-bold text-navy/60">{c.label.slice(0, 1)}</span>}</span>
                  {c.label}
                  {c.on && <span aria-hidden className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-orange text-white ring-2 ring-white"><Icon name="check" size={12} /></span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {/* The offer strip: returns on the left, the best coupon (or free shipping) on the right. */}
        <div className="mx-3 mt-3 grid grid-cols-2 divide-x-2 divide-white/70 overflow-hidden rounded-2xl bg-gradient-to-r from-teal-50 to-orange-50 md:mx-0" data-testid="offer-strip">
          <p className="flex items-center gap-2 px-3 py-3 text-[13px] font-bold leading-tight md:text-sm"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal text-navy"><Icon name="returns" size={18} /></span>Easy 7 day returns</p>
          {home?.coupon
            ? <p className="flex items-center gap-2 px-3 py-3 text-[13px] font-bold leading-tight md:text-sm"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange text-navy"><Icon name="tag" size={18} /></span><span>{home.coupon.label}<span className="mt-0.5 block w-fit rounded border border-dashed border-navy-200 bg-white px-1.5 text-[11px] tracking-wide">{home.coupon.code}</span></span></p>
            : <p className="flex items-center gap-2 px-3 py-3 text-[13px] font-bold leading-tight md:text-sm"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange text-navy"><Icon name="truck" size={18} /></span>Free shipping above ₹999</p>}
        </div>
      </div>
      <div className="hidden md:block"><QuickFilters facets={data.facets} /></div>
      <div className="mx-auto max-w-7xl px-3 pb-28 pt-4 md:px-6 md:pb-10 md:pt-4">
        <div className="mb-4 flex items-end justify-between gap-4 md:mb-6">
          <div><h1 className="text-xl font-extrabold md:text-4xl">{title}</h1><p className="mt-0.5 text-sm text-muted" data-testid="result-count">{data.total} {data.total === 1 ? 'product' : 'products'}</p></div>
          <SortSelect />
        </div>
        <FilterSheets facets={data.facets} total={data.total} />
        <div className="flex gap-8">
          <FilterSidebar facets={data.facets} />
          <div className="min-w-0 flex-1">
            {data.items.length === 0 ? (
              <div className="rounded-2xl border-2 border-dashed border-navy-200 bg-navy-50 p-10 text-center"><p className="text-sm">No products match these filters.</p><Link href={basePath} className="mt-3 inline-flex min-h-11 items-center text-sm underline">Clear all filters</Link></div>
            ) : (
              <>
                <ProductGrid items={data.items} />
                <div className="mt-8 flex flex-col items-center gap-2">
                  <p className="text-xs text-muted" aria-live="polite">Showing {data.items.length} of {data.total}</p>
                  {data.nextPage && <Link href={`${basePath}?${next}`} scroll={false} className="tk-press flex min-h-12 items-center rounded-full border-2 border-navy px-8 text-sm font-semibold hover:bg-navy hover:text-white">Load more</Link>}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
