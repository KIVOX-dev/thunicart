'use client';
import Link from 'next/link';
import { formatPaise } from '@/lib/format';
import type { Offer } from '@/lib/types';
import { Photo } from './Photo';
import { useCart } from './cart-context';

const when = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** Add the qualifying purchase to the bag. Free goods are never added here: the price call adds them. */
export function useAddOffer(o: Offer) {
  const cart = useCart();
  const fixed = o.scope === 'variants' || o.scope === 'combo';
  return { fixed, add: (variantId?: string) => { const pick = o.scope === 'combo' ? o.buy : [o.buy.find((b) => b.variantId === variantId && b.inStock) ?? o.buy.find((b) => b.inStock)]; cart.addMany(pick.filter(Boolean).map((b) => ({ variantId: b!.variantId, qty: o.scope === 'combo' ? b!.qty : o.buyQty }))); } };
}

/** Promotional card: badge, the purchased product and the free one, the saving, how long it runs and the buttons. */
export function OfferCard({ o }: { o: Offer }) {
  const { fixed, add } = useAddOffer(o);
  const buy = o.buy[0]; const free = o.free[0];
  return (
    <article className="tk-lift flex h-full flex-col overflow-hidden rounded-2xl border-2 border-navy-100 bg-white" data-testid="offer-card">
      <div className="relative bg-gradient-to-br from-orange-100 to-teal-100 p-3">
        <span className="absolute left-3 top-3 z-10 rounded-full bg-navy px-3 py-1 text-xs font-extrabold uppercase tracking-wide text-white">{o.badge}</span>
        {o.thumb || o.banner
          ? <Photo src={o.thumb || o.banner} alt="" width={400} height={300} loading="lazy" className="aspect-[4/3] w-full rounded-xl object-cover" />
          : <div className="grid grid-cols-2 gap-2 pt-8">{[buy, free].map((s, i) => s && <div key={i} className="relative"><Photo src={s.image} alt={s.name} width={200} height={260} loading="lazy" className="aspect-[3/4] w-full rounded-lg object-cover" />{i === 1 && <span className="absolute bottom-1 left-1 rounded bg-teal px-2 py-0.5 text-xs font-extrabold text-white">FREE {formatPaise(0)}</span>}</div>)}</div>}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="text-lg font-extrabold leading-snug">{o.title}</h3>
        {o.description && <p className="line-clamp-2 text-sm text-muted">{o.description}</p>}
        {buy && free && <p className="text-sm">Buy <b>{buy.name}</b> and get <b>{free.name}</b> <span className="font-extrabold text-teal">FREE</span></p>}
        {free?.originalPrice ? <p className="text-sm"><s className="text-muted">{formatPaise(free.originalPrice)}</s> <b>{formatPaise(0)}</b> · You save {formatPaise(o.savings)}</p> : null}
        <p className="text-xs text-muted">Valid till {when(o.validTo)}{o.remaining !== null ? ` · ${o.remaining} left` : ''}{o.minPurchaseAmount > 0 ? ` · Min. ${formatPaise(o.minPurchaseAmount)}` : ''}</p>
        <div className="mt-auto flex gap-2 pt-2">
          <Link href={`/offers/${o.id}`} className="flex min-h-11 flex-1 items-center justify-center rounded-sm border-2 border-navy text-sm font-semibold hover:bg-navy hover:text-white">View offer</Link>
          {fixed && <button type="button" disabled={!o.available} onClick={() => add()} className="min-h-11 flex-1 rounded-sm bg-orange text-sm font-semibold uppercase tracking-wider text-navy hover:bg-navy hover:text-white disabled:opacity-50">{o.available ? 'Add to cart' : 'Sold out'}</button>}
        </div>
      </div>
    </article>
  );
}
