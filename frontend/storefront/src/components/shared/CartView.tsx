'use client';
import { useState } from 'react';
import Link from 'next/link';
import { capi } from '@/lib/client-api';
import { formatPaise } from '@/lib/format';
import type { PricedLine, Product } from '@/lib/types';
import { Icon } from './Icon';
import { useCart } from './cart-context';
import { Photo } from '@/components/shared/Photo';
import { BogoSummaryBox, FreeLineRow, MoreOffersLink } from './BogoParts';
import { CheckoutSteps } from './CheckoutSteps';

/** Size picker on a bag line. The other sizes of the same colour are fetched when it is opened; changing it keeps the quantity. */
function SizePicker({ l }: { l: PricedLine }) {
  const cart = useCart();
  const [sizes, setSizes] = useState<Array<{ id: string; size: string; stock: number }> | null>(null);
  const load = async () => {
    if (sizes || !l.slug) return;
    try { const p = await capi<Product>('GET', `/catalog/products/${l.slug}`); setSizes(p.variants.filter((v) => v.color === l.color).map((v) => ({ id: v.id, size: v.size, stock: v.stock }))); } catch { setSizes([]); }
  };
  const change = (id: string) => { if (id === l.variantId) return; cart.remove(l.variantId); cart.add(id, l.qty); };
  return (
    <label className="relative flex min-h-10 items-center rounded-lg border-2 border-navy-100 pl-3 pr-8 text-sm font-semibold">
      <span className="sr-only">Size for {l.name}</span>Size: {l.size}
      <select value={l.variantId} onFocus={load} onPointerDown={load} onChange={(e) => change(e.target.value)} aria-label={`Size for ${l.name}`} className="absolute inset-0 cursor-pointer opacity-0">
        <option value={l.variantId}>{l.size}</option>
        {(sizes ?? []).filter((s) => s.id !== l.variantId).map((s) => <option key={s.id} value={s.id} disabled={s.stock < 1}>{s.size}{s.stock < 1 ? ' (sold out)' : ''}</option>)}
      </select>
      <Icon name="down" size={16} className="pointer-events-none absolute right-2" />
    </label>
  );
}

/**
 * The bag: the steps, what the shopper saves, one card per item (size, quantity, price, returns), the coupon and offers, and the price
 * details. On a phone the total and Place order stay at the bottom; on a wide screen they sit in a summary beside the items.
 */
