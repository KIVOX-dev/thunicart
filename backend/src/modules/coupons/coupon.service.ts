import mongoose from 'mongoose';
import { couponBody, type CouponBody } from '@thunikart/shared';
import { Brand, Category, Coupon, CouponAuditLog, CouponCustomer, CouponUsage, CouponUse, Customer, Variant } from '../../models';
import { AppError, badRequest, businessRule, notFound } from '../../lib/errors';
import { escapeRegex, iso } from '../../lib/list';
import { couponState, randomCode, toRuleCoupon } from '../../lib/couponRules';
import { describeVariants, istInstant, lookups as bogoLookups, searchProducts as bogoSearch } from '../bogo/bogo.service';
import type { AuthUser } from '../../middleware/auth';
import type { AuditEntry } from '../../middleware/audit';
import type { Col } from '../../lib/excel/write';

type Audit = (e: AuditEntry) => void;
const str = (v: any) => (v === null || v === undefined ? '' : String(v));
const oid = (v: string) => new mongoose.Types.ObjectId(v);
const TZ = 'Asia/Kolkata';

// ---------- DTO ----------
export async function couponDtos(rows: any[], full = false) {
  const now = new Date(); const ids = rows.map((r) => r._id);
  const assigned = ids.length ? await CouponCustomer.aggregate([{ $match: { couponId: { $in: ids }, assigned: true } }, { $group: { _id: '$couponId', n: { $sum: 1 } } }]) : [];
  const an = new Map(assigned.map((a: any) => [str(a._id), a.n as number]));
  const redeemed = ids.length ? await CouponUsage.aggregate([{ $match: { couponId: { $in: ids }, status: 'redeemed' } }, { $group: { _id: '$couponId', n: { $sum: 1 }, d: { $sum: '$discount' } } }]) : [];
  const rm = new Map(redeemed.map((r: any) => [str(r._id), r]));
  let customers = new Map<string, any[]>(); let products = new Map<string, any>(); let names = new Map<string, string>();
  if (full) {
    const rowsC: any[] = await CouponCustomer.find({ couponId: { $in: ids }, assigned: true }).lean();
    const cs: any[] = await Customer.find({ _id: { $in: rowsC.map((r) => r.customerId) } }, { name: 1, mobile: 1, customerId: 1 }).lean(); const cm = new Map(cs.map((c) => [str(c._id), c]));
    customers = new Map(); for (const r of rowsC) { const k = str(r.couponId); const c = cm.get(str(r.customerId)); (customers.get(k) ?? customers.set(k, []).get(k)!).push({ customerId: str(r.customerId), name: c?.name ?? '', mobile: c?.mobile ?? '', code: c?.customerId ?? '', usageLimit: r.usageLimit ?? 0, usedCount: r.usedCount ?? 0 }); }
    products = await describeVariants(rows.flatMap((r) => [...(r.includeVariantIds ?? []), ...(r.excludeVariantIds ?? [])].map(str)));
    const cats: any[] = await Category.find({ _id: { $in: rows.flatMap((r) => [...(r.includeCategoryIds ?? []), ...(r.excludeCategoryIds ?? [])]) } }, { name: 1 }).lean();
    const brs: any[] = await Brand.find({ _id: { $in: rows.flatMap((r) => [...(r.includeBrandIds ?? []), ...(r.excludeBrandIds ?? [])]) } }, { name: 1 }).lean();
    names = new Map([...cats, ...brs].map((x) => [str(x._id), x.name]));
  }
  const prod = (list: any[]) => (list ?? []).map(str).map((id) => products.get(id) ?? { id, name: id });
  const named = (list: any[]) => (list ?? []).map(str).map((id) => ({ id, name: names.get(id) ?? '' }));
  return rows.map((c) => {
    const r = toRuleCoupon(c); const u = rm.get(str(c._id));
    return {
      id: str(c._id), code: c.code, name: c.name || c.code, description: c.description ?? '', kind: r.kind, type: c.type, value: c.value ?? 0, maxDiscount: c.maxDiscount ?? null,
      buyQty: c.buyQty ?? 0, getQty: c.getQty ?? 0, firstOrderKind: c.firstOrderKind ?? 'percent', minCartValue: c.minCartValue ?? 0,
      usageLimitTotal: c.usageLimitTotal ?? 0, usageLimitPerCustomer: c.usageLimitPerCustomer ?? 0, usedCount: c.usedCount ?? 0,
      remaining: c.usageLimitTotal ? Math.max(0, c.usageLimitTotal - (c.usedCount ?? 0)) : null,
      redemptions: u?.n ?? 0, discountGiven: u?.d ?? 0,
      startsAt: iso(c.startsAt), endsAt: iso(c.endsAt), channels: r.channels, active: r.active, state: couponState(r, now),
      allowCombination: r.allowCombination, stackable: r.allowCombination, restoreOnCancel: c.restoreOnCancel !== false, restoreOnRefund: !!c.restoreOnRefund,
      includeCategoryIds: r.includeCategoryIds, excludeCategoryIds: r.excludeCategoryIds, includeBrandIds: r.includeBrandIds, excludeBrandIds: r.excludeBrandIds, includeVariantIds: r.includeVariantIds, excludeVariantIds: r.excludeVariantIds,
      assignedCount: an.get(str(c._id)) ?? 0,
      ...(full ? {
        customers: customers.get(str(c._id)) ?? [], includeProducts: prod(c.includeVariantIds), excludeProducts: prod(c.excludeVariantIds),
        includeCategories: named(c.includeCategoryIds), excludeCategories: named(c.excludeCategoryIds), includeBrands: named(c.includeBrandIds), excludeBrands: named(c.excludeBrandIds),
      } : {}),
      createdAt: iso(c.createdAt), updatedAt: iso(c.updatedAt), version: c.version ?? 0,
    };
  });
}
const one = async (doc: any, full = true) => (await couponDtos([doc], full))[0]!;

