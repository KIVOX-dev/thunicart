import type { Metadata } from 'next';
import { sget } from '@/lib/server-api';
import type { Offer } from '@/lib/types';
import { OffersGrid } from '@/components/shared/OffersList';

export const metadata: Metadata = { title: 'Buy one get one offers | Thunikart', alternates: { canonical: '/offers' } };

export default async function OffersPage() {
  const offers = (await sget<Offer[]>('/offers')) ?? [];
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 md:px-6 md:py-10">
      <h1 className="mb-2 text-3xl md:text-5xl">Buy one get one offers</h1>
      <p className="mb-6 text-sm text-muted">The free item is added to your bag automatically when you qualify.</p>
      {offers.length ? <OffersGrid offers={offers} /> : <p className="py-16 text-center text-sm text-muted">There are no offers running right now. Please check back soon.</p>}
    </div>
  );
}
