'use client';
import { useState } from 'react';
import { Modal } from '@thunikart/ui';
import { ApiError, capi } from '@/lib/client-api';
import { MOCK_MODE, RAZORPAY_KEY } from '@/lib/config';
import { formatPaise } from '@/lib/format';
import type { Order } from '@/lib/types';

interface RzpSuccess { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }
interface RzpInstance { open: () => void; on: (event: 'payment.failed', cb: (r: { error?: { description?: string } }) => void) => void }
declare global { interface Window { Razorpay?: new (o: Record<string, unknown>) => RzpInstance } }

let scriptLoading: Promise<void> | null = null;
const loadRazorpay = () => (window.Razorpay ? Promise.resolve() : (scriptLoading ??= new Promise<void>((res, rej) => {
  const s = document.createElement('script'); s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.async = true;
  s.onload = () => res(); s.onerror = () => { scriptLoading = null; rej(new Error('Could not load the payment window. Check your connection and try again.')); };
  document.body.appendChild(s);
})));

/**
 * Payment. When the backend runs real Razorpay (it says so on the order, with its public key) the Razorpay checkout opens.
 * After a successful payment the browser sends Razorpay's signed reply to the backend, which checks the signature with the secret key
 * and confirms the order at once (the webhook confirms it too, as a backup). Closing the window just closes it: the order stays held.
 * With the backend's test payments a practice window is shown instead.
 */
export function PaymentDialog({ order, open, onClose, onDone }: { order: Order; open: boolean; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = order.payment.keyId && order.payment.gateway === 'razorpay' ? order.payment.keyId : RAZORPAY_KEY;
  const live = !MOCK_MODE && (order.payment.gateway === 'razorpay' || (!order.payment.gateway && !!RAZORPAY_KEY)) && !!key;

  const openLive = async () => {
    setBusy(true); setError(null);
    try {
      // A fresh look at the order: the gateway order exists and the 15 minute hold has not run out.
      const fresh = await capi<Order>('POST', `/orders/${order.id}/pay`);
      await loadRazorpay();
      const rzp = new window.Razorpay!({
        key, order_id: fresh.payment.gatewayOrderId, amount: fresh.totals.total, currency: 'INR',
        name: 'Thunikart', description: `Order ${fresh.number}`,
        prefill: { name: fresh.address.name, contact: fresh.address.mobile ? `+91${fresh.address.mobile}` : undefined },
        notes: { order: fresh.number }, theme: { color: '#0B1B54' },
        handler: async (r: RzpSuccess) => {
          try { await capi('POST', `/orders/${order.id}/verify`, r); } catch { /* the webhook still confirms it; the next screen waits for that */ }
          onDone();
        },
        modal: { ondismiss: () => setBusy(false), confirm_close: true },
        retry: { enabled: true, max_count: 3 },
      });
      rzp.on('payment.failed', (r) => setError(r.error?.description ? `${r.error.description} You can try again before the hold ends.` : 'The payment did not go through. You can try again before the hold ends.'));
      rzp.open();
    } catch (e) {
      setError(e instanceof ApiError ? e.friendly : (e as Error).message);
      setBusy(false);
    }
  };
  const pay = async () => { setBusy(true); try { await capi('POST', `/mock/payments/${order.id}/succeed`); onDone(); } finally { setBusy(false); } };
  const fail = async () => { setBusy(true); try { await capi('POST', `/mock/payments/${order.id}/fail`); setFailed(true); } finally { setBusy(false); } };

  if (live) return (
    <Modal open={open} onClose={onClose} title="Pay securely" footer={<button type="button" onClick={onClose} className="min-h-11 px-4 text-sm underline">Not now</button>}>
      <p className="mb-1 text-sm">You will pay <strong>{formatPaise(order.totals.total)}</strong> for order {order.number} on the secure Razorpay window.</p>
      <p className="mb-3 text-xs text-muted">UPI, cards, net banking and wallets. Your items stay held while you pay.</p>
      {error && <p role="alert" className="mb-3 text-sm text-danger" data-testid="pay-error">{error}</p>}
      <button type="button" onClick={openLive} disabled={busy} className="min-h-12 w-full rounded-sm bg-orange text-sm font-semibold uppercase tracking-wider text-navy disabled:opacity-60" data-testid="pay-razorpay">
        {busy ? 'Opening Razorpay…' : `Pay ${formatPaise(order.totals.total)}`}
      </button>
    </Modal>
  );
  return (
    <Modal open={open} onClose={onClose} title="Practice payment" footer={<button type="button" onClick={onClose} className="min-h-11 px-4 text-sm underline">Not now</button>}>
      <p className="mb-3 rounded-xl border-2 border-navy-100 bg-navy-50 p-3 text-xs">Demo mode. No money is taken. This window stands in for Razorpay.</p>
      <dl className="mb-4 text-sm"><div className="flex justify-between"><dt>Order</dt><dd>{order.number}</dd></div><div className="flex justify-between text-base font-semibold"><dt>To pay</dt><dd>{formatPaise(order.totals.total)}</dd></div></dl>
      <fieldset className="mb-4 flex flex-col gap-2"><legend className="sr-only">Pay with</legend>{['UPI', 'Card', 'Net banking', 'EMI'].map((m, i) => <label key={m} className="flex min-h-11 items-center gap-3 rounded-xl border-2 border-navy-100 p-2 text-sm"><input type="radio" name="demo-pay" defaultChecked={i === 0} className="h-4 w-4 accent-[var(--color-navy)]" />{m}</label>)}</fieldset>
      {failed && <p role="alert" className="mb-3 text-sm text-danger">The practice payment failed. You can try again before the stock hold ends.</p>}
      <div className="flex flex-col gap-2">
        <button type="button" disabled={busy} onClick={pay} className="min-h-12 rounded-sm bg-orange text-sm font-semibold uppercase tracking-wider text-navy disabled:opacity-50">Pay {formatPaise(order.totals.total)}</button>
        <button type="button" disabled={busy} onClick={fail} className="min-h-11 rounded-sm border-2 border-navy-100 text-sm">Simulate a failed payment</button>
      </div>
    </Modal>
  );
}
