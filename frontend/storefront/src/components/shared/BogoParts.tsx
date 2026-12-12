'use client';
import Link from 'next/link';
import { formatPaise } from '@/lib/format';
import type { PricedLine } from '@/lib/types';
import { Photo } from './Photo';
import { useCart } from './cart-context';

/** A free line in the bag: no stepper and no remove button, because the offer adds and removes it. */
export function FreeLineRow({ l, compact }: { l: PricedLine; compact?: boolean }) {
  return (
    <li className={`flex gap-3 ${compact ? 'py-3' : 'py-4'}`} data-testid="free-line">
      <Photo src={l.image} alt="" width={72} height={96} className="h-24 w-[72px] rounded-lg object-cover" />
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{l.name} <span className="ml-1 rounded-full bg-teal px-2 py-0.5 text-xs font-extrabold text-white">FREE</span></p>
        <p className="text-xs text-muted">Size {l.size} · {l.color} · Qty {l.qty}</p>
        {l.offerName && <p className="text-xs font-medium text-navy">{l.offerName}</p>}
      </div>
      <div className="text-right text-sm"><strong>{formatPaise(0)}</strong>{(l.originalPrice ?? 0) > 0 && <s className="block text-xs text-muted">{formatPaise((l.originalPrice ?? 0) * l.qty)}</s>}</div>
    </li>
  );
}

/** "BOGO OFFER APPLIED": what was bought, what is free and what was saved. Also asks the customer to pick when the offer lets them choose. */
export function BogoSummaryBox() {
  const { pricing: p, chooseFree } = useCart();
  const b = p?.bogo;
  if (!b || (!b.applied.length && !b.pending.length)) return null;
  return (
    <section aria-label="Buy one get one offers" className="mb-4 rounded-xl border-2 border-teal bg-teal/5 p-4 text-sm" data-testid="bogo-summary">
      {b.applied.map((a) => (
        <div key={a.offerId} className="mb-3 last:mb-0">
          <p className="font-extrabold uppercase tracking-wide text-teal">BOGO offer applied</p>
          <p className="font-medium">{a.title || a.name}</p>
          <dl className="mt-1 flex flex-col gap-0.5 text-xs">
            <div className="flex justify-between"><dt>Purchased</dt><dd>{formatPaise(a.purchasedValue)}</dd></div>
            <div className="flex justify-between"><dt>Free{a.freeItems.length ? `: ${a.freeItems.map((f) => `${f.name ?? 'Item'} × ${f.qty}`).join(', ')}` : ''}</dt><dd>{formatPaise(0)}</dd></div>
            <div className="flex justify-between font-semibold"><dt>You saved</dt><dd>{formatPaise(a.freeValue)}</dd></div>
          </dl>
        </div>
      ))}
      {b.pending.map((x) => (
        <div key={x.offerId} className="mt-3 border-t border-teal/30 pt-3" role="group" aria-label={`Choose your free item for ${x.name}`}>
          <p className="font-semibold">{x.name}: choose your free item</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {x.options.map((o) => (
              <li key={o.variantId}><button type="button" onClick={() => chooseFree(x.offerId, o.variantId)} className="flex min-h-11 items-center gap-2 rounded-lg border-2 border-navy-100 bg-white px-2 py-1 text-left text-xs hover:border-teal">
                <Photo src={o.image ?? ''} alt="" width={32} height={42} className="h-10 w-8 rounded object-cover" /><span>{o.name}{o.size ? ` · ${o.size}` : ''}<br /><b>FREE</b> <s className="text-muted">{formatPaise(o.price)}</s></span>
              </button></li>
            ))}
          </ul>
        </div>
      ))}
      {b.savings > 0 && <p className="mt-3 border-t border-teal/30 pt-2 text-right text-sm font-extrabold">Total saved with offers: {formatPaise(b.savings)}</p>}
    </section>
  );
}

/** Link row used under the cart totals so shoppers can find more offers. */
export const MoreOffersLink = () => <Link href="/offers" className="mt-2 block text-center text-xs underline">See all buy one get one offers</Link>;
