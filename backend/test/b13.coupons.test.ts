import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppSettings, Coupon, CouponAuditLog, CouponCustomer, CouponUsage, Customer, Order, SalesBill } from '../src/models';
import { outbox } from '../src/adapters/email';
import { signWebhook } from '../src/adapters/payments';
import { setupTest, type TestCtx } from './helpers';
import { A, api, fixtures, key, tokenFor, type Fx } from './b2.helpers';

/**
 * The coupon module end to end: admin management, the shared engine at the counter and in the online store, the limits under
 * concurrency, restoration on cancel and refund, the invoice, the usage report and the audit trail.
 */
let t: TestCtx; let fx: Fx; let h: ReturnType<typeof api>;
let meena: any; let ravi: any;
const addr = { name: 'Asha', phone: '9876543210', line1: '12 Race Course', city: 'Coimbatore', state: 'Tamil Nadu', stateCode: '33', pincode: '641016' };
const sget = (url: string, token?: string) => t.api('GET', `${A}${url}`, { token });
const spost = (url: string, body: unknown, token?: string, idem = false) => t.api('POST', `${A}${url}`, { token, body, headers: idem ? { 'idempotency-key': key() } : {} });
async function shopper(email: string) {
  await spost('/customer/auth/otp/send', { email }); const mail = [...outbox].reverse().find((m) => m.to === email)!; const code = /(\d{6})/.exec(mail.text ?? mail.html)![1]!;
  const r = await spost('/customer/auth/otp/verify', { email, code }); expect(r.status).toBe(200);
  const c: any = await Customer.findOne({ email }).lean();
  return { token: r.body.accessToken as string, id: String(c._id) };
}

beforeAll(async () => {
  t = await setupTest(); fx = await fixtures(t); h = fx.h;
  for (const [v, q] of [[fx.tee, 200], [fx.dress, 50]] as const) await h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Opening for tests', lines: [{ variantId: v.id, qty: q }] });
  for (const id of [fx.tee, fx.dress].map((v) => v.itemId)) await h.put(`/items/${id}`, { showOnWebsite: true });
  meena = (await h.post('/customers', { accountGroup: 'Retail Walk-in', name: 'Meena', mobile: '9876512301', stateCode: '33' })).body;
  ravi = (await h.post('/customers', { accountGroup: 'Retail Walk-in', name: 'Ravi', mobile: '9876512302', stateCode: '33' })).body;
});
afterAll(async () => { await t.close(); });

const future = '2035-12-31T18:29:59.000Z';
const mk = async (b: object) => { const r = await h.post('/coupons', { type: 'flat', value: 5000, endsAt: future, ...b }); expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body; };
const tee = (qty = 1) => ({ variantId: fx.tee.id, qty });
const dress = (qty = 1) => ({ variantId: fx.dress.id, qty });
const preview = async (lines: any[], extra: object = {}) => (await h.post('/pos/preview', { storeId: fx.shop.id, lines, ...extra })).body;
/** Draft, then finalize paying exactly the previewed total in cash. */
async function sell(lines: any[], extra: object = {}, token?: string) {
  const d = await h.post('/pos/bills', { storeId: fx.shop.id, lines, ...extra }, { token }); expect(d.status, JSON.stringify(d.body)).toBe(201);
  const pv = await preview(lines, extra);
  return h.post(`/pos/bills/${d.body.id}/finalize`, { tenders: [{ mode: 'cash', amount: pv.totals.grandTotal }] }, { token });
}

