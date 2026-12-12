import mongoose, { type ClientSession } from 'mongoose';
import { Coupon, CouponAuditLog, CouponCustomer, CouponUsage, Customer, Order, SalesBill } from '../../models';
import { AppError } from '../../lib/errors';
import { checkCombination, checkCoupon, computeDiscount, customerLimitOf, toRuleCoupon, type CouponChannel, type CouponFault, type RuleCoupon, type RuleLine } from '../../lib/couponRules';

/**
 * THE coupon engine. Online checkout (store.service priceCart, orders.service) and counter billing (sales.service) call only
 * these functions, so validation, the discount and the counters are the same everywhere:
 *   evaluateCoupons  - every rule, then the discount. Read only. Throws on the first broken rule (finalize, checkout).
 *   previewCoupons   - the same rules, but reports each code's problem instead of throwing (POS screen while the cashier types).
 *   reserveCoupons   - inside the billing transaction: guarded counters and the usage row. A race that would pass a limit fails with 409.
 *   redeemOrderCoupons / attachCouponInvoice / restoreCoupons - the rest of the online order and invoice life.
 * Nothing here trusts a discount amount sent by a client: callers pass codes and goods, the engine decides the money.
 */
export type Channel = CouponChannel;
export interface CouponLine extends RuleLine {}
export interface AppliedCoupon { couponId: string; code: string; name: string; kind: 'general' | 'individual'; type: string; allowCombination: boolean; discount: number; base: number; message: string }
export interface CouponEvalInput {
  codes: string[]; channel: Channel; customerId?: string | null; lines: CouponLine[];
  /** Manual discount already on the bill (POS line and bill discounts). Only coupons that allow combination may sit beside it. */
  manualDiscount?: number; session?: ClientSession | null; now?: Date;
}

const s = (v: any) => (v === null || v === undefined ? '' : String(v));
const oid = (v: string) => new mongoose.Types.ObjectId(v);
const fault = (f: CouponFault, code?: string) => new AppError(f.status ?? 422, f.code, f.message, [{ path: 'coupon', message: code ?? f.code }]);
export const normalizeCode = (c: string) => c.trim().toUpperCase();
export const isCouponError = (e: any) => String(e?.code ?? '').startsWith('COUPON');

async function firstOrder(customerId: string, session?: ClientSession | null) {
  const [o, b] = await Promise.all([
    Order.exists({ customerId, status: { $nin: ['created', 'payment_pending', 'cancelled'] } }).session(session ?? null),
    SalesBill.exists({ customerId, status: 'finalized' }).session(session ?? null),
  ]);
  return !o && !b;
}

/** Customer rules: individual assignment, per-customer limit, login, first order. */
async function checkCustomer(c: RuleCoupon, channel: Channel, customerId: string | null | undefined, session?: ClientSession | null): Promise<CouponFault | null> {
  const needCustomer = c.kind === 'individual' || c.usageLimitPerCustomer > 0 || c.type === 'first_order';
  if (!customerId) return needCustomer ? { code: 'COUPON_LOGIN_REQUIRED', message: channel === 'ONLINE' ? 'Log in to use this coupon' : 'Select the customer (account or mobile number) to use this coupon' } : null;
  const row: any = await CouponCustomer.findOne({ couponId: c.id, customerId }).session(session ?? null).lean();
  if (c.kind === 'individual' && !row?.assigned) return { code: 'COUPON_NOT_ASSIGNED', message: 'This coupon belongs to another customer' };
  const limit = customerLimitOf(c, row);
  if (limit && (row?.usedCount ?? 0) >= limit) return { code: 'COUPON_ALREADY_USED', message: limit === 1 ? 'This customer has already used this coupon' : `This customer has already used this coupon ${limit} times` };
  if (c.type === 'first_order' && !(await firstOrder(customerId, session))) return { code: 'COUPON_FIRST_ORDER_ONLY', message: 'This coupon is only for a first order' };
  return null;
}

async function loadCoupons(codes: string[], session?: ClientSession | null) {
  const want = [...new Set(codes.map(normalizeCode).filter(Boolean))];
  const rows: any[] = want.length ? await Coupon.find({ code: { $in: want } }).session(session ?? null).lean() : [];
  const by = new Map(rows.map((r) => [r.code as string, r]));
  return want.map((code) => ({ code, doc: by.get(code) ?? null }));
}