// ---------- audit ----------
const snap = (c: any) => c && ({ code: c.code, name: c.name, kind: c.kind, type: c.type, value: c.value, maxDiscount: c.maxDiscount ?? null, minCartValue: c.minCartValue, usageLimitTotal: c.usageLimitTotal, usageLimitPerCustomer: c.usageLimitPerCustomer, startsAt: c.startsAt, endsAt: c.endsAt, channels: c.channels, active: c.active, allowCombination: c.allowCombination, restoreOnCancel: c.restoreOnCancel, restoreOnRefund: c.restoreOnRefund });
async function log(user: AuthUser, c: any, action: string, before: unknown, after: unknown, note = '', session?: mongoose.ClientSession) {
  await CouponAuditLog.create([{ couponId: c?._id, code: c?.code, action, userId: user.id, userName: user.name, before: before ?? null, after: after ?? null, note }], session ? { session } : {});
}

// ---------- codes ----------
export async function generateCode(prefix = '', len = 8) {
  for (let i = 0; i < 20; i++) { const code = randomCode(len, prefix); if (!(await Coupon.exists({ code }))) return code; }
  throw new AppError(409, 'CODE_GENERATION_FAILED', 'Could not find a free code. Try a different prefix.');
}

// ---------- validation and fields ----------
async function buildFields(input: CouponBody, currentId?: string) {
  const errs: { path: string; message: string }[] = [];
  const startsAt = input.startsAt ? new Date(input.startsAt) : null; const endsAt = input.endsAt ? new Date(input.endsAt) : null;
  if (startsAt && endsAt && endsAt <= startsAt) errs.push({ path: 'endsAt', message: 'The expiry must be after the start' });
  if (!currentId && input.active && endsAt && endsAt <= new Date()) errs.push({ path: 'endsAt', message: 'The expiry is already in the past' });
  if (input.type === 'percent' || (input.type === 'first_order' && input.firstOrderKind === 'percent')) { if (input.value <= 0 || input.value > 100) errs.push({ path: 'value', message: 'A percentage is between 0 and 100' }); }
  if (input.type === 'flat' || (input.type === 'first_order' && input.firstOrderKind === 'flat')) { if (!Number.isInteger(input.value) || input.value <= 0) errs.push({ path: 'value', message: 'Enter the discount amount' }); }
  if (input.type === 'buy_x_get_y' && (input.buyQty < 1 || input.getQty < 1)) errs.push({ path: 'buyQty', message: 'Buy and get quantities are needed' });
  if (input.usageLimitTotal && input.usageLimitPerCustomer && input.usageLimitPerCustomer > input.usageLimitTotal) errs.push({ path: 'usageLimitPerCustomer', message: 'The per-customer limit cannot be above the total limit' });
  const overlap = (a: string[], b: string[]) => a.some((x) => b.includes(x));
  if (overlap(input.includeVariantIds, input.excludeVariantIds)) errs.push({ path: 'excludeVariantIds', message: 'A product cannot be both included and excluded' });
  if (overlap(input.includeCategoryIds, input.excludeCategoryIds)) errs.push({ path: 'excludeCategoryIds', message: 'A category cannot be both included and excluded' });
  const customers = [...new Map(input.customers.map((c) => [c.customerId, c])).values()];
  if (input.kind === 'individual' && !customers.length) errs.push({ path: 'customers', message: 'Choose at least one customer for an individual coupon' });
  if (customers.length && (await Customer.countDocuments({ _id: { $in: customers.map((c) => c.customerId) } })) !== customers.length) errs.push({ path: 'customers', message: 'One of the chosen customers does not exist' });
  const vids = [...new Set([...input.includeVariantIds, ...input.excludeVariantIds])];
  if (vids.length && (await Variant.countDocuments({ _id: { $in: vids } })) !== vids.length) errs.push({ path: 'includeVariantIds', message: 'One of the chosen products does not exist' });
  const cids = [...new Set([...input.includeCategoryIds, ...input.excludeCategoryIds])];
  if (cids.length && (await Category.countDocuments({ _id: { $in: cids } })) !== cids.length) errs.push({ path: 'includeCategoryIds', message: 'One of the chosen categories does not exist' });
  if (errs.length) throw badRequest(errs[0]!.message, errs);

  let code = input.code;
  if (!code) { if (!input.autoCode && !currentId) throw badRequest('Enter a coupon code or choose to generate one', [{ path: 'code', message: 'Required' }]); if (!currentId) code = await generateCode(input.codePrefix); }
  if (code && (await Coupon.exists({ code, ...(currentId ? { _id: { $ne: currentId } } : {}) }))) throw new AppError(409, 'DUPLICATE', `The code ${code} is already used by another coupon`, [{ path: 'code', message: 'Already in use' }]);
  const allowCombination = input.allowCombination ?? input.stackable ?? false;
  const fields: Record<string, unknown> = {
    name: input.name || code, description: input.description, kind: input.kind, type: input.type, value: input.value, maxDiscount: input.maxDiscount ?? null,
    buyQty: input.buyQty, getQty: input.getQty, firstOrderKind: input.firstOrderKind, startsAt, endsAt, minCartValue: input.minCartValue,
    usageLimitTotal: input.usageLimitTotal, usageLimitPerCustomer: input.usageLimitPerCustomer, channels: [...new Set(input.channels)],
    includeCategoryIds: input.includeCategoryIds, excludeCategoryIds: input.excludeCategoryIds, includeBrandIds: input.includeBrandIds, excludeBrandIds: input.excludeBrandIds,
    includeVariantIds: input.includeVariantIds, excludeVariantIds: input.excludeVariantIds,
    allowCombination, stackable: allowCombination, restoreOnCancel: input.restoreOnCancel, restoreOnRefund: input.restoreOnRefund, active: input.active,
  };
  if (code) fields.code = code;
  return { fields, customers: input.kind === 'individual' ? customers : [] };
}

