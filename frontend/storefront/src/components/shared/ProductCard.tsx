'use client';
import Link from 'next/link';
import type { Product } from '@/lib/types';
import { formatPaise, nameWithoutBrand } from '@/lib/format';
import { Icon } from './Icon';
import { useWish } from './wish-context';
import { Photo, realPhotos } from '@/components/shared/Photo';

/**
 * Product card: the photo fills a rounded frame (second photo on hover on desktop, swipe on a phone) with a small ribbon for trending, new
 * or a big discount. Under it: the brand in bold and the name on one line with the heart beside them, then the struck MRP, the price and the
 * saving in orange. Sold out items stay visible and say so.
 */
export function ProductCard({ p, priority }: { p: Product; priority?: boolean }) {
  const wish = useWish();
  const liked = wish.has(p.id);
  const hasPhoto = realPhotos(p.images).length > 0;
  const href = `/p/${p.slug}`;
  const save = p.fromMrp > p.fromPrice ? Math.round(((p.fromMrp - p.fromPrice) / p.fromMrp) * 100) : 0;
  const ribbon = !p.inStock ? null : p.trending ? 'Trending' : p.isNew ? 'New' : save >= 30 ? `${save}% off` : p.lowStock ? 'Few left' : null;
  return (
    <article className="group relative flex flex-col" data-testid="product-card" aria-label={p.name}>
      <div className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-gradient-to-b from-orange-100 to-orange-50">
        {!hasPhoto && (
          <Link href={href} aria-label={p.name} className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center" data-testid="no-photo">
            <Icon name="bag" size={28} className="text-navy/30" />
            <span className="text-xs font-semibold uppercase tracking-wider text-navy/50">Photo coming soon</span>
          </Link>
        )}
        {/* The links fill the 3:4 frame: without a height the photo fell back to its own shape and left an empty band under it. */}
        <Link href={href} className={`${hasPhoto ? 'block' : 'hidden'} h-full md:hidden`} aria-label={p.name}>
          <div className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]">
            {p.images.slice(0, 2).map((src, i) => (
              <Photo key={src} src={src} alt={i === 0 ? p.name : ''} width={600} height={800} loading={priority ? 'eager' : 'lazy'} className="h-full w-full shrink-0 snap-center object-cover" />
            ))}
          </div>
        </Link>
        <Link href={href} className={`hidden h-full ${hasPhoto ? 'md:block' : ''}`} tabIndex={-1} aria-hidden>
          <Photo src={p.images[0]} alt="" width={600} height={800} loading={priority ? 'eager' : 'lazy'} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
          <Photo src={p.images[1] ?? p.images[0]} alt="" width={600} height={800} loading="lazy" className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        </Link>
        {ribbon && <span className="pointer-events-none absolute left-0 top-2.5 rounded-r-md bg-navy py-0.5 pl-2 pr-3 text-[10px] font-bold uppercase tracking-wider text-white [clip-path:polygon(0_0,100%_0,88%_100%,0_100%)]">{ribbon}</span>}
        {p.discountPct >= 10 && p.inStock && <span className="sr-only">On sale</span>}
        {!p.inStock && <span className="absolute inset-x-2 bottom-2 rounded-full bg-white/95 py-1 text-center text-xs font-bold text-danger shadow-soft">Out of stock</span>}
      </div>
      <div className="flex items-start gap-1 pt-2">
        <Link href={href} className="min-w-0 flex-1 px-0.5">
          <span className="block truncate text-[13px] font-bold uppercase tracking-wide text-navy">{p.brand || p.category}</span>
          <span className="block truncate text-[13px] text-muted group-hover:text-navy">{p.brand ? nameWithoutBrand(p.name, p.brand) : p.name}</span>
        </Link>
        <button type="button" onClick={() => wish.toggle(p.id)} aria-pressed={liked} aria-label={liked ? `Remove ${p.name} from wishlist` : `Add ${p.name} to wishlist`} className="tk-press -mr-1 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-navy hover:bg-orange-50">
          <Icon name="heart" size={20} className={liked ? 'fill-orange text-orange' : ''} />
        </button>
      </div>
      <p className="flex flex-wrap items-baseline gap-x-1.5 px-0.5 text-[15px]">
        {save > 0 && <s className="text-[12px] text-muted" aria-label={`MRP ${formatPaise(p.fromMrp)}`}>{formatPaise(p.fromMrp)}</s>}
        <span className="font-extrabold text-navy" data-testid="price">{formatPaise(p.fromPrice)}</span>
        {save > 0 && <span className="text-[12px] font-bold text-orange-600">{save}% OFF</span>}
      </p>
      <p className="px-0.5 text-[10px] font-medium uppercase tracking-wider text-teal-700">{p.code}</p>
    </article>
  );
}