describe('admin: coupon management', () => {
  it('creates general and individual coupons, generates codes, and checks every field on the server', async () => {
    const g = await mk({ name: 'Diwali flat 50', code: 'diwali50', minCartValue: 20000 });
    expect(g).toMatchObject({ code: 'DIWALI50', kind: 'general', state: 'active', channels: ['POS', 'ONLINE'], usedCount: 0, allowCombination: false, restoreOnCancel: true });
    const auto = await mk({ name: 'Auto', autoCode: true, codePrefix: 'VIP' }); expect(auto.code).toMatch(/^VIP[A-Z0-9]{8}$/);
    expect((await h.post('/coupons/generate-code', { prefix: 'GIFT' })).body.code).toMatch(/^GIFT/);
    expect((await h.post('/coupons', { code: 'DIWALI50', type: 'flat', value: 100 })).status).toBe(409);
    expect((await h.post('/coupons', { code: 'NOCUST', kind: 'individual', type: 'flat', value: 100 })).body.fields[0].path).toBe('customers');
    expect((await h.post('/coupons', { code: 'PCT150', type: 'percent', value: 150 })).status).toBe(400);
    expect((await h.post('/coupons', { code: 'BACKWARD', type: 'flat', value: 100, startsAt: future, endsAt: '2030-01-01T00:00:00.000Z' })).body.fields[0].path).toBe('endsAt');
    expect((await h.post('/coupons', { type: 'flat', value: 100 })).body.fields[0].path).toBe('code');
    const ind = await mk({ name: 'Meena birthday', code: 'MEENA-BDAY', kind: 'individual', type: 'percent', value: 20, customers: [{ customerId: meena.id, usageLimit: 1 }] });
    const full = (await h.get(`/coupons/${ind.id}`)).body; expect(full.customers).toMatchObject([{ customerId: meena.id, name: 'Meena', usageLimit: 1 }]);
  });
  it('lists with search (code, name or assigned customer), filters and pagination; edits are versioned and audited', async () => {
    expect((await h.get('/coupons?q=meena')).body.items.map((c: any) => c.code)).toEqual(['MEENA-BDAY']);
    expect((await h.get('/coupons?kind=individual')).body.total).toBe(1);
    const p1 = (await h.get('/coupons?pageSize=1&page=1')).body; expect(p1.items).toHaveLength(1); expect(p1.nextPage).toBe(2);
    const c = (await h.get('/coupons?q=DIWALI50')).body.items[0];
    const e = await h.put(`/coupons/${c.id}`, { value: 6000, version: c.version }); expect(e.status).toBe(200); expect(e.body.value).toBe(6000);
    expect((await h.put(`/coupons/${c.id}`, { value: 7000, version: c.version })).status).toBe(409); // stale
    const hist = (await h.get(`/coupons/${c.id}/history`)).body; expect(hist.audit.map((a: any) => a.action)).toEqual(['update', 'create']);
  });
  it('coupon management is permission controlled; the cashier can still apply coupons on a bill', async () => {
    const sales = await tokenFor(t, 'Sales', 'coupon-sales@x.in');
    expect((await h.get('/coupons', sales)).status).toBe(403);
    expect((await h.post('/coupons', { code: 'HACK', type: 'flat', value: 100 }, { token: sales })).status).toBe(403);
    const r = await h.post('/pos/preview', { storeId: fx.shop.id, lines: [tee(2)], coupons: ['DIWALI50'] }, { token: sales });
    expect(r.status).toBe(200); expect(r.body.coupons.applied[0]).toMatchObject({ code: 'DIWALI50', discount: 6000 });
  });
});