/** Individual assignments: add, change limits, remove. Counters of customers who already used it are kept (their history stays). */
async function syncAssignments(user: AuthUser, couponId: string, list: { customerId: string; usageLimit: number }[], session?: mongoose.ClientSession) {
  const want = new Map(list.map((c) => [c.customerId, c]));
  const cur: any[] = await CouponCustomer.find({ couponId }).session(session ?? null).lean();
  for (const r of cur) if (r.assigned && !want.has(str(r.customerId))) await CouponCustomer.updateOne({ _id: r._id }, { $set: { assigned: false } }, { session });
  for (const c of list) await CouponCustomer.updateOne({ couponId, customerId: c.customerId }, { $set: { assigned: true, usageLimit: c.usageLimit, assignedBy: user.id }, $setOnInsert: { usedCount: 0 } }, { upsert: true, session });
}

/** The stored coupon in the request shape, so a partial edit can be laid over it and checked as a whole. */
async function asInput(c: any): Promise<Record<string, unknown>> {
  const assigned: any[] = await CouponCustomer.find({ couponId: c._id, assigned: true }).lean();
  return {
    name: c.name ?? '', description: c.description ?? '', code: c.code, kind: c.kind ?? 'general', type: c.type, value: c.value ?? 0, maxDiscount: c.maxDiscount ?? null, buyQty: c.buyQty ?? 0, getQty: c.getQty ?? 0,
    firstOrderKind: c.firstOrderKind ?? 'percent', startsAt: c.startsAt ? new Date(c.startsAt).toISOString() : null, endsAt: c.endsAt ? new Date(c.endsAt).toISOString() : null, minCartValue: c.minCartValue ?? 0,
    usageLimitTotal: c.usageLimitTotal ?? 0, usageLimitPerCustomer: c.usageLimitPerCustomer ?? 0, channels: c.channels?.length ? c.channels : ['ONLINE'],
    includeCategoryIds: (c.includeCategoryIds ?? []).map(str), excludeCategoryIds: (c.excludeCategoryIds ?? []).map(str), includeBrandIds: (c.includeBrandIds ?? []).map(str), excludeBrandIds: (c.excludeBrandIds ?? []).map(str),
    includeVariantIds: (c.includeVariantIds ?? []).map(str), excludeVariantIds: (c.excludeVariantIds ?? []).map(str),
    customers: assigned.map((a) => ({ customerId: str(a.customerId), usageLimit: a.usageLimit ?? 0 })),
    allowCombination: !!(c.allowCombination ?? c.stackable), restoreOnCancel: c.restoreOnCancel !== false, restoreOnRefund: !!c.restoreOnRefund, active: c.active !== false,
  };
}