/** One code against one bill, without the combination rule. Returns the applied coupon or the broken rule. */
async function evaluateOne(code: string, doc: any, inp: CouponEvalInput, subtotal: number): Promise<{ ok: AppliedCoupon; rule: RuleCoupon } | { err: CouponFault }> {
  if (!doc) return { err: { code: 'COUPON_INVALID', message: 'This coupon code is not valid' } };
  const c = toRuleCoupon(doc); const now = inp.now ?? new Date();
  const f1 = checkCoupon(c, { channel: inp.channel, now }); if (f1) return { err: f1 };
  const f2 = await checkCustomer(c, inp.channel, inp.customerId, inp.session); if (f2) return { err: f2 };
  const r = computeDiscount(c, inp.lines, subtotal); if (r.fault) return { err: r.fault };
  return { rule: c, ok: { couponId: c.id, code: c.code, name: doc.name || c.code, kind: c.kind, type: c.type, allowCombination: c.allowCombination, discount: r.discount, base: r.base, message: `${c.code} applied` } };
}

const subtotalOf = (lines: CouponLine[]) => lines.filter((l) => !l.isFree).reduce((a, l) => a + l.unitPrice * l.qty, 0);
/** Several coupons never take more than the goods are worth. */
function capTotal(applied: AppliedCoupon[], subtotal: number) {
  let left = subtotal; for (const a of applied) { a.discount = Math.min(a.discount, left); left -= a.discount; }
  return applied.reduce((x, a) => x + a.discount, 0);
}

/** Every rule for every code. Throws the first broken rule as a 422 (409 for a limit lost in a race). */
export async function evaluateCoupons(inp: CouponEvalInput): Promise<{ applied: AppliedCoupon[]; total: number }> {
  const found = await loadCoupons(inp.codes, inp.session);
  if (!found.length) return { applied: [], total: 0 };
  const subtotal = subtotalOf(inp.lines);
  const applied: AppliedCoupon[] = []; const rules: RuleCoupon[] = [];
  for (const f of found) { const r = await evaluateOne(f.code, f.doc, inp, subtotal); if ('err' in r) throw fault(r.err, f.code); applied.push(r.ok); rules.push(r.rule); }
  const comb = checkCombination(rules, inp.manualDiscount ?? 0); if (comb) throw fault(comb);
  return { applied, total: capTotal(applied, subtotal) };
}

/** The same rules for the POS screen: each code is applied or carries its reason. Never throws a coupon error. */
export async function previewCoupons(inp: CouponEvalInput): Promise<{ applied: AppliedCoupon[]; errors: { code: string; errorCode: string; message: string }[]; total: number }> {
  const found = await loadCoupons(inp.codes, inp.session);
  const subtotal = subtotalOf(inp.lines);
  const applied: AppliedCoupon[] = []; const rules: RuleCoupon[] = []; const errors: { code: string; errorCode: string; message: string }[] = [];
  for (const f of found) { const r = await evaluateOne(f.code, f.doc, inp, subtotal); if ('err' in r) errors.push({ code: f.code, errorCode: r.err.code, message: r.err.message }); else { applied.push(r.ok); rules.push(r.rule); } }
  // Combination, greedily in the order typed: a coupon stays only if it can sit beside the manual discount and beside every coupon kept so far.
  const manual = inp.manualDiscount ?? 0; const keep: AppliedCoupon[] = []; const kept: RuleCoupon[] = [];
  applied.forEach((a, i) => {
    const f = checkCombination([...kept, rules[i]!], manual);
    if (f) errors.push({ code: a.code, errorCode: f.code, message: f.message }); else { keep.push(a); kept.push(rules[i]!); }
  });
  return { applied: keep, errors, total: capTotal(keep, subtotal) };
}

/** Customer facts for the usage row and the report. */
export async function customerSnap(customerId: string | null | undefined, fallback: { name?: string; mobile?: string } = {}, session?: ClientSession | null) {
  if (!customerId) return { customerName: fallback.name ?? '', customerMobile: fallback.mobile ?? '' };
  const c: any = await Customer.findById(customerId, { name: 1, mobile: 1 }).session(session ?? null).lean();
  return { customerName: c?.name ?? fallback.name ?? '', customerMobile: c?.mobile ?? fallback.mobile ?? '' };
}

