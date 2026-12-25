'use client';
import type { Checkout } from '../shared/use-checkout';
import { AddressSection, Card, CouponBox, DeliverySection, PaymentSection, Problems, Summary } from '../shared/CheckoutParts';
import { CheckoutSteps } from '../shared/CheckoutSteps';

/** Desktop checkout: the steps line, the contact, address, delivery and payment cards on the left, and the order summary beside them. */
export function CheckoutDesktop({ c }: { c: Checkout }) {
  const blocked = (c.cart.pricing?.unavailable.length ?? 0) > 0 || !c.cart.pricing;
  return (
    <>
      <div className="mb-6 overflow-hidden rounded-2xl"><CheckoutSteps step={c.addressId !== 'new' || c.dc?.ok ? 2 : 1} /></div>
      <div className="grid grid-cols-[1fr_24rem] gap-8">
        <form onSubmit={(e) => { e.preventDefault(); void c.place(); }} className="flex flex-col gap-4" noValidate aria-label="Checkout">
          <Problems c={c} />
          <AddressSection c={c} />
          <DeliverySection c={c} />
          <PaymentSection c={c} />
          <button type="submit" disabled={c.placing || blocked} aria-busy={c.placing} className="tk-press min-h-14 rounded-xl bg-orange px-8 text-base font-extrabold text-navy shadow-soft hover:bg-navy hover:text-white disabled:opacity-50">{c.placing ? 'Placing your order…' : c.method === 'cod' ? 'Place order' : 'Place order and pay'}</button>
        </form>
        <aside className="sticky top-36 flex h-fit flex-col gap-4" aria-label="Your order">
          <Card title="Apply coupon"><CouponBox c={c} /></Card>
          <Card title="Your order"><Summary c={c} /></Card>
        </aside>
      </div>
    </>
  );
}
