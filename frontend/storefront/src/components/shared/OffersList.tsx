import type { Offer } from '@/lib/types';
import { OfferCard } from './OfferCard';

export function OffersGrid({ offers }: { offers: Offer[] }) {
  return <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 md:gap-6">{offers.map((o) => <li key={o.id}><OfferCard o={o} /></li>)}</ul>;
}
