import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Order, StockBalance } from '../src/models';
import { outbox } from '../src/adapters/email';
import { checkoutSignature } from '../src/adapters/payments';
import { setupTest, type TestCtx } from './helpers';
import { A, fixtures, key, type Fx } from './b2.helpers';

/** The storefront posts its browser bag to /shop/api/v1/orders, also as a guest (compat.orders.ts). */
let t: TestCtx; let fx: Fx;
const P = '/shop/api/v1';
beforeAll(async () => {
  t = await setupTest(); fx = await fixtures(t);
  await fx.h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Opening', lines: [{ variantId: fx.tee.id, qty: 20 }] });
  await fx.h.put(`/items/${fx.tee.itemId}`, { showOnWebsite: true });
});
afterAll(async () => { await t.close(); });

const form = { name: 'Person One', mobile: '9638527410', line1: 'Singanalore', line2: 'Kaveri Nagar', city: 'Coimbatore', state: 'Tamil Nadu', pincode: '641016' };
const cookieOf = (r: any) => { const c = [r.headers['set-cookie']].flat().find((x: any) => String(x).startsWith('tk_guest_orders=')); return c ? String(c).split(';')[0]!.split('=')[1]! : ''; };
const place = (body: object, opts: { idem?: string; token?: string; cookies?: Record<string, string> } = {}) => t.api('POST', `${P}/orders`, { body, token: opts.token, cookies: opts.cookies, headers: { 'idempotency-key': opts.idem ?? key() } });

