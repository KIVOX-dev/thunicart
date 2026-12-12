import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BogoFreeMovement, BogoOffer, BogoUsage, Order, SalesBill, StockLedger } from '../src/models';
import { outbox } from '../src/adapters/email';
import { signWebhook } from '../src/adapters/payments';
import { setupTest, type TestCtx } from './helpers';
import { A, api, fixtures, key, stockOf, type Fx } from './b2.helpers';

let t: TestCtx; let fx: Fx; let h: ReturnType<typeof api>; let tok: string; let offer: any;
const get = (url: string, token?: string) => t.api('GET', `${A}${url}`, { token });
const post = (url: string, body: unknown, token?: string, idem = false) => t.api('POST', `${A}${url}`, { token, body, headers: idem ? { 'idempotency-key': key() } : {} });
const addr = { name: 'Ananya', phone: '9876543210', line1: '12 Race Course', city: 'Coimbatore', state: 'Tamil Nadu', stateCode: '33', pincode: '641016' };
async function login(email: string) {
  await post('/customer/auth/otp/send', { email }); const mail = [...outbox].reverse().find((m) => m.to === email)!; const code = /(\d{6})/.exec(mail.text ?? mail.html)![1]!;
  const r = await post('/customer/auth/otp/verify', { email, code }); expect(r.status).toBe(200); return r.body.accessToken as string;
}
beforeAll(async () => {
  t = await setupTest(); fx = await fixtures(t); h = fx.h;
  for (const [v, q] of [[fx.tee, 20], [fx.dress, 10]] as const) await h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Opening', lines: [{ variantId: v.id, qty: q }] });
  for (const id of [fx.tee, fx.dress].map((v) => v.itemId)) await h.put(`/items/${id}`, { showOnWebsite: true });
  const o = await h.post('/bogo/offers?panel=online', { name: 'Online tee + dress', title: 'Buy a tee, get a dress free', description: 'Free dress with every tee', offerType: 'another_product', buy: { scope: 'variants', variantIds: [fx.tee.id], qty: 1 }, free: { mode: 'specific', items: [{ variantId: fx.dress.id, qty: 1 }], grant: 'one_of', selection: 'auto' }, channels: ['POS'], endDate: '2035-12-31', endTime: '23:59' });
  expect(o.status).toBe(201); expect(o.body.channels).toEqual(['ONLINE']); // the online panel can only make online offers
  offer = (await h.post(`/bogo/offers/${o.body.id}/activate?panel=online`)).body; expect(offer.state).toBe('active');
  tok = await login('bogo@example.com');
});
afterAll(async () => { await t.close(); });

describe('storefront', () => {
  it('lists the offer as a card with both products, prices, FREE price 0, validity and the badge; a POS-only offer is not shown', async () => {
    const card = (await get('/store/bogo')).body.items[0];
    expect(card).toMatchObject({ code: offer.offerId, badge: 'BUY 1 GET 1 FREE', savings: 149900, available: true });
    expect(card.buy[0]).toMatchObject({ name: 'Cotton Tee', price: 45000 }); expect(card.free[0]).toMatchObject({ name: 'Floral Dress', price: 0, originalPrice: 149900 }); expect(card.validTo).toBeTruthy();
    const posOnly = await h.post('/bogo/offers', { name: 'POS only', offerType: 'bogo_1_1', buy: { variantIds: [fx.tee.id], qty: 1 }, free: { mode: 'same', qty: 1 }, channels: ['POS'] });
    await h.post(`/bogo/offers/${posOnly.body.id}/activate`);
    expect((await get('/store/bogo')).body.items).toHaveLength(1);
    expect((await get(`/store/bogo/${offer.offerId}`)).body.id).toBe(offer.id); expect((await get(`/store/bogo/${posOnly.body.offerId}`)).status).toBe(404);
    await BogoOffer.deleteOne({ _id: posOnly.body.id });
  });
});

