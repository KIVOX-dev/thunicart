import Link from 'next/link';
import type { Metadata } from 'next';
import { sget } from '@/lib/server-api';
import type { HomeData, Offer } from '@/lib/types';
import { OffersGrid } from '@/components/shared/OffersList';
import { HeroSlider } from '@/components/shared/HeroSlider';
import { HomeTabs } from '@/components/shared/HomeTabs';
import { CouponTicket } from '@/components/shared/CouponTicket';
import { RecentRow } from '@/components/shared/RecentlyViewed';
import { TileRow } from '@/components/shared/TileRow';
import { ProductRow } from '@/components/shared/ProductGrid';
import { Photo, isDrawnArt } from '@/components/shared/Photo';
import { isStandardSize, sortSizes } from '@/lib/sizes';

export const metadata: Metadata = { title: 'Thunikart by Krishnas Orchids | Kurtis, innerwear, nightwear and more', alternates: { canonical: '/' } };

const wrap = 'mx-auto max-w-7xl px-4 pt-14 md:px-6 md:pt-20';
const h2 = 'mb-5 text-2xl md:text-4xl';
const DEFAULT_TITLES: Record<string, string> = { strip: 'Free shipping above ₹999 | Easy returns in 7 days', categories: 'Shop by category', sizes: 'Shop by size', trending: 'Trending now', occasions: 'Shop by occasion', newArrivals: 'New arrivals', lookbook: 'Lookbook' };
const SOFT = ['bg-orange-100', 'bg-teal-100', 'bg-navy-100'];

/** Home: department tabs with round photos, the offer ticket, the banner, category tiles, sizes, trending, occasions, new arrivals, lookbook and continue browsing. */
export default async function Home() {
  const h = await sget<HomeData>('/cms/home');
  const offers = ((await sget<Offer[]>('/offers')) ?? []).slice(0, 3);
  const layout = h?.layout ?? ['strip', 'categories', 'sizes', 'trending', 'occasions', 'newArrivals', 'lookbook'].map((key) => ({ key, enabled: true, title: '' }));
  const title = (k: string) => layout.find((l) => l.key === k)?.title || DEFAULT_TITLES[k] || '';
  if (!h) return <p className="p-10 text-center text-sm">The store is not reachable right now. Please try again in a minute.</p>;
  const sizes = sortSizes((h.sizes ?? []).filter(isStandardSize));
  const occasions = (h.occasions ?? []).filter((o) => !isDrawnArt(o.image));
  const lookbook = (h.lookbook ?? []).filter((l) => !isDrawnArt(l.image));
  const cats = h.categories ?? [];
  // A section with nothing to show is left out, so the page never has a heading over an empty gap.
  const parts: Record<string, React.ReactNode> = {
    strip: <CouponTicket coupon={h.coupon} fallback={title('strip')} />,
    categories: !cats.length ? null : (<>
      <section aria-label={title('categories')} className="mx-auto max-w-7xl pt-8 md:pt-14">
        <h2 className="px-4 text-xl md:px-6 md:text-3xl">{title('categories')}</h2>
        <TileRow label={title('categories')} tiles={(h.categoryCards?.length ? h.categoryCards.map((c, i) => ({ key: `card-${i}-${c.title}`, label: c.title, href: c.link, image: c.image })) : cats.flatMap((c) => c.children.map((k) => ({ key: k.slug, label: k.name, href: `/c/${k.slug}`, image: k.image ?? c.image }))))} />
      </section>
    </>),
    sizes: !sizes.length ? null : (<>
      <section aria-label="Shop by size" className={wrap}>
        <h2 className={h2}>{title('sizes')}</h2>
        <ul className="flex flex-wrap gap-3">{sizes.map((s, n) => <li key={s}><Link href={`/c/all?size=${encodeURIComponent(s)}`} className={`tk-press flex h-14 min-w-14 items-center justify-center rounded-full px-5 text-base font-extrabold text-navy ring-2 ring-navy hover:bg-navy hover:text-white ${SOFT[n % 3]}`}>{s}</Link></li>)}</ul>
      </section>
    </>),
    offers: !offers.length ? null : (<>
      <section aria-label="Special offers" className={wrap}>
        <div className="mb-5 flex items-end justify-between"><h2 className="text-2xl md:text-4xl">Special offers</h2><Link href="/offers" className="text-sm underline">View all</Link></div>
        <OffersGrid offers={offers} />
      </section>
    </>),
    trending: !h.trending?.length ? null : (<>
      <ProductRow title={title('trending')} items={h.trending} href="/c/bestseller" />
    </>),
    occasions: !occasions.length ? null : (<>
      <section aria-label="Shop by occasion" className={wrap}>
        <h2 className={h2}>{title('occasions')}</h2>
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-5 md:gap-5">
          {occasions.map((o, n) => (
            <li key={o.name}><Link href={o.href} className={`tk-lift block overflow-hidden rounded-xl p-2 ${SOFT[n % 3]}`}><Photo src={o.image} alt="" width={300} height={300} loading="lazy" className="aspect-square w-full rounded-lg object-cover" /><span className="block px-2 pb-2 pt-3 text-center text-sm font-extrabold">{o.name}</span></Link></li>
          ))}
        </ul>
      </section>
    </>),
    newArrivals: !h.newArrivals?.length ? null : (<>
      <ProductRow title={title('newArrivals')} items={h.newArrivals} href="/c/new-arrivals" />
    </>),
    lookbook: !lookbook.length ? null : (<>
      <section aria-label="Lookbook" className={wrap}>
        <div className="mb-5 flex items-end justify-between gap-3"><h2 className="text-2xl md:text-4xl">{title('lookbook')}</h2><Link href="/blog" className="tk-press flex min-h-11 items-center rounded-full bg-teal px-5 text-sm font-bold text-navy hover:bg-navy hover:text-white">Read the blog</Link></div>
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-6">{lookbook.map((l) => <li key={l.title}><Link href={l.href} className="tk-lift block overflow-hidden rounded-xl"><Photo src={l.image} alt={l.title} width={300} height={400} loading="lazy" className="aspect-[3/4] w-full object-cover" /></Link></li>)}</ul>
      </section>
    </>),
  };
  return (
    <>
      {/* Departments and their round photos, the offer ticket, the banner, then the sections in the order set in the admin. */}
      <HomeTabs categories={cats} />
      {layout.find((l) => l.key === 'strip')?.enabled !== false && parts.strip}
      <div className="pt-3"><HeroSlider banners={h.banners.filter((b) => !isDrawnArt(b.desktopImage) && !isDrawnArt(b.mobileImage))} /></div>
      {parts.offers}
      {layout.filter((l) => l.enabled && l.key !== 'strip').map((l) => <div key={l.key} className="contents">{parts[l.key]}</div>)}
      <RecentRow />
    </>
  );
}