describe('POS billing with coupons', () => {
  it('valid individual coupon for the assigned customer: discount on the bill, the invoice and the usage history', async () => {
    const pv = await preview([tee(2)], { customerId: meena.id, coupons: ['meena-bday'] });
    expect(pv.coupons).toMatchObject({ discount: 18000, applied: [{ code: 'MEENA-BDAY', kind: 'individual', discount: 18000 }], errors: [] });
    expect(pv.totals.grandTotal).toBe(72000);
    const r = await sell([tee(2)], { customerId: meena.id, coupons: ['MEENA-BDAY'] }); expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ grandTotal: 72000, couponDiscount: 18000, coupons: [{ code: 'MEENA-BDAY', discount: 18000 }] });
    expect(r.body.snapshot.coupons).toEqual([{ code: 'MEENA-BDAY', name: 'Meena birthday', discount: 18000 }]);
    const u: any = await CouponUsage.findOne({ invoiceNumber: r.body.invoiceNumber }).lean();
    expect(u).toMatchObject({ code: 'MEENA-BDAY', kind: 'individual', channel: 'POS', status: 'redeemed', discount: 18000, orderAmount: 72000, grossAmount: 90000, customerName: 'Meena', customerMobile: '9876512301' });
    // POS invoice generation: the printed invoice shows the coupon
    const html = await t.api('GET', `${A}/sales/invoices/${r.body.id}/print?format=html&size=3in`, { token: t.adminToken });
    expect(html.body).toContain('Coupon MEENA-BDAY');
    // one use for Meena: the second is refused
    expect((await preview([tee(1)], { customerId: meena.id, coupons: ['MEENA-BDAY'] })).coupons.errors[0].errorCode).toBe('COUPON_ALREADY_USED');
  });
  it('individual coupon used by another customer, or with no customer, is refused at preview and at finalize', async () => {
    const ind = await mk({ code: 'RAVI-ONLY', kind: 'individual', customers: [{ customerId: ravi.id, usageLimit: 0 }], usageLimitPerCustomer: 2 });
    expect((await preview([tee(1)], { customerId: meena.id, coupons: [ind.code] })).coupons.errors[0]).toMatchObject({ errorCode: 'COUPON_NOT_ASSIGNED' });
    expect((await preview([tee(1)], { coupons: [ind.code] })).coupons.errors[0]).toMatchObject({ errorCode: 'COUPON_LOGIN_REQUIRED' });
    const r = await sell([tee(1)], { customerId: meena.id, coupons: [ind.code] }); expect(r.status).toBe(422); expect(r.body.code).toBe('COUPON_NOT_ASSIGNED');
    // the customer can be identified by mobile number at the counter
    const byMobile = await preview([tee(1)], { customer: { name: 'Ravi', mobile: '9876512302' }, coupons: [ind.code] });
    expect(byMobile.coupons.applied[0].code).toBe('RAVI-ONLY'); expect(byMobile.coupons.customer).toMatchObject({ id: ravi.id, name: 'Ravi' });
    const sold = await sell([tee(1)], { customer: { name: 'Ravi', mobile: '9876512302' }, coupons: [ind.code] }); expect(sold.status).toBe(200); expect(sold.body.customerId).toBe(ravi.id);
  });
  it('valid general coupon works for a walk-in customer', async () => {
    await mk({ code: 'WALKIN100', value: 10000 });
    const r = await sell([tee(1)], { coupons: ['WALKIN100'] }); expect(r.status).toBe(200); expect(r.body).toMatchObject({ grandTotal: 35000, couponDiscount: 10000 });
  });
  it('expired, not yet started and inactive coupons are refused', async () => {
    const c = await mk({ code: 'SOONOVER' });
    await Coupon.updateOne({ _id: c.id }, { $set: { endsAt: new Date(Date.now() - 60000) } });
    expect((await preview([tee(1)], { coupons: ['SOONOVER'] })).coupons.errors[0].errorCode).toBe('COUPON_EXPIRED');
    expect((await sell([tee(1)], { coupons: ['SOONOVER'] })).body.code).toBe('COUPON_EXPIRED');
    expect((await h.post(`/coupons/${c.id}/activate`)).body.code).toBe('COUPON_EXPIRED');
    await mk({ code: 'NEXTYEAR', startsAt: '2034-01-01T00:00:00.000Z' });
    expect((await preview([tee(1)], { coupons: ['NEXTYEAR'] })).coupons.errors[0].errorCode).toBe('COUPON_NOT_STARTED');
    const off = await mk({ code: 'SWITCHED' });
    expect((await h.post(`/coupons/${off.id}/deactivate`)).body.state).toBe('inactive');
    expect((await sell([tee(1)], { coupons: ['SWITCHED'] })).body.code).toBe('COUPON_INACTIVE');
    expect((await h.post(`/coupons/${off.id}/activate`)).body.state).toBe('active');
    expect((await preview([tee(1)], { coupons: ['SWITCHED'] })).coupons.applied).toHaveLength(1);
  });
  it('minimum purchase and maximum discount', async () => {
    await mk({ code: 'MIN1000', minCartValue: 100000 });
    expect((await preview([tee(2)], { coupons: ['MIN1000'] })).coupons.errors[0]).toMatchObject({ errorCode: 'COUPON_MIN_CART' });
    expect((await preview([tee(3)], { coupons: ['MIN1000'] })).coupons.applied[0].discount).toBe(5000);
    await mk({ code: 'HALFCAP', type: 'percent', value: 50, maxDiscount: 10000 });
    const pv = await preview([tee(2)], { coupons: ['HALFCAP'] }); expect(pv.coupons.applied[0].discount).toBe(10000); expect(pv.totals.grandTotal).toBe(80000);
  });
  it('usage limit reached', async () => {
    await mk({ code: 'ONLYONE', usageLimitTotal: 1 });
    expect((await sell([tee(1)], { coupons: ['ONLYONE'] })).status).toBe(200);
    expect((await sell([tee(1)], { coupons: ['ONLYONE'] })).body.code).toBe('COUPON_LIMIT_REACHED');
    expect((await h.get('/coupons?state=used_up')).body.items.map((c: any) => c.code)).toContain('ONLYONE');
  });
  it('product and category restrictions; channel restrictions', async () => {
    await mk({ code: 'DRESSES', type: 'percent', value: 10, includeVariantIds: [fx.dress.id] });
    expect((await preview([tee(1)], { coupons: ['DRESSES'] })).coupons.errors[0].errorCode).toBe('COUPON_NOT_APPLICABLE');
    expect((await preview([tee(1), dress(1)], { coupons: ['DRESSES'] })).coupons.applied[0].discount).toBe(14990);
    await mk({ code: 'WEBONLY', channels: ['ONLINE'] });
    expect((await preview([tee(1)], { coupons: ['WEBONLY'] })).coupons.errors[0].errorCode).toBe('COUPON_CHANNEL');
  });
  it('combination rules: two coupons, and a coupon beside a manual discount', async () => {
    await mk({ code: 'STACK-A', value: 1000, allowCombination: true }); await mk({ code: 'STACK-B', value: 2000, allowCombination: true }); await mk({ code: 'SOLO', value: 3000 });
    const both = await preview([tee(2)], { coupons: ['STACK-A', 'STACK-B'] }); expect(both.coupons.discount).toBe(3000); expect(both.coupons.errors).toHaveLength(0);
    const solo = await preview([tee(2)], { coupons: ['STACK-A', 'SOLO'] }); expect(solo.coupons.applied.map((c: any) => c.code)).toEqual(['STACK-A']); expect(solo.coupons.errors[0].errorCode).toBe('COUPON_COMBINATION');
    expect((await sell([tee(2)], { coupons: ['STACK-A', 'SOLO'] })).body.code).toBe('COUPON_COMBINATION');
    const manual = { billDiscount: { type: 'amount', value: 1000 } };
    expect((await preview([tee(2)], { ...manual, coupons: ['SOLO'] })).coupons.errors[0].errorCode).toBe('COUPON_COMBINATION');
    expect((await preview([tee(2)], { ...manual, coupons: ['STACK-A'] })).coupons.applied).toHaveLength(1);
  });
  it('the coupon is not a manual discount: a cashier with a 10% limit can redeem a 50% coupon, but cannot send a discount amount', async () => {
    await mk({ code: 'HALF', type: 'percent', value: 50 });
    const sales = await tokenFor(t, 'Sales', 'coupon-cashier@x.in');
    const r = await sell([tee(2)], { coupons: ['HALF'], couponDiscount: 90000 }, sales);
    expect(r.status, JSON.stringify(r.body)).toBe(200); expect(r.body).toMatchObject({ couponDiscount: 45000, grandTotal: 45000 });
  });
});

