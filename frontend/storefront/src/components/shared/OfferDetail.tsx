'use client';
import { useState } from 'react';
import Link from 'next/link';
import { formatPaise } from '@/lib/format';
import type { Offer, OfferSlot } from '@/lib/types';
import { Photo } from './Photo';
import { useAddOffer } from './OfferCard';

const Slot = ({ s, free, picked, onPick }: { s: OfferSlot; free?: boolean; picked?: boolean; onPick?: () => void }) => (
  <li className={`flex gap-3 rounded-xl border-2 p-2 ${picked ? 'border-teal' : 'border-navy-100'}`}>
    <Photo src={s.image} alt={s.name} width={72} height={96} className="h-24 w-[72px] rounded-lg object-cover" />
    <div className="min-w-0 flex-1 text-sm">
      <Link href={`/p/${s.slug}`} className="font-medium hover:underline">{s.name}</Link>
      <p className="text-xs text-muted">Size {s.size} · {s.color} · Qty {s.qty}</p>
      <p>{free ? <><b className="text-teal">FREE</b> <s className="text-xs text-muted">{formatPaise(s.originalPrice ?? s.mrp)}</s></> : formatPaise(s.price)}</p>
      {!s.inStock && <p className="text-xs text-danger">Out of stock</p>}
      {onPick && <button type="button" onClick={onPick} aria-pressed={picked} className="mt-1 min-h-11 text-xs underline">{picked ? 'Selected' : 'Select'}</button>}
    </div>
  </li>
);

/** Offer page: the products to buy, the free product, the saving and Add to cart. */
export function OfferDetail({ o }: { o: Offer }) {
  const { fixed, add } = useAddOffer(o);
  const [pick, setPick] = useState(o.buy.find((b) => b.inStock)?.variantId);
  return (
    <div className="grid gap-8 md:grid-cols-2">
      <div>
        <span className="rounded-full bg-navy px-3 py-1 text-xs font-extrabold uppercase text-white">{o.badge}</span>
        <h1 className="mt-3 text-3xl md:text-4xl">{o.title}</h1>
        {o.description && <p className="mt-2 text-sm text-muted">{o.description}</p>}
        <p className="mt-3 text-sm font-semibold">You save {formatPaise(o.savings)}</p>
        <p className="mt-1 text-xs text-muted">Valid {new Date(o.validFrom).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })} to {new Date(o.validTo).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}{o.remaining !== null ? ` · ${o.remaining} left` : ''}{o.minPurchaseAmount > 0 ? ` · Minimum ${formatPaise(o.minPurchaseAmount)}` : ''}</p>
        {o.freeSelection === 'customer' && <p className="mt-2 text-xs">You will choose your free item in the bag.</p>}
        <button type="button" disabled={!o.available} onClick={() => add(pick)} className="mt-5 min-h-12 w-full rounded-sm bg-orange text-sm font-semibold uppercase tracking-wider text-navy hover:bg-navy hover:text-white disabled:opacity-50 md:w-auto md:px-10">{o.available ? 'Add to cart' : 'Currently unavailable'}</button>
        {!fixed && <p className="mt-2 text-xs text-muted">Choose which product to buy from the list.</p>}
      </div>
      <div className="flex flex-col gap-5">
        <section aria-label="Buy"><h2 className="mb-2 text-lg font-extrabold">Buy</h2><ul className="flex flex-col gap-2">{o.buy.map((b) => <Slot key={b.variantId} s={b} picked={o.scope !== 'combo' && o.buy.length > 1 ? pick === b.variantId : undefined} onPick={o.scope !== 'combo' && o.buy.length > 1 ? () => setPick(b.variantId) : undefined} />)}</ul></section>
        <section aria-label="Get free"><h2 className="mb-2 text-lg font-extrabold">Get free</h2><ul className="flex flex-col gap-2">{o.free.map((f) => <Slot key={f.variantId} s={f} free />)}</ul></section>
      </div>
    </div>
  );
}
