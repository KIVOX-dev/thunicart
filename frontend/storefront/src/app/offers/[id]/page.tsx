import Link from 'next/link';
import { notFound } from 'next/navigation';
import { sget } from '@/lib/server-api';
import type { Offer } from '@/lib/types';
import { OfferDetail } from '@/components/shared/OfferDetail';

export const dynamic = 'force-dynamic';
export default async function OfferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const o = await sget<Offer>(`/offers/${encodeURIComponent(id)}`);
  if (!o) notFound();
  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-6 md:py-10">
      <nav aria-label="Breadcrumb" className="mb-4 text-xs text-muted"><Link href="/offers" className="underline">Offers</Link> / {o.name}</nav>
      <OfferDetail o={o} />
    </div>
  );
}