describe('one usage count across channels', () => {
  it('a coupon redeemed online counts at the counter, and the other way round', async () => {
    const c = await mk({ code: 'BOTHWAYS', usageLimitTotal: 2, usageLimitPerCustomer: 1 });
    const s = await shopper('bothways@example.com');
    await spost('/cart', { variantId: fx.tee.id, qty: 1 }, s.token);
    const cart = (await spost('/cart/coupon', { code: 'bothways' }, s.token)).body; expect(cart.couponDiscount).toBe(5000);
    const o = (await spost('/checkout/start', { address: addr, mobile: '9000011111', paymentMethod: 'cod' }, s.token, true)).body;
    expect(o.status).toBe('confirmed'); expect(o.coupon).toMatchObject({ code: 'BOTHWAYS', discount: 5000 });
    expect(await CouponUsage.findOne({ orderNumber: o.orderNumber }).lean()).toMatchObject({ status: 'redeemed', channel: 'ONLINE', customerMobile: '9000011111' });
    // the same customer at the counter: already used
    expect((await preview([tee(1)], { customerId: s.id, coupons: ['BOTHWAYS'] })).coupons.errors[0].errorCode).toBe('COUPON_ALREADY_USED');
    // another customer at the counter takes the second (last) use; online is now used up for everyone
    expect((await sell([tee(1)], { customerId: meena.id, coupons: ['BOTHWAYS'] })).status).toBe(200);
    expect((await Coupon.findById(c.id).lean() as any).usedCount).toBe(2);
    const s2 = await shopper('late-online@example.com'); await spost('/cart', { variantId: fx.tee.id, qty: 1 }, s2.token);
    expect((await spost('/cart/coupon', { code: 'BOTHWAYS' }, s2.token)).body.code).toBe('COUPON_LIMIT_REACHED');
    const dash = (await h.get('/coupons/dashboard')).body; expect(dash.totals.online.redemptions).toBeGreaterThanOrEqual(1); expect(dash.totals.offline.redemptions).toBeGreaterThanOrEqual(1);
  });
  it('simultaneous redemptions never pass the limit', async () => {
    const c = await mk({ code: 'RACE', usageLimitTotal: 1 });
    const drafts = await Promise.all([1, 2, 3, 4].map(async () => (await h.post('/pos/bills', { storeId: fx.shop.id, lines: [tee(1)], coupons: ['RACE'] })).body.id));
    const results = await Promise.all(drafts.map((id) => h.post(`/pos/bills/${id}/finalize`, { tenders: [{ mode: 'cash', amount: 40000 }] })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((x) => x.status !== 200)) expect(['COUPON_LIMIT_REACHED']).toContain(r.body.code);
    expect((await Coupon.findById(c.id).lean() as any).usedCount).toBe(1);
    expect(await CouponUsage.countDocuments({ couponId: c.id, status: 'redeemed' })).toBe(1);
  });
  it('simultaneous redemptions by one customer never pass the per-customer limit', async () => {
    const c = await mk({ code: 'ONCEEACH', usageLimitPerCustomer: 1 });
    const drafts = await Promise.all([1, 2, 3].map(async () => (await h.post('/pos/bills', { storeId: fx.shop.id, customerId: ravi.id, lines: [tee(1)], coupons: ['ONCEEACH'] })).body.id));
    const results = await Promise.all(drafts.map((id) => h.post(`/pos/bills/${id}/finalize`, { tenders: [{ mode: 'cash', amount: 40000 }] })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await CouponCustomer.findOne({ couponId: c.id, customerId: ravi.id }).lean() as any).usedCount).toBe(1);
  });
});

describe('cancellation, refunds and restoration rules', () => {
  it('a cancelled invoice gives the use back (restoreOnCancel), unless the coupon says otherwise', async () => {
    const back = await mk({ code: 'GIVEBACK', usageLimitTotal: 1 });
    const r = await sell([tee(1)], { coupons: ['GIVEBACK'] }); expect(r.status).toBe(200);
    expect((await h.post(`/sales/invoices/${r.body.id}/cancel`, { note: 'wrong bill' })).status).toBe(200);
    expect(await CouponUsage.findOne({ billId: r.body.id }).lean()).toMatchObject({ status: 'restored' });
    expect((await Coupon.findById(back.id).lean() as any).usedCount).toBe(0);
    expect((await sell([tee(1)], { coupons: ['GIVEBACK'] })).status).toBe(200);
    const keep = await mk({ code: 'NOGIVEBACK', usageLimitTotal: 1, restoreOnCancel: false });
    const r2 = await sell([tee(1)], { coupons: ['NOGIVEBACK'] });
    await h.post(`/sales/invoices/${r2.body.id}/cancel`, { note: 'x' });
    expect(await CouponUsage.findOne({ billId: r2.body.id }).lean()).toMatchObject({ status: 'redeemed' });
    expect((await Coupon.findById(keep.id).lean() as any).usedCount).toBe(1);
    expect(await CouponAuditLog.exists({ couponId: keep.id, action: 'restore_skipped' })).toBeTruthy();
  });
  it('a fully returned and refunded bill follows restoreOnRefund', async () => {
    const c = await mk({ code: 'REFUNDBACK', usageLimitTotal: 5, restoreOnRefund: true });
    const r = await sell([tee(1)], { coupons: ['REFUNDBACK'] });
    await AppSettings.updateOne({ singleKey: 'main' }, { $set: { returnDiscountedItems: true } }, { upsert: true });
    const ret = await h.post('/sales/returns', { invoiceId: r.body.id, reason: 'size', lines: [{ variantId: fx.tee.id, qty: 1 }] });
    await AppSettings.updateOne({ singleKey: 'main' }, { $set: { returnDiscountedItems: false } });
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);
    expect(await CouponUsage.findOne({ billId: r.body.id }).lean()).toMatchObject({ status: 'restored' });
    expect((await Coupon.findById(c.id).lean() as any).usedCount).toBe(0);
  });
  it('online: the use is held while payment is pending, released when the order is cancelled, redeemed when paid', async () => {
    const c = await mk({ code: 'WEBHOLD', usageLimitTotal: 1, channels: ['ONLINE'] });
    const s = await shopper('hold@example.com');
    await spost('/cart', { variantId: fx.tee.id, qty: 1 }, s.token); await spost('/cart/coupon', { code: 'WEBHOLD' }, s.token);
    const o = (await spost('/checkout/start', { address: addr, mobile: '9000022222', paymentMethod: 'online' }, s.token, true)).body;
    expect(o.status).toBe('payment_pending');
    expect(await CouponUsage.findOne({ orderNumber: o.orderNumber }).lean()).toMatchObject({ status: 'reserved' });
    expect((await Coupon.findById(c.id).lean() as any).usedCount).toBe(1);
    expect((await spost(`/customer/orders/${o.id}/cancel`, { note: 'changed my mind' }, s.token, true)).status).toBe(200);
    expect(await CouponUsage.findOne({ orderNumber: o.orderNumber }).lean()).toMatchObject({ status: 'released' });
    expect((await Coupon.findById(c.id).lean() as any).usedCount).toBe(0);
    // now pay for real (the cart still holds the tee and the code): the use becomes a redemption and points at the invoice
    expect((await sget('/cart', s.token)).body).toMatchObject({ itemCount: 1, coupon: { code: 'WEBHOLD' } });
    const o2 = (await spost('/checkout/start', { address: addr, mobile: '9000022222', paymentMethod: 'online' }, s.token, true)).body;
    expect(o2).toMatchObject({ couponDiscount: 5000, coupon: { code: 'WEBHOLD' } });
    const rz = (await spost('/checkout/pay', { orderId: o2.id }, s.token, true)).body;
    const raw = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_cpn', order_id: rz.razorpayOrderId, amount: o2.payable, status: 'captured' } } } });
    const w = await t.app.inject({ method: 'POST', url: `${A}/webhooks/razorpay`, headers: { 'content-type': 'application/json', 'x-razorpay-signature': signWebhook(raw), 'x-razorpay-event-id': 'evt_cpn' }, payload: raw });
    expect(JSON.parse(w.body).result).toBe('confirmed');
    const inv: any = await SalesBill.findOne({ orderNumber: o2.orderNumber }).lean();
    expect(inv.snapshot.coupons).toEqual([{ code: 'WEBHOLD', discount: 5000 }]); expect(inv.grandTotal).toBe(40000);
    expect(await CouponUsage.findOne({ orderNumber: o2.orderNumber }).lean()).toMatchObject({ status: 'redeemed', invoiceNumber: inv.invoiceNumber });
    // and the paid, invoiced order cancelled: restoreOnCancel gives it back
    expect((await spost(`/customer/orders/${o2.id}/cancel`, { note: 'x' }, s.token, true)).status).toBe(200);
    expect(await CouponUsage.findOne({ orderNumber: o2.orderNumber }).lean()).toMatchObject({ status: 'restored' });
    expect((await Order.findById(o2.id).lean() as any).status).toBe('cancelled');
  });
  it('an abandoned online order (hold expired) releases the held use', async () => {
    const c = await mk({ code: 'ABANDON', usageLimitTotal: 1, channels: ['ONLINE'] });
    const s = await shopper('abandon-coupon@example.com');
    await spost('/cart', { variantId: fx.tee.id, qty: 1 }, s.token); await spost('/cart/coupon', { code: 'ABANDON' }, s.token);
    const o = (await spost('/checkout/start', { address: addr, mobile: '9000033333', paymentMethod: 'online' }, s.token, true)).body;
    await Order.updateOne({ _id: o.id }, { $set: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const { releaseExpiredHolds } = await import('../src/modules/store/orders.service'); await releaseExpiredHolds();
    expect((await Coupon.findById(c.id).lean() as any).usedCount).toBe(0);
  });
});

describe('delete, report and audit', () => {
  it('an unused coupon can be deleted; a used one must be deactivated instead', async () => {
    const unused = await mk({ code: 'TODELETE' });
    expect((await h.del(`/coupons/${unused.id}`)).status).toBe(200);
    const used = (await h.get('/coupons?q=MEENA-BDAY')).body.items[0];
    const r = await h.del(`/coupons/${used.id}`); expect(r.status).toBe(422); expect(r.body.code).toBe('COUPON_HAS_HISTORY');
    expect((await h.put(`/coupons/${used.id}`, { code: 'RENAMED' })).body.code).toBe('COUPON_HAS_HISTORY');
  });
  it('usage report with filters by coupon, customer, dates and channel, and Excel export', async () => {
    const all = (await h.get('/coupons/usage?pageSize=200')).body; expect(all.total).toBeGreaterThan(5);
    const row = all.items.find((x: any) => x.code === 'MEENA-BDAY');
    expect(row).toMatchObject({ kind: 'individual', customerName: 'Meena', customerMobile: '9876512301', discount: 18000, orderAmount: 72000, channel: 'POS', status: 'redeemed' });
    expect(row.document).toMatch(/^POS/);
    expect((await h.get(`/coupons/usage?customerId=${meena.id}`)).body.items.every((x: any) => x.customerId === meena.id)).toBe(true);
    expect((await h.get('/coupons/usage?channel=ONLINE')).body.items.every((x: any) => x.channel === 'ONLINE')).toBe(true);
    expect((await h.get(`/coupons/usage?couponId=${row.couponId}`)).body.total).toBe(1);
    const today = new Date().toISOString().slice(0, 10);
    expect((await h.get(`/coupons/usage?from=2020-01-01&to=2020-12-31`)).body.total).toBe(0);
    expect((await h.get(`/coupons/usage?from=${today}&to=2099-01-01`)).body.total).toBe(all.total);
    const x = await t.api('GET', `${A}/coupons/usage?format=xlsx`, { token: t.adminToken }); expect(x.headers['content-type']).toMatch(/spreadsheetml/);
  });
  it('dashboard counts and the audit trail of redemptions and restorations', async () => {
    const d = (await h.get('/coupons/dashboard')).body;
    expect(d.counts.total).toBeGreaterThan(10); expect(d.counts.individual).toBe(2); expect(d.counts.general).toBe(d.counts.total - 2);
    expect(d.counts.expired).toBeGreaterThanOrEqual(1); expect(d.totals.discount).toBeGreaterThan(0);
    const c = (await h.get('/coupons?q=GIVEBACK')).body.items.find((x: any) => x.code === 'GIVEBACK');
    const actions = (await h.get(`/coupons/${c.id}/history`)).body.audit.map((a: any) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['create', 'redeem', 'restore']));
  });
});