// ---------- commands ----------
export async function createCoupon(user: AuthUser, input: CouponBody, audit: Audit) {
  const { fields, customers } = await buildFields(input);
  let doc: any;
  try { doc = await Coupon.create({ ...fields, usedCount: 0, createdBy: user.id, updatedBy: user.id }); }
  catch (e: any) { if (e?.code === 11000) throw new AppError(409, 'DUPLICATE', `The code ${fields.code} is already used by another coupon`, [{ path: 'code', message: 'Already in use' }]); throw e; }
  if (customers.length) await syncAssignments(user, str(doc._id), customers);
  await log(user, doc, 'create', null, { ...snap(doc), customers: customers.length });
  audit({ entity: 'coupon', entityId: str(doc._id), action: 'create', after: snap(doc) });
  return one(doc.toObject());
}

export async function updateCoupon(user: AuthUser, id: string, patch: Record<string, unknown>, audit: Audit) {
  const cur: any = await Coupon.findById(id).lean(); if (!cur) throw notFound('Coupon');
  if (patch.version !== undefined && patch.version !== (cur.version ?? 0)) throw new AppError(409, 'STALE_EDIT', 'This coupon was changed by someone else. Reload it and try again.');
  const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const used = (await CouponUsage.exists({ couponId: cur._id })) || (cur.usedCount ?? 0) > 0;
  // Once a coupon has been used, its code and kind are part of the history: they cannot change.
  if (used && defined.code && defined.code !== cur.code) throw businessRule('This coupon has been used, so its code cannot change. Create a new coupon instead.', 'COUPON_HAS_HISTORY', [{ path: 'code', message: 'Locked after first use' }]);
  if (used && defined.kind && defined.kind !== (cur.kind ?? 'general')) throw businessRule('This coupon has been used, so its type (individual or general) cannot change.', 'COUPON_HAS_HISTORY', [{ path: 'kind', message: 'Locked after first use' }]);
  const merged = couponBody.safeParse({ ...(await asInput(cur)), ...defined });
  if (!merged.success) throw badRequest('Some coupon fields are not valid', merged.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  const { fields, customers } = await buildFields(merged.data, id);
  const doc: any = await Coupon.findOneAndUpdate({ _id: id, version: cur.version ?? 0 }, { $set: { ...fields, updatedBy: user.id }, $inc: { version: 1 } }, { new: true }).lean();
  if (!doc) throw new AppError(409, 'STALE_EDIT', 'This coupon was changed by someone else. Reload it and try again.');
  if (merged.data.kind === 'individual' || 'customers' in defined) await syncAssignments(user, id, customers);
  await log(user, doc, 'update', snap(cur), snap(doc));
  audit({ entity: 'coupon', entityId: id, action: 'update', before: snap(cur), after: snap(doc) });
  return one(doc);
}

export async function setActive(user: AuthUser, id: string, active: boolean, audit: Audit) {
  const cur: any = await Coupon.findById(id).lean(); if (!cur) throw notFound('Coupon');
  if (active && cur.endsAt && new Date(cur.endsAt) <= new Date()) throw businessRule('This coupon has expired. Change its expiry date first.', 'COUPON_EXPIRED');
  const doc: any = await Coupon.findOneAndUpdate({ _id: id }, { $set: { active, updatedBy: user.id }, $inc: { version: 1 } }, { new: true }).lean();
  await log(user, doc, active ? 'activate' : 'deactivate', { active: cur.active }, { active });
  audit({ entity: 'coupon', entityId: id, action: active ? 'activate' : 'deactivate', before: { active: cur.active }, after: { active } });
  return one(doc);
}

/** Delete only a coupon nobody ever used. A coupon with transactions is deactivated instead, so the history and reports stay whole. */
export async function deleteCoupon(user: AuthUser, id: string, audit: Audit) {
  const cur: any = await Coupon.findById(id).lean(); if (!cur) throw notFound('Coupon');
  const history = (await CouponUsage.exists({ couponId: cur._id })) || (await CouponUse.exists({ couponId: cur._id })) || (cur.usedCount ?? 0) > 0;
  if (history) throw businessRule('This coupon has been used, so it cannot be deleted. Deactivate it instead.', 'COUPON_HAS_HISTORY');
  await Coupon.deleteOne({ _id: id }); await CouponCustomer.deleteMany({ couponId: id });
  await log(user, cur, 'delete', snap(cur), null);
  audit({ entity: 'coupon', entityId: id, action: 'delete', before: snap(cur) });
  return { ok: true as const };
}

// ---------- reads ----------
function stateFilter(state: string | undefined, now: Date): Record<string, unknown> {
  const live = { $and: [{ $or: [{ startsAt: null }, { startsAt: { $lte: now } }] }, { $or: [{ endsAt: null }, { endsAt: { $gte: now } }] }] };
  switch (state) {
    case 'inactive': return { active: false };
    case 'expired': return { active: true, endsAt: { $lt: now } };
    case 'scheduled': return { active: true, startsAt: { $gt: now } };
    case 'used_up': return { active: true, ...live, usageLimitTotal: { $gt: 0 }, $expr: { $gte: ['$usedCount', '$usageLimitTotal'] } };
    case 'active': return { active: true, ...live, $expr: { $or: [{ $eq: ['$usageLimitTotal', 0] }, { $lt: ['$usedCount', '$usageLimitTotal'] }] } };
    default: return {};
  }
}
export async function listCoupons(q: { q?: string; kind?: string; state?: string; channel?: string; page: number; pageSize: number; sort: string }) {
  const conds: Record<string, unknown>[] = [stateFilter(q.state, new Date())];
  if (q.kind === 'general') conds.push({ kind: { $ne: 'individual' } }); else if (q.kind) conds.push({ kind: q.kind });
  // coupons made before channels existed were online only
  if (q.channel) conds.push({ $or: [{ channels: q.channel }, ...(q.channel === 'ONLINE' ? [{ channels: { $exists: false } }, { channels: { $size: 0 } }] : [])] });
  if (q.q) {
    const r = new RegExp(escapeRegex(q.q), 'i');
    const cust: any[] = await Customer.find({ $or: [{ name: r }, { mobile: r }] }, { _id: 1 }).limit(50).lean();
    const via = cust.length ? (await CouponCustomer.find({ customerId: { $in: cust.map((c) => c._id) }, assigned: true }, { couponId: 1 }).lean() as any[]).map((x) => x.couponId) : [];
    conds.push({ $or: [{ code: r }, { name: r }, ...(via.length ? [{ _id: { $in: via } }] : [])] });
  }
  const f = { $and: conds };
  const dir = q.sort.startsWith('-') ? -1 : 1; const key = q.sort.replace('-', '');
  const [rows, total] = await Promise.all([Coupon.find(f).sort({ [key]: dir, _id: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(), Coupon.countDocuments(f)]);
  return { items: await couponDtos(rows as any[]), total, nextPage: q.page * q.pageSize < total ? q.page + 1 : null };
}
export async function getCoupon(id: string) { const c: any = await Coupon.findById(id).lean(); if (!c) throw notFound('Coupon'); return one(c); }

export async function couponHistory(id: string) {
  const c: any = await Coupon.findById(id, { _id: 1 }).lean(); if (!c) throw notFound('Coupon');
  const [logs, usage]: any[] = await Promise.all([CouponAuditLog.find({ couponId: id }).sort({ createdAt: -1 }).limit(200).lean(), CouponUsage.find({ couponId: id }).sort({ createdAt: -1 }).limit(200).lean()]);
  return {
    audit: logs.map((l: any) => ({ id: str(l._id), action: l.action, by: l.userName ?? null, channel: l.channel ?? null, docNumber: l.docNumber ?? null, at: iso(l.createdAt), before: l.before, after: l.after, note: l.note ?? '' })),
    usage: usage.map(usageRow),
  };
}

/** Customers for the assignment picker: name, mobile or customer id. */
export async function searchCustomers(q: string, limit = 20) {
  const r = new RegExp(escapeRegex(q.trim()), 'i');
  const rows: any[] = await Customer.find(q.trim() ? { $or: [{ name: r }, { mobile: r }, { customerId: r }, { email: r }] } : {}, { name: 1, mobile: 1, customerId: 1, email: 1 }).sort({ name: 1 }).limit(limit).lean();
  return { items: rows.map((c) => ({ id: str(c._id), name: c.name, mobile: c.mobile, code: c.customerId ?? '', email: c.email ?? '' })) };
}
export const searchProducts = bogoSearch;
export const lookups = bogoLookups;

// ---------- dashboard ----------
const rangeOf = (from?: string, to?: string) => { const a = from ? istInstant(from, '00:00') : null; const b = to ? new Date(istInstant(to, '00:00')!.getTime() + 86400000 - 1) : null; return a || b ? { createdAt: { ...(a ? { $gte: a } : {}), ...(b ? { $lte: b } : {}) } } : {}; };
export async function dashboard(q: { from?: string; to?: string }) {
  const now = new Date(); const cnt = (f: object) => Coupon.countDocuments(f);
  const [total, active, expired, inactive, scheduled, usedUp, individual] = await Promise.all([cnt({}), cnt(stateFilter('active', now)), cnt(stateFilter('expired', now)), cnt(stateFilter('inactive', now)), cnt(stateFilter('scheduled', now)), cnt(stateFilter('used_up', now)), cnt({ kind: 'individual' })]);
  const m = { status: 'redeemed', ...rangeOf(q.from, q.to) };
  const byChannel: any[] = await CouponUsage.aggregate([{ $match: m }, { $group: { _id: '$channel', n: { $sum: 1 }, d: { $sum: '$discount' }, sales: { $sum: '$orderAmount' } } }]);
  const ch = (c: string) => byChannel.find((r) => r._id === c) ?? { n: 0, d: 0, sales: 0 };
  const top: any[] = await CouponUsage.aggregate([{ $match: m }, { $group: { _id: '$couponId', code: { $first: '$code' }, name: { $first: '$couponName' }, n: { $sum: 1 }, d: { $sum: '$discount' } } }, { $sort: { n: -1 } }, { $limit: 10 }]);
  const daily: any[] = await CouponUsage.aggregate([{ $match: m }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: TZ } }, n: { $sum: 1 }, d: { $sum: '$discount' } } }, { $sort: { _id: 1 } }, { $limit: 366 }]);
  const held = await CouponUsage.countDocuments({ status: 'reserved' });
  return {
    counts: { total, active, expired, inactive, scheduled, usedUp, individual, general: total - individual },
    totals: {
      redemptions: ch('POS').n + ch('ONLINE').n, discount: ch('POS').d + ch('ONLINE').d, sales: ch('POS').sales + ch('ONLINE').sales,
      online: { redemptions: ch('ONLINE').n, discount: ch('ONLINE').d }, offline: { redemptions: ch('POS').n, discount: ch('POS').d }, awaitingPayment: held,
    },
    top: top.map((t) => ({ couponId: str(t._id), code: t.code, name: t.name, redemptions: t.n, discount: t.d })),
    daily: daily.map((d) => ({ date: d._id, redemptions: d.n, discount: d.d })),
  };
}