/** The customer behind a mobile number typed at the counter, when no account was chosen. */
export async function customerByMobile(mobile: string | undefined, session?: ClientSession | null): Promise<string | undefined> {
  const m = (mobile ?? '').replace(/\D/g, '').slice(-10);
  if (m.length !== 10) return undefined;
  const c: any = await Customer.findOne({ mobile: { $in: [m, `+91${m}`, `91${m}`] } }, { _id: 1 }).session(session ?? null).lean();
  return c ? String(c._id) : undefined;
}

/**
 * Take the uses inside the caller's transaction. The total counter moves with a guard ($expr), the customer's counter is bumped
 * and then checked: two bills racing for the last use cannot both win, because the loser hits a write conflict, is retried by
 * withTransaction, and then fails the guard. `force` (orders placed before this module existed) skips the limits.
 */
export async function reserveCoupons(p: {
  session: ClientSession; applied: AppliedCoupon[]; channel: Channel; status: 'reserved' | 'redeemed'; customerId?: string | null; customer?: { name?: string; mobile?: string };
  storeId?: string; orderId?: string; orderNumber?: string; billId?: string; invoiceNumber?: string; grossAmount: number; orderAmount: number; userId?: string; force?: boolean;
}) {
  const out: any[] = [];
  const snap = await customerSnap(p.customerId, p.customer, p.session);
  for (const a of p.applied) {
    const guard = p.force ? {} : { active: true, $expr: { $or: [{ $eq: ['$usageLimitTotal', 0] }, { $lt: ['$usedCount', '$usageLimitTotal'] }] } };
    const c: any = await Coupon.findOneAndUpdate({ _id: a.couponId, ...guard }, { $inc: { usedCount: 1 } }, { session: p.session, new: true }).lean();
    if (!c) throw new AppError(409, 'COUPON_LIMIT_REACHED', `Coupon ${a.code} has just been used up or switched off. Review the bill again.`, [{ path: 'coupon', message: a.code }]);
    if (p.customerId) {
      const row: any = await CouponCustomer.findOneAndUpdate({ couponId: a.couponId, customerId: p.customerId }, { $inc: { usedCount: 1 }, $setOnInsert: { assigned: false, usageLimit: 0 } }, { session: p.session, new: true, upsert: true }).lean();
      if (!p.force) {
        if (c.kind === 'individual' && !row.assigned) throw new AppError(422, 'COUPON_NOT_ASSIGNED', 'This coupon belongs to another customer', [{ path: 'coupon', message: a.code }]);
        const limit = customerLimitOf(toRuleCoupon(c), row);
        if (limit && row.usedCount > limit) throw new AppError(409, 'COUPON_ALREADY_USED', `This customer has already used coupon ${a.code}`, [{ path: 'coupon', message: a.code }]);
      }
    } else if (!p.force && (c.kind === 'individual' || (c.usageLimitPerCustomer ?? 0) > 0)) throw new AppError(422, 'COUPON_LOGIN_REQUIRED', `Coupon ${a.code} needs a customer`, [{ path: 'coupon', message: a.code }]);
    const now = new Date();
    const [u] = await CouponUsage.create([{
      couponId: a.couponId, code: a.code, couponName: a.name, kind: a.kind, channel: p.channel, customerId: p.customerId || undefined, ...snap,
      storeId: p.storeId, orderId: p.orderId, orderNumber: p.orderNumber, billId: p.billId, invoiceNumber: p.invoiceNumber,
      discount: a.discount, grossAmount: p.grossAmount, orderAmount: p.orderAmount, status: p.status, redeemedAt: p.status === 'redeemed' ? now : null, userId: p.userId,
    }], { session: p.session });
    await CouponAuditLog.create([{ couponId: a.couponId, code: a.code, action: p.status === 'redeemed' ? 'redeem' : 'reserve', userId: p.userId, channel: p.channel, docNumber: p.invoiceNumber ?? p.orderNumber, after: { discount: a.discount, customerId: p.customerId ?? null, usedCount: c.usedCount } }], { session: p.session });
    out.push(u!.toObject());
  }
  return out;
}