export function CartView() {
  const cart = useCart();
  const [code, setCode] = useState('');
  const p = cart.pricing;
  if (!cart.ready) return <p className="py-16 text-center text-sm text-muted">Loading your bag…</p>;
  if (cart.count === 0) return <div className="px-4 py-16 text-center"><span className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-orange-50"><Icon name="bag" size={36} className="text-orange-600" /></span><h1 className="text-2xl md:text-4xl">Your bag is empty</h1><p className="mt-2 text-sm text-muted">Find something you like.</p><Link href="/c/new-arrivals" className="tk-press mt-5 inline-flex min-h-12 items-center rounded-xl bg-orange px-6 text-sm font-bold text-navy shadow-soft">Shop new arrivals</Link></div>;
  const blocked = !p || p.unavailable.length > 0;
  const lines = p?.lines ?? [];
  const mrpTotal = lines.filter((l) => !l.isFree).reduce((a, l) => a + l.mrp * l.qty, 0);
  const mrpSaving = p ? Math.max(0, mrpTotal - p.subtotal) : 0;
  const saving = mrpSaving + (p?.discount ?? 0) + (p?.bogo?.savings ?? 0);
  const card = 'rounded-2xl bg-white p-4 shadow-soft ring-2 ring-navy-50';
  const checkout = (cls: string) => <Link href="/checkout" aria-disabled={blocked} className={`tk-press flex min-h-12 items-center justify-center rounded-xl bg-orange px-6 text-base font-extrabold text-navy shadow-soft hover:bg-navy hover:text-white ${blocked ? 'pointer-events-none opacity-50' : ''} ${cls}`} data-testid="place-order">Place order</Link>;
  return (
    <div className="min-h-screen bg-mist pb-32 md:pb-12">
      <CheckoutSteps step={0} />
      <div className="mx-auto max-w-6xl px-3 pt-4 md:px-6 md:pt-8">
        {saving > 0 && <p className="mb-4 flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-teal-100 to-teal-50 px-4 py-3 text-[15px] font-bold text-navy ring-2 ring-teal-100" data-testid="cart-saving"><Icon name="tag" size={20} className="text-teal-700" />You&apos;re saving <span className="underline decoration-teal decoration-2 underline-offset-4">{formatPaise(saving)}</span> on this order</p>}
        {p && p.unavailable.length > 0 && <div role="alert" className="mb-4 rounded-2xl border-2 border-danger bg-danger-bg p-3 text-sm" data-testid="unavailable"><strong>Some items are not available any more.</strong><ul className="mt-2 flex flex-col gap-2">{p.unavailable.map((g) => <li key={g.variantId} className="flex items-center justify-between gap-2"><span>{g.name} (size {g.size}): {g.message}</span><button type="button" onClick={() => cart.remove(g.variantId)} className="tk-press min-h-11 rounded-lg border-2 border-navy px-3 text-xs font-semibold">Remove</button></li>)}</ul></div>}
        <div className="grid gap-5 md:grid-cols-[1fr_22rem] md:gap-8">
          <section aria-label="Your bag">
            <h1 className="mb-3 text-xl md:text-3xl">Your bag <span className="text-base font-medium text-muted">({cart.count} {cart.count === 1 ? 'item' : 'items'})</span></h1>
            {!p && <p role="status" className={`${card} animate-pulse text-sm text-muted`}>{cart.loading ? 'Getting the latest prices…' : 'We could not load the prices just now. Refresh the page or try again in a moment.'}</p>}
            <ul className="flex flex-col gap-3" aria-label="Items in your bag">
              {lines.map((l) => l.isFree ? <FreeLineRow key={`free-${l.variantId}-${l.offerName}`} l={l} /> : (
                <li key={l.variantId} className={`${card} relative flex gap-3`}>
                  <Link href={`/p/${l.slug}`} className="shrink-0"><Photo src={l.image} alt="" width={96} height={128} className="h-32 w-24 rounded-xl object-cover" /></Link>
                  <div className="min-w-0 flex-1 pr-8">
                    <Link href={`/p/${l.slug}`} className="block text-sm font-bold leading-snug hover:underline">{l.name}</Link>
                    <p className="text-xs text-muted">{l.color}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <SizePicker l={l} />
                      <span className="inline-flex items-center rounded-lg border-2 border-navy-100">
                        <button type="button" aria-label={`Fewer ${l.name}`} onClick={() => cart.setQty(l.variantId, l.qty - 1)} className="flex h-9 w-9 items-center justify-center"><Icon name="minus" size={14} /></button>
                        <span className="min-w-12 text-center text-sm font-semibold">Qty <span data-testid={`cart-qty-${l.variantId}`}>{l.qty}</span></span>
                        <button type="button" aria-label={`More ${l.name}`} onClick={() => cart.setQty(l.variantId, l.qty + 1)} className="flex h-9 w-9 items-center justify-center"><Icon name="plus" size={14} /></button>
                      </span>
                      {l.stock > 0 && l.stock <= 5 && <span className="text-xs font-bold text-danger">{l.stock} left</span>}
                    </div>
                    <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-sm"><strong className="text-base">{formatPaise(l.lineTotal)}</strong>{l.mrp > l.price && <><s className="text-xs text-muted">{formatPaise(l.mrp * l.qty)}</s><span className="text-xs font-bold text-orange-600">{formatPaise((l.mrp - l.price) * l.qty)} off</span></>}</p>
                    <p className="mt-1 flex items-center gap-1 text-xs text-muted"><Icon name="returns" size={14} />7 day exchange</p>
                  </div>
                  <button type="button" onClick={() => cart.remove(l.variantId)} className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full text-navy hover:bg-navy-50" aria-label={`Remove ${l.name} from your bag`}><Icon name="close" size={18} /></button>
                </li>
              ))}
            </ul>
          </section>
          <aside className="flex h-fit flex-col gap-4 md:sticky md:top-36" aria-label="Order totals">
            <div className={card}>
              <BogoSummaryBox />
              <form onSubmit={(e) => { e.preventDefault(); cart.setCoupon(code.trim()); }} className="flex flex-col gap-1" aria-label="Coupon">
                <label htmlFor="coupon" className="flex items-center gap-2 text-sm font-bold"><Icon name="tag" size={18} className="text-orange-600" />Coupon code</label>
                <div className="mt-1 flex gap-2"><input id="coupon" value={code} onChange={(e) => setCode(e.target.value)} className="min-h-12 w-full rounded-xl border-2 border-navy-100 px-4 text-base uppercase focus:border-teal focus:outline-none" placeholder="Enter code" /><button type="submit" className="tk-press min-h-12 shrink-0 rounded-xl border-2 border-navy px-4 text-sm font-bold">Apply</button></div>
                {p?.coupon && <p role="status" className="text-xs font-semibold text-teal-700" data-testid="coupon-ok">{p.coupon.code}: {p.coupon.message}</p>}
                {p?.couponError && <p role="alert" className="text-xs text-danger" data-testid="coupon-error">{p.couponError}</p>}
              </form>
              <MoreOffersLink />
            </div>
            {p && (
              <section aria-label="Price details" className={card}>
                <h2 className="mb-3 text-sm font-bold uppercase tracking-wider text-muted">Price details ({cart.count} {cart.count === 1 ? 'item' : 'items'})</h2>
                <dl className="flex flex-col gap-2 text-sm">
                  <div className="flex justify-between"><dt>Total MRP</dt><dd>{formatPaise(Math.max(mrpTotal, p.subtotal))}</dd></div>
                  {mrpSaving > 0 && <div className="flex justify-between"><dt>Discount on MRP</dt><dd className="font-semibold text-teal-700">-{formatPaise(mrpSaving)}</dd></div>}
                  <div className="flex justify-between"><dt>Subtotal</dt><dd data-testid="cart-subtotal">{formatPaise(p.subtotal)}</dd></div>
                  {p.discount > 0 && <div className="flex justify-between"><dt>Coupon discount</dt><dd className="font-semibold text-teal-700" data-testid="cart-discount">-{formatPaise(p.discount)}</dd></div>}
                  <div className="flex justify-between"><dt>Shipping</dt><dd>{p.shipping ? formatPaise(p.shipping) : <span className="font-semibold text-teal-700">Free</span>}</dd></div>
                  <div className="flex justify-between border-t-2 border-navy-50 pt-3 text-base font-extrabold"><dt>Total amount</dt><dd data-testid="cart-total">{formatPaise(p.total)}</dd></div>
                </dl>
                {checkout('mt-4 hidden w-full md:flex')}
                {p.shipping > 0 && <p className="mt-2 text-center text-xs text-muted">Free shipping above ₹999</p>}
              </section>
            )}
          </aside>
        </div>
      </div>
      <div className="fixed inset-x-0 bottom-0 z-50 border-t-2 border-navy-50 bg-white px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-2 shadow-overlay md:hidden">
        <p className="mb-2 rounded-lg bg-orange-50 py-1 text-center text-xs font-semibold text-navy">{cart.count} {cart.count === 1 ? 'item' : 'items'} · {p ? formatPaise(p.total) : '…'}</p>
        {checkout('w-full')}
      </div>
    </div>
  );
}