// ---------- usage report ----------
function usageRow(u: any) {
  return {
    id: str(u._id), couponId: str(u.couponId), code: u.code, couponName: u.couponName ?? u.code, kind: u.kind ?? 'general', customerId: u.customerId ? str(u.customerId) : null, customerName: u.customerName ?? '', customerMobile: u.customerMobile ?? '',
    document: u.invoiceNumber ?? u.orderNumber ?? '', invoiceNumber: u.invoiceNumber ?? null, orderNumber: u.orderNumber ?? null, discount: u.discount ?? 0, grossAmount: u.grossAmount ?? 0, orderAmount: u.orderAmount ?? 0,
    channel: u.channel, status: u.status, redeemedAt: iso(u.redeemedAt ?? u.createdAt), at: iso(u.createdAt), closedAt: iso(u.closedAt), closeReason: u.closeReason ?? '',
  };
}
export const USAGE_COLUMNS: Col[] = [
  { key: 'code', label: 'Coupon code' }, { key: 'kind', label: 'Coupon type' }, { key: 'customerName', label: 'Customer' }, { key: 'customerMobile', label: 'Mobile' },
  { key: 'document', label: 'Order / invoice' }, { key: 'discount', label: 'Discount', type: 'paise' }, { key: 'orderAmount', label: 'Order amount', type: 'paise' },
  { key: 'channelLabel', label: 'Sales channel' }, { key: 'redeemedAt', label: 'Redemption date', type: 'date' }, { key: 'status', label: 'Usage status' },
];
export async function usageReport(q: { couponId?: string; code?: string; customerId?: string; q?: string; from?: string; to?: string; channel?: string; status?: string; kind?: string; page: number; pageSize: number }, all = false) {
  const f: any = { ...rangeOf(q.from, q.to) };
  if (q.couponId) f.couponId = oid(q.couponId); if (q.code) f.code = q.code.trim().toUpperCase(); if (q.customerId) f.customerId = oid(q.customerId);
  if (q.channel) f.channel = q.channel; if (q.status) f.status = q.status; if (q.kind) f.kind = q.kind;
  if (q.q) { const r = new RegExp(escapeRegex(q.q), 'i'); f.$or = [{ code: r }, { customerName: r }, { customerMobile: r }, { invoiceNumber: r }, { orderNumber: r }]; }
  const cur = CouponUsage.find(f).sort({ createdAt: -1 });
  const [rows, total, sums]: any = await Promise.all([
    all ? cur.limit(20000).lean() : cur.skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(), CouponUsage.countDocuments(f),
    CouponUsage.aggregate([{ $match: { ...f, status: 'redeemed' } }, { $group: { _id: null, n: { $sum: 1 }, d: { $sum: '$discount' }, o: { $sum: '$orderAmount' } } }]),
  ]);
  const items = (rows as any[]).map(usageRow).map((r) => ({ ...r, channelLabel: r.channel === 'POS' ? 'Offline (POS)' : 'Online' }));
  return { items, total, nextPage: !all && q.page * q.pageSize < total ? q.page + 1 : null, totals: { redemptions: sums[0]?.n ?? 0, discount: sums[0]?.d ?? 0, orderAmount: sums[0]?.o ?? 0 } };
}