/** An online order was paid (or COD accepted): its held uses become redemptions. An older order without a hold is recorded now. */
export async function redeemOrderCoupons(o: any, session: ClientSession) {
  const held: any[] = await CouponUsage.find({ orderNumber: o.orderNumber, status: 'reserved' }).session(session).lean();
  if (held.length) {
    await CouponUsage.updateMany({ orderNumber: o.orderNumber, status: 'reserved' }, { $set: { status: 'redeemed', redeemedAt: new Date() } }, { session });
    await CouponAuditLog.create(held.map((u) => ({ couponId: u.couponId, code: u.code, action: 'redeem', channel: 'ONLINE', docNumber: o.orderNumber, after: { discount: u.discount, customerId: u.customerId ?? null } })), { session, ordered: true });
    return;
  }
  if (!o.coupon?.code || (await CouponUsage.exists({ orderNumber: o.orderNumber }).session(session))) return;
  const c: any = await Coupon.findOne({ code: o.coupon.code }).session(session).lean(); if (!c) return;
  await reserveCoupons({ session, force: true, status: 'redeemed', channel: 'ONLINE', customerId: String(o.customerId), applied: [{ couponId: String(c._id), code: c.code, name: c.name || c.code, kind: c.kind ?? 'general', type: c.type, allowCombination: !!c.allowCombination, discount: o.couponDiscount ?? o.coupon.discount ?? 0, base: 0, message: '' }], orderId: String(o._id), orderNumber: o.orderNumber, storeId: String(o.storeId), grossAmount: o.subtotal ?? 0, orderAmount: o.total ?? 0 });
}

/** The online order became an invoice: the usage rows point at it too. */
export async function attachCouponInvoice(orderNumber: string, billId: string, invoiceNumber: string, session: ClientSession) {
  await CouponUsage.updateMany({ orderNumber, status: { $in: ['reserved', 'redeemed'] } }, { $set: { billId, invoiceNumber } }, { session });
}

/**
 * Give uses back. A held (reserved) use is always released: the order was never paid. A redeemed use follows the coupon's own
 * restoration rule: restoreOnCancel for a cancelled order or invoice, restoreOnRefund for a bill that was fully returned.
 * Safe to call twice: rows are flipped one by one with a status guard.
 */
export async function restoreCoupons(match: { billId?: string; orderNumber?: string }, event: 'cancel' | 'refund', reason: string, session: ClientSession, userId?: string) {
  const or: any[] = []; if (match.billId) or.push({ billId: oid(match.billId) }); if (match.orderNumber) or.push({ orderNumber: match.orderNumber });
  if (!or.length) return { released: 0, restored: 0, kept: 0 };
  const rows: any[] = await CouponUsage.find({ $or: or, status: { $in: ['reserved', 'redeemed'] } }).session(session).lean();
  let released = 0, restored = 0, kept = 0;
  for (const u of rows) {
    const c: any = await Coupon.findById(u.couponId, { restoreOnCancel: 1, restoreOnRefund: 1 }).session(session).lean();
    const giveBack = u.status === 'reserved' || (event === 'cancel' ? c?.restoreOnCancel !== false : !!c?.restoreOnRefund);
    if (!giveBack) {
      kept++;
      await CouponAuditLog.create([{ couponId: u.couponId, code: u.code, action: 'restore_skipped', userId, channel: u.channel, docNumber: u.invoiceNumber ?? u.orderNumber, note: `${reason}: the coupon's rule keeps this use` }], { session });
      continue;
    }
    const to = u.status === 'reserved' ? 'released' : 'restored';
    const flip = await CouponUsage.findOneAndUpdate({ _id: u._id, status: u.status }, { $set: { status: to, closedAt: new Date(), closeReason: reason } }, { session });
    if (!flip) continue;
    await Coupon.updateOne({ _id: u.couponId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }, { session });
    if (u.customerId) await CouponCustomer.updateOne({ couponId: u.couponId, customerId: u.customerId, usedCount: { $gt: 0 } }, { $inc: { usedCount: -1 } }, { session });
    await CouponAuditLog.create([{ couponId: u.couponId, code: u.code, action: to === 'released' ? 'release' : 'restore', userId, channel: u.channel, docNumber: u.invoiceNumber ?? u.orderNumber, note: reason }], { session });
    if (to === 'released') released++; else restored++;
  }
  return { released, restored, kept };
}