describe('cart and checkout', () => {
  it('Add Offer to Cart puts the tee in the cart and the cart adds the free dress at 0 with the savings; smaller cart loses it', async () => {
    const r = await post(`/store/bogo/${offer.id}/add-to-cart`, {}, tok); expect(r.status).toBe(201);
    const c = (await get('/cart', tok)).body;
    expect(c.lines.find((l: any) => l.isFree)).toMatchObject({ name: 'Floral Dress', unitPrice: 0, lineTotal: 0, originalPrice: 149900 });
    expect(c.bogo).toMatchObject({ savings: 149900, applied: [{ name: offer.name, sets: 1 }] }); expect(c.goodsTotal).toBe(45000); expect(c.itemCount).toBe(1);
    const gone = (await t.api('DELETE', `${A}/cart/items/${fx.tee.id}`, { token: tok })).body;
    expect(gone.lines.filter((l: any) => l.isFree)).toHaveLength(0);
    await post(`/store/bogo/${offer.id}/add-to-cart`, {}, tok);
  });
  it('prices cannot be tampered with: the cart only stores variant and quantity', async () => {
    const r = await post('/cart', { variantId: fx.dress.id, qty: 1, unitPrice: 0, isFree: true }, tok);
    expect(r.status).toBe(201); const c = (await get('/cart', tok)).body;
    expect(c.lines.filter((l: any) => l.variantId === fx.dress.id).map((l: any) => [l.isFree ?? false, l.unitPrice]).sort()).toEqual([[false, 149900], [true, 0]]);
    await t.api('DELETE', `${A}/cart/items/${fx.dress.id}`, { token: tok });
  });
  it('a paid order reserves both products, saves the free line, and the invoice keeps the free line at 0 with a promotional stock issue', async () => {
    const o = (await post('/checkout/start', { address: addr, mobile: '9876543210', paymentMethod: 'online' }, tok, true)).body;
    expect(o.lines.find((l: any) => l.isFree)).toMatchObject({ unitPrice: 0, bogoOfferName: offer.name }); expect(o.bogoSavings).toBe(149900);
    expect((await stockOf(h, fx.dress.id)).reserved).toBe(1); expect((await stockOf(h, fx.tee.id)).reserved).toBe(1);
    const u: any = await BogoUsage.findOne({ orderNumber: o.orderNumber }).lean(); expect(u).toMatchObject({ source: 'online', sets: 1, freeQty: 1, status: 'applied' });
    const rz = (await post('/checkout/pay', { orderId: o.id }, tok)).body;
    const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_b1', order_id: rz.razorpayOrderId, amount: o.payable, status: 'captured' } } } });
    const w = await t.app.inject({ method: 'POST', url: `${A}/webhooks/razorpay`, headers: { 'content-type': 'application/json', 'x-razorpay-signature': signWebhook(raw), 'x-razorpay-event-id': 'evt_b1' }, payload: raw });
    expect(JSON.parse(w.body).result).toBe('confirmed');
    const inv: any = await SalesBill.findOne({ orderNumber: o.orderNumber }).lean();
    expect(inv.lines.find((l: any) => l.isFree)).toMatchObject({ net: 0, unitPrice: 0, isFree: true }); expect(inv.bogo.savings).toBe(149900);
    expect(await StockLedger.findOne({ type: 'PROMO_ISSUE', docNumber: inv.invoiceNumber, variantId: fx.dress.id })).toMatchObject({ qty: -1 });
    expect((await stockOf(h, fx.dress.id)).onHand).toBe(9); expect((await stockOf(h, fx.dress.id)).reserved).toBe(0);
    expect(await BogoFreeMovement.countDocuments({ docNumber: inv.invoiceNumber, kind: 'issue' })).toBe(1);
    expect((await BogoUsage.findOne({ orderNumber: o.orderNumber }).lean() as any).invoiceNumber).toBe(inv.invoiceNumber);
    // cancelling the paid, invoiced order gives everything back
    expect((await post(`/customer/orders/${o.id}/cancel`, { note: 'changed my mind' }, tok, true)).status).toBe(200);
    expect(await BogoUsage.countDocuments({ orderNumber: o.orderNumber, status: 'reversed' })).toBe(1);
    expect((await stockOf(h, fx.dress.id)).onHand).toBe(10); expect((await BogoOffer.findById(offer.id).lean() as any)).toMatchObject({ usedCount: 0, freeIssued: 0 });
  });
  it('an abandoned order (hold expired) gives the offer count back', async () => {
    await post('/cart', { variantId: fx.tee.id, qty: 1 }, tok);
    const o = (await post('/checkout/start', { address: addr, mobile: '9876543210', paymentMethod: 'online' }, tok, true)).body;
    expect((await BogoOffer.findById(offer.id).lean() as any).usedCount).toBe(1);
    await Order.updateOne({ _id: o.id }, { $set: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const { releaseExpiredHolds } = await import('../src/modules/store/orders.service'); await releaseExpiredHolds();
    expect((await BogoOffer.findById(offer.id).lean() as any).usedCount).toBe(0); expect((await stockOf(h, fx.dress.id)).reserved).toBe(0);
  });
  it('a coupon-excluding offer steps aside when a coupon is applied; a customer-choice offer waits for the choice', async () => {
    await BogoOffer.updateOne({ _id: offer.id }, { $set: { allowCoupon: false } });
    await h.post('/coupons', { code: 'TENOFF', type: 'percent', value: 10 });
    await post('/cart', { variantId: fx.tee.id, qty: 1 }, tok);
    const c = (await post('/cart/coupon', { code: 'TENOFF' }, tok)).body; expect(c.lines.filter((l: any) => l.isFree)).toHaveLength(0); expect(c.bogo.skipped[0].reason).toBe('COUPON_CONFLICT');
    await t.api('DELETE', `${A}/cart/coupon`, { token: tok });
    await BogoOffer.updateOne({ _id: offer.id }, { $set: { allowCoupon: true, 'free.selection': 'customer', 'free.items': [{ variantId: fx.dress.id, qty: 1 }, { variantId: fx.tee.id, qty: 1 }] } });
    const p = (await get('/cart', tok)).body.bogo.pending[0]; expect(p.options).toHaveLength(2);
    expect((await post('/checkout/start', { address: addr, mobile: '9876543210', paymentMethod: 'cod' }, tok, true)).status).toBe(422);
    const picked = (await t.api('PUT', `${A}/cart/bogo-choice`, { token: tok, body: { offerId: offer.id, variantId: fx.dress.id } })).body;
    expect(picked.lines.find((l: any) => l.isFree)).toMatchObject({ variantId: fx.dress.id });
    expect((await t.api('PUT', `${A}/cart/bogo-choice`, { token: tok, body: { offerId: offer.id, variantId: fx.kurti?.id ?? fx.tee.id } })).status).toBeLessThan(500);
  });
});
