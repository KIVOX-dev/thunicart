'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Product } from '@/lib/types';
import { Icon } from './Icon';
import { Price } from './Price';
import { useWish } from './wish-context';
import { Photo, realPhotos } from '@/components/shared/Photo';

/**
 * Large image that swaps to a second image on hover (desktop) or swipe (mobile), a short uppercase code, the name, and the price block.
 * The heart sits on the image. Sold out items stay visible and say so.
 */
export function ProductCard({ p, priority }: { p: Product; priority?: boolean }) {
  const wish = useWish();
  const liked = wish.has(p.id);
  const hasPhoto = realPhotos(p.images).length > 0;
  const router = useRouter();
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-3xl bg-white p-1.5 transition-shadow hover:shadow-lift" data-testid="product-card" aria-label={p.name}>
      <div className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-gradient-to-b from-orange-100 to-orange-50">
        {/* Phones: swipe between the two pictures. */}
        {/* The links fill the 3:4 frame: without a height the photo fell back to its own shape and left an empty band under it. */}
        {!hasPhoto && (
          <Link href={`/p/${p.slug}`} aria-label={p.name} className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center" data-testid="no-photo">
            <Icon name="bag" size={28} className="text-navy/30" />
            <span className="text-xs font-semibold uppercase tracking-wider text-navy/50">Photo coming soon</span>
          </Link>
        )}
        {/* The swipe strip sat inside the link and swallowed taps on phones, so a tap on the photo did nothing. A tap (not a swipe) now opens the product. */}
        <Link href={`/p/${p.slug}`} className={`${hasPhoto ? 'block' : 'hidden'} h-full md:hidden`} aria-label={p.name} data-testid="card-photo-link">
          <div className="flex h-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none]" onClick={(e) => { e.preventDefault(); router.push(`/p/${p.slug}`); }}>
            {p.images.slice(0, 2).map((src, i) => (
              <Photo key={src} src={src} alt={i === 0 ? p.name : ''} width={600} height={800} loading={priority ? 'eager' : 'lazy'} draggable={false} className="h-full w-full shrink-0 snap-center object-cover" />
            ))}
          </div>
        </Link>
        {/* Desktop: the second picture fades in on hover. */}
        <Link href={`/p/${p.slug}`} className={`hidden h-full ${hasPhoto ? 'md:block' : ''}`} tabIndex={-1} aria-hidden>
          
          <Photo src={p.images[0]} alt="" width={600} height={800} loading={priority ? 'eager' : 'lazy'} className="h-full w-full object-cover" />
          
          <Photo src={p.images[1] ?? p.images[0]} alt="" width={600} height={800} loading="lazy" className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-200 group-hover:opacity-100" />
        </Link>
        <button type="button" onClick={() => wish.toggle(p.id)} aria-pressed={liked} aria-label={liked ? `Remove ${p.name} from wishlist` : `Add ${p.name} to wishlist`} className="tk-press absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-white text-navy shadow-soft hover:bg-orange">
          <Icon name="heart" size={20} className={liked ? 'fill-orange text-orange' : ''} />
        </button>
        {p.discountPct >= 10 && p.inStock && <span className="absolute left-2 top-2 rounded-full bg-white/90 px-3 py-1 text-xs font-extrabold tracking-wide text-orange-600 shadow-soft">SALE</span>}
        {!p.inStock && <span className="absolute inset-x-2 bottom-2 rounded-full bg-white py-1 text-center text-xs font-bold text-danger shadow-soft">Out of stock</span>}
      </div>
      <div className="mt-3 flex flex-col gap-0.5 px-1 pb-1">
        <p className="tk-eyebrow text-[10px] text-teal-700">{p.code}</p>
        <Link href={`/p/${p.slug}`} className="text-[15px] font-semibold leading-snug hover:text-teal-700">{p.name}</Link>
        <Price price={p.fromPrice} mrp={p.fromMrp} />
      </div>
    </article>
  );
}
