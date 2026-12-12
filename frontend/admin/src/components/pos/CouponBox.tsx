import { useState, type FormEvent } from 'react';
import { TicketPercent, X } from 'lucide-react';
import { formatPaise } from '@thunikart/shared';
import { Badge, Button, Input } from '@thunikart/ui';
import type { Cart } from '../../features/pos/use-cart';

/**
 * Apply Coupon at the counter. The cashier types a code; the server checks every rule (dates, status, customer, limits,
 * minimum, products, combination) on the next preview and again at finalize, using the same engine as the online store.
 * Nothing about the discount is decided here.
 */
export function CouponBox({ cart, compact = false }: { cart: Cart; compact?: boolean }) {
  const [code, setCode] = useState('');
  const codes = cart.cart.coupons ?? [];
  const info = cart.preview?.coupons;
  const submit = (e: FormEvent) => { e.preventDefault(); if (code.trim()) { cart.applyCoupon(code); setCode(''); } };
  if (!cart.cart.lines.length && !codes.length) return null;
  const pending = codes.filter((c) => !info?.applied.some((a) => a.code === c) && !info?.errors.some((x) => x.code === c));
  return (
    <section aria-label="Coupons on this bill" className={`rounded-xl border-2 border-navy-100 ${compact ? 'p-2' : 'p-3'} text-sm`}>
      <form onSubmit={submit} className="flex items-end gap-2">
        <label className="flex-1 text-xs font-semibold">Coupon code
          <Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Type or scan the code" maxLength={40} className="mt-1 uppercase" autoComplete="off" aria-describedby="coupon-help" disabled={codes.length >= 3} />
        </label>
        <Button type="submit" disabled={!code.trim() || codes.length >= 3}><TicketPercent aria-hidden size={16} />Apply coupon</Button>
      </form>
      <p id="coupon-help" className="mt-1 text-xs text-muted">Personal coupons need the customer: choose the account or type their mobile number.</p>
      <ul className="mt-2 flex flex-col gap-1" aria-live="polite">
        {info?.applied.map((a) => (
          <li key={a.code} className="flex items-center justify-between gap-2 rounded bg-teal-50 px-2 py-1" data-testid="coupon-applied">
            <span><Badge tone="success">{a.code}</Badge> {a.name && a.name !== a.code ? a.name : ''} <b>−{formatPaise(a.discount)}</b></span>
            <button type="button" className="tk-press grid h-8 w-8 place-items-center rounded-full hover:bg-white" onClick={() => cart.removeCoupon(a.code)} aria-label={`Remove coupon ${a.code}`}><X aria-hidden size={14} /></button>
          </li>
        ))}
        {info?.errors.map((x) => (
          <li key={x.code} className="flex items-center justify-between gap-2 rounded bg-danger-bg px-2 py-1 text-danger" role="alert" data-testid="coupon-error">
            <span><b>{x.code}</b>: {x.message}</span>
            <button type="button" className="tk-press grid h-8 w-8 place-items-center rounded-full hover:bg-white" onClick={() => cart.removeCoupon(x.code)} aria-label={`Remove coupon ${x.code}`}><X aria-hidden size={14} /></button>
          </li>
        ))}
        {pending.map((c) => <li key={c} className="px-2 py-1 text-muted">Checking {c}…</li>)}
      </ul>
      {info?.customer && !cart.cart.customer && <p className="mt-1 text-xs">Customer found from the mobile number: <b>{info.customer.name}</b> ({info.customer.mobile}). The bill is saved to this customer.</p>}
      {info && info.discount > 0 && <p className="mt-1 font-semibold">Coupon discount: {formatPaise(info.discount)}</p>}
    </section>
  );
}
