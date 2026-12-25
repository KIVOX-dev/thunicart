import { randomInt } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Cart, Customer, Item, Order, StoreSession, Variant } from '../../models';
import { AppError, badRequest, notFound, unauthorized } from '../../lib/errors';
import { nextNumber } from '../../lib/numberSeries';
import { iso } from '../../lib/list';
import { timingSafeEqual } from 'node:crypto';
import { checkoutSignature, payments } from '../../adapters/payments';
import { authenticateCustomer } from '../../middleware/customerAuth';
import * as ord from '../store/orders.service';

/**
 * Orders for the storefront. The storefront keeps its bag in the browser and posts it to /orders with the address, also as a guest.
 * The API's checkout (/checkout/start) is for a signed in customer and reads the server side cart. This adapter finds the customer
 * (the signed in one, or a guest customer made from the email), writes the bag into that customer's server cart and then runs the
 * same checkout service, so stock holds, prices, coupons, COD rules and confirmation are exactly the API's. The answer is turned into
 * the storefront's Order shape. A guest can open their orders through the tk_guest_orders cookie, as on the demo server.
 */
const GUEST_COOKIE = 'tk_guest_orders';
const OID = /^[a-f\d]{24}$/i;
const STATE_CODES: Record<string, string> = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', punjab: '03', chandigarh: '04', uttarakhand: '05', haryana: '06', delhi: '07', rajasthan: '08', 'uttar pradesh': '09', bihar: '10', sikkim: '11',
  'arunachal pradesh': '12', nagaland: '13', manipur: '14', mizoram: '15', tripura: '16', meghalaya: '17', assam: '18', 'west bengal': '19', jharkhand: '20', odisha: '21', chhattisgarh: '22',
  'madhya pradesh': '23', gujarat: '24', 'dadra and nagar haveli and daman and diu': '26', maharashtra: '27', karnataka: '29', goa: '30', lakshadweep: '31', kerala: '32', 'tamil nadu': '33',
  puducherry: '34', 'andaman and nicobar islands': '35', telangana: '36', 'andhra pradesh': '37', ladakh: '38',
};
const stateCodeOf = (s: string) => STATE_CODES[s.trim().toLowerCase().replace(/&/g, 'and').replace(/\s+/g, ' ')] ?? '33';

