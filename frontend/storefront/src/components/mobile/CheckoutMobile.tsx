'use client';
import { useState } from 'react';
import type { Checkout } from '../shared/use-checkout';
import { AddressSection, Card, CouponBox, DeliverySection, PaymentSection, Problems, Summary } from '../shared/CheckoutParts';
import { CheckoutSteps } from '../shared/CheckoutSteps';

/**
 * Phone checkout in two steps under the Bag, Address, Payment line: first the contact and address cards, then delivery, coupon, payment and
 * the order summary. Back and Continue (or Place order) stay at the bottom of the screen.
 */
export function CheckoutMobile({ c }: { c: Checkout }) {
  const [step, setStep] = useState<1 | 2>(1);
  const blocked = (c.cart.pricing?.unavailable.length ?? 0) > 0 || !c.cart.pricing;
  const needAddress = c.addressId === 'new' && (!c.form.name || !c.form.mobile || !c.form.line1 || !c.form.city || c.form.pincode.length !== 6);
  const canNext = !needAddress && (!!c.user || /^\S+@\S+\.\S+$/.test(c.email)) && (c.addressId !== 'new' || !!c.dc?.ok);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (step === 1) { setStep(2); window.scrollTo({ top: 0 }); } else void c.place(); }} noValidate aria-label="Checkout" className="pb-28">
      <div className="-mx-4 mb-4"><CheckoutSteps step={step} /></div>
      <div className="flex flex-col gap-4">
        <Problems c={c} />
        {step === 1 && <AddressSection c={c} />}
        {step === 2 && <><DeliverySection c={c} /><Card title="Apply coupon"><CouponBox c={c} /></Card><PaymentSection c={c} /><Card title="Order summary"><Summary c={c} /></Card></>}
      </div>
      <div className="fixed inset-x-0 bottom-0 z-50 flex gap-2 border-t-2 border-navy-50 bg-white px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-2.5 shadow-overlay">
        <button type="button" onClick={() => (step === 2 ? setStep(1) : window.history.back())} className="tk-press min-h-12 flex-1 rounded-xl border-2 border-navy-100 text-base font-bold">{step === 2 ? 'Back' : 'Cancel'}</button>
        <button type="submit" disabled={step === 1 ? !canNext : c.placing || blocked} aria-busy={c.placing} className="tk-press min-h-12 flex-[1.6] rounded-xl bg-orange text-base font-extrabold text-navy shadow-soft disabled:opacity-50">{step === 1 ? 'Continue' : c.placing ? 'Placing your order…' : c.method === 'cod' ? 'Place order' : 'Place order and pay'}</button>
      </div>
    </form>
  );
}
