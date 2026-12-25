import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { SITE_URL } from '@/lib/config';
import { sget } from '@/lib/server-api';
import type { Product, ProductList } from '@/lib/types';
import { DetailTabs } from '@/components/shared/DetailTabs';
import { ProductGrid } from '@/components/shared/ProductGrid';
import { ProductView } from '@/components/shared/ProductView';
import { RecentlyViewed } from '@/components/shared/RecentlyViewed';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const p = await sget<Product>(`/catalog/products/${slug}`);
  if (!p) return { title: 'Product not found' };
  return {
    title: p.name, description: `${p.name} by ${p.brand}. ${p.description}`, alternates: { canonical: `/p/${p.slug}` },
    openGraph: { title: p.name, description: p.description, type: 'website', images: [{ url: `${SITE_URL}${p.images[0]}` }] },
  };
}

/** Product page, rendered on the server with Product structured data (name, image, price, availability). */
export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const p = await sget<Product>(`/catalog/products/${slug}`);
  if (!p) notFound();
  // The two lists do not depend on each other: asked for together, not one after the other (each call is about 0.4 s).
  const [rel, lk] = await Promise.all([
    sget<ProductList>('/catalog/products', { category: p.subSlug, pageSize: 5 }),
    sget<ProductList>('/catalog/products', { category: p.typeSlug === 'accessories' ? 'kurtis' : 'accessories', pageSize: 4 }),
  ]);
  const related = rel?.items.filter((x) => x.id !== p.id).slice(0, 4) ?? [];
  const look = lk?.items ?? [];
  const ld = {
    '@context': 'https://schema.org', '@type': 'Product', name: p.name, sku: p.code, brand: { '@type': 'Brand', name: p.brand }, description: p.description, image: p.images.map((i) => `${SITE_URL}${i}`),
    offers: { '@type': 'Offer', priceCurrency: 'INR', price: (p.fromPrice / 100).toFixed(2), availability: p.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', url: `${SITE_URL}/p/${p.slug}` },
  };
  return (
    <div className="mx-auto max-w-7xl px-4 pt-3 pb-32 md:px-6 md:py-10 md:pb-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      {/* Desktop only (phones need the room for the photo). Empty steps are left out, so there is never "Bras / / name". */}
      <nav aria-label="Breadcrumb" className="mb-4 hidden text-xs font-medium text-muted md:block"><ol className="flex flex-wrap gap-1">
        {[{ href: '/', label: 'Home' }, { href: `/c/${p.categorySlug}`, label: p.category }, { href: `/c/${p.subSlug}`, label: p.typeName }].filter((c) => c.label?.trim()).map((c) => (
          <li key={c.href + c.label} className="flex gap-1"><Link href={c.href} className="hover:underline">{c.label}</Link><span aria-hidden>/</span></li>
        ))}
        <li aria-current="page" className="text-navy">{p.name}</li>
      </ol></nav>
      <div className="grid gap-8 md:grid-cols-[1.2fr_1fr] md:gap-12">
        <ProductView p={p} />
      </div>
      <div className="mt-12"><DetailTabs p={p} /></div>
      {related.length > 0 && <section aria-label="Related products" className="mt-12"><h2 className="mb-5 text-2xl md:text-4xl">You may also like</h2><ProductGrid items={related} /></section>}
      {look.length > 0 && <section aria-label="Complete the look" className="mt-12"><h2 className="mb-5 text-2xl md:text-4xl">Complete the look</h2><ProductGrid items={look} /></section>}
      <RecentlyViewed excludeId={p.id} />
    </div>
  );
}