describe('storefront orders', () => {
  it('a guest places a COD order; it is confirmed, the stock is held, and only this browser can open it', async () => {
    const before = (await StockBalance.findOne({ variantId: fx.tee.id }).lean() as any).reserved ?? 0;
    const r = await place({ lines: [{ variantId: fx.tee.id, qty: 2 }], address: form, email: 'demo@gmail.com', coupon: null, useWallet: false, method: 'cod' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'paid', payment: { method: 'cod' }, address: { mobile: '9638527410', city: 'Coimbatore' } });
    expect(r.body.number).toMatch(/^ORD/); expect(r.body.lines[0].qty).toBe(2);
    const c = cookieOf(r); expect(c).toContain(r.body.id);
    expect((await StockBalance.findOne({ variantId: fx.tee.id }).lean() as any).reserved).toBe(before + 2);
    expect((await t.api('GET', `${P}/orders/${r.body.id}`, { cookies: { tk_guest_orders: c } })).body.id).toBe(r.body.id);
    expect((await t.api('GET', `${P}/orders/${r.body.id}`)).status).toBe(404);
    expect(outbox.some((m) => m.to === 'demo@gmail.com' && /placed/.test(m.subject))).toBe(true);
  });

  it('online payment waits with a gateway order; the same Idempotency-Key gives the same order; the practice payment confirms it', async () => {
    const idem = key();
    const body = { lines: [{ variantId: fx.tee.id, qty: 1 }], address: form, email: 'demo@gmail.com', method: 'razorpay' };
    const a = await place(body, { idem }); const b = await place(body, { idem });
    expect(a.status).toBe(201); expect(b.body.id).toBe(a.body.id);
    expect(a.body.status).toBe('pending-payment'); expect(a.body.payment.gatewayOrderId).toMatch(/^order_mock_/); expect(a.body.holdUntil).toBeTruthy();
    const c = cookieOf(a);
    expect((await t.api('POST', `${P}/mock/payments/${a.body.id}/succeed`, { cookies: { tk_guest_orders: c } })).status).toBe(200);
    expect((await t.api('GET', `${P}/orders/${a.body.id}`, { cookies: { tk_guest_orders: c } })).body.status).toBe('paid');
    expect((await Order.findById(a.body.id).lean() as any).invoiceNumber).toBeTruthy();
  });

  it('Razorpay: /pay gives the gateway order and key; only a correct signature for this order confirms it', async () => {
    const a = await place({ lines: [{ variantId: fx.tee.id, qty: 1 }], address: form, email: 'demo@gmail.com', method: 'razorpay' });
    const c = { tk_guest_orders: cookieOf(a) };
    const p = await t.api('POST', `${P}/orders/${a.body.id}/pay`, { cookies: c, body: {} });
    expect(p.status).toBe(200);
    expect(p.body.payment).toMatchObject({ gateway: 'mock', keyId: 'rzp_test_mock' });
    const rzpOrder = p.body.payment.gatewayOrderId; expect(rzpOrder).toMatch(/^order_mock_/);
    const verify = (body: object) => t.api('POST', `${P}/orders/${a.body.id}/verify`, { cookies: c, body });
    expect((await verify({ razorpay_order_id: rzpOrder, razorpay_payment_id: 'pay_1', razorpay_signature: 'forged' })).status).toBe(400);
    expect((await verify({ razorpay_order_id: 'order_other', razorpay_payment_id: 'pay_1', razorpay_signature: checkoutSignature('order_other', 'pay_1') })).status).toBe(400);
    expect((await t.api('GET', `${P}/orders/${a.body.id}`, { cookies: c })).body.status).toBe('pending-payment');
    const ok = await verify({ razorpay_order_id: rzpOrder, razorpay_payment_id: 'pay_1', razorpay_signature: checkoutSignature(rzpOrder, 'pay_1') });
    expect(ok.status).toBe(200); expect(ok.body.status).toBe('paid'); expect(ok.body.payment.status).toBe('paid');
    expect((await Order.findById(a.body.id).lean() as any).razorpayPaymentId).toBe('pay_1');
    // Sent twice (a retry): still one paid order, no error.
    expect((await verify({ razorpay_order_id: rzpOrder, razorpay_payment_id: 'pay_1', razorpay_signature: checkoutSignature(rzpOrder, 'pay_1') })).body.status).toBe('paid');
    // Another browser cannot pay or verify this order.
    expect((await t.api('POST', `${P}/orders/${a.body.id}/pay`, { body: {} })).status).toBe(404);
  });

  it('Razorpay: a payment after the hold ran out is not confirmed by the browser', async () => {
    const a = await place({ lines: [{ variantId: fx.tee.id, qty: 1 }], address: form, email: 'demo@gmail.com', method: 'razorpay' });
    const c = { tk_guest_orders: cookieOf(a) };
    const rzpOrder = a.body.payment.gatewayOrderId;
    await Order.updateOne({ _id: a.body.id }, { $set: { holdExpiresAt: new Date(Date.now() - 60_000) } });
    const r = await t.api('POST', `${P}/orders/${a.body.id}/verify`, { cookies: c, body: { razorpay_order_id: rzpOrder, razorpay_payment_id: 'pay_late', razorpay_signature: checkoutSignature(rzpOrder, 'pay_late') } });
    expect(r.status).toBe(200); expect(r.body.status).not.toBe('paid');
  });

  it('checks the fields, and a guest can cancel before packing', async () => {
    const bad = await place({ lines: [{ variantId: fx.tee.id, qty: 1 }], address: { ...form, mobile: '12', pincode: '1' }, email: 'x', method: 'cod' });
    expect(bad.status).toBe(400);
    expect(bad.body.fields.map((f: any) => f.path).sort()).toEqual(['address.mobile', 'address.pincode', 'email']);
    expect((await place({ lines: [], address: form, email: 'demo@gmail.com' })).status).toBe(422);
    const r = await place({ lines: [{ variantId: fx.tee.id, qty: 1 }], address: form, email: 'demo@gmail.com', method: 'cod' });
    const x = await t.api('POST', `${P}/orders/${r.body.id}/cancel`, { cookies: { tk_guest_orders: cookieOf(r) }, body: {} });
    expect(x.status).toBe(200); expect(x.body.status).toBe('cancelled');
  });

  it('a signed in customer checks out with their token and sees the order in their list', async () => {
    const email = 'shopper@example.com';
    await t.api('POST', `${A}/customer/auth/otp/send`, { body: { email } });
    const mail = [...outbox].reverse().find((m) => m.to === email)!; const code = /(\d{6})/.exec(mail.text ?? mail.html)![1]!;
    const token = (await t.api('POST', `${A}/customer/auth/otp/verify`, { body: { email, code } })).body.accessToken;
    const r = await place({ lines: [{ variantId: fx.tee.id, qty: 1 }], address: { ...form, mobile: '9876500001' }, method: 'cod' }, { token });
    expect(r.status).toBe(201);
    const list = (await t.api('GET', `${P}/orders`, { token })).body;
    expect(list.map((o: any) => o.id)).toContain(r.body.id);
    // That email has signed in, so a guest may not use it.
    const g = await place({ lines: [{ variantId: fx.tee.id, qty: 1 }], address: { ...form, mobile: '9876500002' }, email, method: 'cod' });
    expect(g.status).toBe(409); expect(g.body.code).toBe('SIGN_IN_REQUIRED');
  });
});