const STATUS: Record<string, string> = {
  created: 'pending-payment', payment_pending: 'pending-payment', confirmed: 'paid', packed: 'packed', shipped: 'shipped', out_for_delivery: 'shipped', delivered: 'delivered',
  cancelled: 'cancelled', return_requested: 'return-requested', return_approved: 'return-requested', returned: 'returned', refunded: 'returned',
};
const PAID = new Set(['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'return_requested', 'return_approved', 'returned', 'refunded']);

/** Double clicks and retries send the same Idempotency-Key: the first answer is given again instead of a second order. */
const seen = new Map<string, { at: number; orderId: Promise<string> }>();
const SEEN_MS = 15 * 60 * 1000;

type Img = (req: FastifyRequest, key?: string) => string;

async function shopOrder(req: FastifyRequest, img: Img, o: any) {
  const vids = (o.lines ?? []).map((l: any) => l.variantId);
  const variants: any[] = await Variant.find({ _id: { $in: vids } }).select('itemId').lean();
  const items: any[] = await Item.find({ _id: { $in: variants.map((v) => v.itemId) } }).select('slug images').lean();
  const itemOf = (vid: unknown) => { const v = variants.find((x) => String(x._id) === String(vid)); return v && items.find((i) => String(i._id) === String(v.itemId)); };
  const paid = PAID.has(o.status) || (o.paymentMethod === 'cod' && o.status !== 'cancelled' && !['created', 'payment_pending'].includes(o.status));
  const a = o.address ?? {};
  return {
    id: String(o._id), number: o.orderNumber, status: STATUS[o.status] ?? o.status, createdAt: iso(o.createdAt),
    holdUntil: ['created', 'payment_pending'].includes(o.status) ? iso(o.holdExpiresAt) : null,
    lines: (o.lines ?? []).map((l: any) => {
      const it = itemOf(l.variantId);
      return { variantId: String(l.variantId), productId: String(it?._id ?? l.variantId), slug: it?.slug ?? '', name: l.name, image: it?.images?.[0] ? img(req, it.images[0]) : '', size: l.size || 'Free Size', color: l.color || 'Standard', qty: l.qty, mrp: l.mrp, price: l.unitPrice, lineTotal: l.unitPrice * l.qty, stock: 0, available: true, message: null, ...(l.isFree ? { isFree: true, offerName: l.bogoOfferName, originalPrice: l.freeValue } : {}) };
    }),
    totals: { subtotal: o.subtotal, discount: o.couponDiscount ?? 0, shipping: (o.shipping ?? 0) + (o.codFee ?? 0), tax: o.taxSplit?.tax ?? null, walletUsed: o.walletUsed ?? 0, total: o.payable ?? o.total },
    address: { id: '', name: a.name ?? '', mobile: a.phone ?? '', line1: a.line1 ?? '', line2: a.line2 ?? '', city: a.city ?? '', state: a.state ?? '', pincode: a.pincode ?? '', isDefault: false },
    payment: { method: o.paymentMethod === 'online' ? 'razorpay' : o.paymentMethod, status: o.status === 'cancelled' && !paid ? 'failed' : (o.paymentMethod === 'cod' ? 'pending' : paid ? 'paid' : 'pending'), gatewayOrderId: o.razorpayOrderId ?? '', gateway: payments().kind, keyId: payments().keyId },
    tracking: (o.timeline ?? []).map((t: any) => ({ status: STATUS[t.status] ?? t.status, at: iso(t.at), note: t.note ?? '' })),
    awb: o.shipment?.awb ?? null, canCancel: ['created', 'payment_pending', 'confirmed'].includes(o.status),
    returns: o.returnRequest ? [{ id: String(o._id), orderId: String(o._id), kind: 'return', reason: o.returnRequest.reason ?? '', lines: (o.returnRequest.lines ?? []).map((l: any) => ({ variantId: String(l.variantId), qty: l.qty, name: (o.lines ?? []).find((x: any) => String(x.variantId) === String(l.variantId))?.name ?? '' })), photos: [], status: o.status === 'return_requested' ? 'requested' : 'approved', createdAt: iso(o.returnRequest.at ?? o.updatedAt) }] : [],
    emailSent: o.status !== 'created' && o.status !== 'payment_pending' && o.status !== 'cancelled',
  };
}

const guestIds = (req: FastifyRequest) => String(req.cookies?.[GUEST_COOKIE] ?? '').split(',').filter((x) => OID.test(x));

/** The order, if the signed in customer owns it or this browser placed it as a guest. */
async function ownOrder(req: FastifyRequest, id: string) {
  if (!OID.test(id)) throw notFound('Order');
  const me = await authenticateCustomer(req, false);
  const o: any = await Order.findById(id).lean();
  if (!o || !((me && String(o.customerId) === me.id) || guestIds(req).includes(id))) throw notFound('Order');
  return o;
}

/** A guest checks out with an email. An email that belongs to an account that has signed in must sign in, so a guest cannot use someone's account. */
async function guestCustomer(email: string, name: string, stateCode: string) {
  const c: any = await Customer.findOne({ email, accountGroup: 'E-commerce B2C' });
  if (c) {
    if (!c.active) throw new AppError(403, 'FORBIDDEN', 'This account is not active');
    if (await StoreSession.exists({ email })) throw new AppError(409, 'SIGN_IN_REQUIRED', 'This email has an account. Please sign in to place the order.', [{ path: 'email', message: 'Sign in to use this email' }]);
    return String(c._id);
  }
  const n: any = await Customer.create({ customerId: await nextNumber('CUST'), accountGroup: 'E-commerce B2C', name: name || email.split('@')[0], email, mobile: `pending-${randomInt(0, 2 ** 31).toString(16)}${Date.now().toString(16)}`, stateCode });
  return String(n._id);
}

export function registerOrderCompat(app: FastifyInstance, P: string, img: Img) {
  const audit = (req: FastifyRequest) => (e: any) => { (req.auditEntries ??= []).push(e); };
  const setGuest = (req: FastifyRequest, reply: FastifyReply, id: string) => {
    const ids = [...new Set([...guestIds(req), id])].slice(-10).join(',');
    reply.setCookie(GUEST_COOKIE, ids, { path: '/', maxAge: 30 * 86400, httpOnly: true, sameSite: 'lax', secure: req.protocol === 'https' || String(req.headers['x-forwarded-proto'] ?? '') === 'https' });
  };

  app.post(`${P}/orders`, async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const key = String(req.headers['idempotency-key'] ?? '');
    for (const [k, v] of seen) if (Date.now() - v.at > SEEN_MS) seen.delete(k);
    const me = await authenticateCustomer(req, false);
    const cacheKey = key ? `${me?.id ?? 'guest'}:${key}` : '';
    const prior = cacheKey ? seen.get(cacheKey) : undefined;
    if (prior) { const o: any = await Order.findById(await prior.orderId).lean(); if (o) { if (!me) setGuest(req, reply, String(o._id)); return reply.status(201).send(await shopOrder(req, img, o)); } }

    const lines = (Array.isArray(b.lines) ? b.lines : []).filter((l: any) => OID.test(String(l?.variantId ?? '')) && Number(l?.qty) > 0).map((l: any) => ({ variantId: String(l.variantId), qty: Math.min(20, Math.floor(Number(l.qty))) }));
    if (!lines.length) throw new AppError(422, 'CART_EMPTY', 'Your bag is empty');
    const a = b.address ?? {};
    const addressId = me && OID.test(String(a.id ?? '')) ? String(a.id) : undefined;
    const mobile = String(a.mobile ?? a.phone ?? '').replace(/\D/g, '').slice(-10);
    const fields: Array<{ path: string; message: string }> = [];
    if (!/^[6-9]\d{9}$/.test(mobile)) fields.push({ path: 'address.mobile', message: 'Enter a 10 digit mobile number' });
    if (!addressId) {
      if (String(a.name ?? '').trim().length < 2) fields.push({ path: 'address.name', message: 'Enter your full name' });
      if (String(a.line1 ?? '').trim().length < 3) fields.push({ path: 'address.line1', message: 'Enter your house number and street' });
      if (String(a.city ?? '').trim().length < 2) fields.push({ path: 'address.city', message: 'Enter your city' });
      if (!/^\d{6}$/.test(String(a.pincode ?? ''))) fields.push({ path: 'address.pincode', message: 'Enter a 6 digit pincode' });
    }
    const email = String(b.email ?? '').trim().toLowerCase();
    if (!me && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fields.push({ path: 'email', message: 'Enter your email for order updates' });
    if (fields.length) throw badRequest('Please check the highlighted fields', fields);

    const state = String(a.state ?? '').trim() || 'Tamil Nadu';
    const address = addressId ? undefined : { name: String(a.name).trim(), phone: mobile, line1: String(a.line1).trim(), line2: String(a.line2 ?? '').trim(), city: String(a.city).trim(), state, stateCode: stateCodeOf(state), pincode: String(a.pincode), isDefault: false };

    const run = (async () => {
      let customerId = me?.id ?? await guestCustomer(email, address?.name ?? '', address?.stateCode ?? '33');
      // The bag in the browser becomes this customer's server cart, which the checkout service prices and holds.
      await Cart.findOneAndUpdate({ customerId }, { $set: { items: lines, couponCode: b.coupon ? String(b.coupon).trim().toUpperCase() : null, bogoChoices: b.bogoChoices && typeof b.bogoChoices === 'object' ? b.bogoChoices : {}, touchedAt: new Date() } }, { upsert: true });
      const placed: any = await ord.checkoutStart(customerId, { addressId, address, mobile, paymentMethod: b.method === 'cod' ? 'cod' : 'online', useWallet: !!me && !!b.useWallet }, audit(req));
      customerId = placed.customerId; // the mobile can move the order to the customer who already has that number
      if (placed.paymentMethod === 'online' && placed.status === 'payment_pending') await ord.checkoutPay(customerId, { orderId: placed.id }, audit(req));
      return placed.id as string;
    })();
    if (cacheKey) { seen.set(cacheKey, { at: Date.now(), orderId: run }); run.catch(() => seen.delete(cacheKey)); }
    const id = await run;
    if (!me) setGuest(req, reply, id);
    return reply.status(201).send(await shopOrder(req, img, await Order.findById(id).lean()));
  });

  app.get(`${P}/orders`, async (req, reply) => {
    const me = await authenticateCustomer(req, false);
    const or: any[] = []; if (me) or.push({ customerId: me.id }); const g = guestIds(req); if (g.length) or.push({ _id: { $in: g } });
    if (!or.length) throw unauthorized('Please log in');
    const rows: any[] = await Order.find({ $or: or }).sort({ createdAt: -1 }).limit(50).lean();
    return reply.send(await Promise.all(rows.map((o) => shopOrder(req, img, o))));
  });

  app.get(`${P}/orders/:id`, async (req, reply) => reply.send(await shopOrder(req, img, await ownOrder(req, (req.params as any).id))));

  app.post(`${P}/orders/:id/cancel`, async (req, reply) => {
    const o = await ownOrder(req, (req.params as any).id);
    const me = await authenticateCustomer(req, false);
    await ord.cancelOrder(String(o._id), me?.email ?? 'customer', String((req.body as any)?.note ?? 'Cancelled by the customer'), audit(req), true);
    return reply.send(await shopOrder(req, img, await Order.findById(o._id).lean()));
  });

  /** Before the Razorpay window opens: makes sure the order has a gateway order (made again if needed) and that the 15 minute hold has not run out. */
  app.post(`${P}/orders/:id/pay`, async (req, reply) => {
    const o = await ownOrder(req, (req.params as any).id);
    if (o.paymentMethod !== 'online') throw new AppError(422, 'NO_PAYMENT_NEEDED', 'This order does not need an online payment');
    if (['created', 'payment_pending'].includes(o.status)) await ord.checkoutPay(String(o.customerId), { orderId: String(o._id) }, audit(req));
    return reply.send(await shopOrder(req, img, await Order.findById(o._id).lean()));
  });

  /**
   * After Razorpay checkout succeeds the browser sends razorpay_order_id, razorpay_payment_id and razorpay_signature.
   * The signature is HMAC-SHA256 of "order_id|payment_id" with the key secret, so only Razorpay can make it: a valid one confirms the order
   * at once (the webhook still arrives later and is ignored as already done). A payment after the hold ran out is not confirmed here;
   * the webhook refunds it.
   */
  app.post(`${P}/orders/:id/verify`, async (req, reply) => {
    const o = await ownOrder(req, (req.params as any).id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const orderId = String(b.razorpay_order_id ?? ''); const paymentId = String(b.razorpay_payment_id ?? ''); const sig = String(b.razorpay_signature ?? '');
    if (!paymentId || !sig || !o.razorpayOrderId || orderId !== o.razorpayOrderId) throw new AppError(400, 'BAD_PAYMENT', 'This payment does not belong to this order');
    const want = Buffer.from(checkoutSignature(o.razorpayOrderId, paymentId)); const got = Buffer.from(sig);
    if (want.length !== got.length || !timingSafeEqual(want, got)) {
      audit(req)({ entity: 'online_order', entityId: String(o._id), action: 'payment_bad_signature', after: { paymentId } });
      throw new AppError(400, 'BAD_SIGNATURE', 'We could not verify this payment. If money was taken it will be refunded.');
    }
    if (['created', 'payment_pending'].includes(o.status) && !(o.holdExpiresAt && new Date(o.holdExpiresAt) < new Date())) {
      await ord.confirmOrder(String(o._id), 'razorpay', 'Paid online (Razorpay, signature verified)', audit(req), paymentId);
    }
    return reply.send(await shopOrder(req, img, await Order.findById(o._id).lean()));
  });

  /** The storefront's practice payment window. Works only while the API itself uses the mock payment adapter, never with real Razorpay. */
  app.post(`${P}/mock/payments/:id/:result`, async (req, reply) => {
    const { id, result } = req.params as Record<string, string>;
    if (payments().kind !== 'mock') throw new AppError(409, 'NOT_MOCK', 'Practice payments are off. Pay with Razorpay.');
    const o = await ownOrder(req, id!);
    if (result === 'succeed') await ord.confirmOrder(String(o._id), 'system', 'Paid (practice payment)', audit(req), `pay_mock_${Date.now()}`);
    return reply.send({ ok: true });
  });
}
