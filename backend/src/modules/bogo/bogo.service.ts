import mongoose from 'mongoose';
import { BogoAuditLog, BogoCounter, BogoFreeMovement, BogoOffer, BogoUsage, Brand, Cart, Category, Item, StockBalance, Variant } from '../../models';
import { AppError, badRequest, businessRule, forbidden, notFound } from '../../lib/errors';
import { effectivePrice } from '../../lib/stockStatus';
import { escapeRegex, iso } from '../../lib/list';
import { scheduleState, validateOfferShape } from '../../lib/bogoRules';
import type { AuthUser } from '../../middleware/auth';
import type { AuditEntry } from '../../middleware/audit';
import { eligibleFor, liveOffers } from './bogo.apply';
import { availability, cartAdd } from '../store/store.service';

type Audit = (e: AuditEntry) => void;
export type Panel = 'main' | 'online';
const str = (v: any) => (v === null || v === undefined ? '' : String(v));
const oid = (v: string) => new mongoose.Types.ObjectId(v);
const TZ = 'Asia/Kolkata';

// ---------- time: the application's configured zone (India) is used everywhere ----------
/** "2026-12-25" + "18:30" in Indian time -> the exact instant. */
export const istInstant = (date?: string | null, time?: string | null): Date | null => (date ? new Date(`${date}T${time && /^\d{2}:\d{2}$/.test(time) ? time : '00:00'}:00+05:30`) : null);
const istParts = (d: Date | null | undefined) => {
  if (!d) return { date: '', time: '' };
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(d));
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
};

// ---------- product facts ----------
export async function describeVariants(ids: string[]) {
  const unique = [...new Set(ids.filter(Boolean))];
  const vs: any[] = unique.length ? await Variant.find({ _id: { $in: unique } }).lean() : [];
  const its: any[] = await Item.find({ _id: { $in: vs.map((v) => v.itemId) } }, { name: 1, images: 1, categoryId: 1, brandId: 1, slug: 1 }).lean(); const im = new Map(its.map((i) => [str(i._id), i]));
  const stock = unique.length ? await StockBalance.aggregate([{ $match: { variantId: { $in: unique.map(oid) } } }, { $group: { _id: '$variantId', q: { $sum: { $subtract: ['$onHand', '$reserved'] } } } }]) : [];
  const sm = new Map(stock.map((r: any) => [str(r._id), Math.max(0, r.q as number)]));
  return new Map(vs.map((v) => { const i = im.get(str(v.itemId)); return [str(v._id), { id: str(v._id), itemId: str(v.itemId), itemCode: v.itemCode, sku: v.sku, barcode: v.barcode, name: i?.name ?? v.itemCode, slug: i?.slug ?? null, size: v.size ?? null, color: v.color ?? null, image: i?.images?.[0] ?? null, price: effectivePrice(v), mrp: v.mrp ?? 0, cost: v.baseCost ?? 0, available: sm.get(str(v._id)) ?? 0, active: !!v.active, categoryId: i?.categoryId ? str(i.categoryId) : null, brandId: i?.brandId ? str(i.brandId) : null }]; }));
}

/** Product search for the offer builder: name, barcode, SKU/item code, category, brand. Shows image, price and stock. */
export async function searchProducts(q: { q?: string; categoryId?: string; brandId?: string; limit: number }) {
  const itemF: any = {}; if (q.categoryId) itemF.categoryId = q.categoryId; if (q.brandId) itemF.brandId = q.brandId;
  const f: any = { active: true };
  if (q.q) { const r = new RegExp(escapeRegex(q.q), 'i'); const byName: any[] = await Item.find({ ...itemF, name: r }, { _id: 1 }).limit(200).lean(); f.$or = [{ itemCode: r }, { sku: r }, { barcode: q.q }, { itemId: { $in: byName.map((i) => i._id) } }]; }
  else if (Object.keys(itemF).length) { const ids: any[] = await Item.find(itemF, { _id: 1 }).limit(500).lean(); f.itemId = { $in: ids.map((i) => i._id) }; }
  const vs: any[] = await Variant.find(f, { _id: 1 }).sort({ itemCode: 1 }).limit(q.limit).lean();
  const m = await describeVariants(vs.map((v) => str(v._id)));
  return { items: vs.map((v) => m.get(str(v._id))!).filter(Boolean) };
}
export async function lookups() {
  const [cats, brands]: any[] = await Promise.all([Category.find({ active: true }, { name: 1 }).sort({ name: 1 }).lean(), Brand.find({}, { name: 1 }).sort({ name: 1 }).lean()]);
  return { categories: cats.map((c: any) => ({ id: str(c._id), name: c.name })), brands: brands.map((b: any) => ({ id: str(b._id), name: b.name })) };
}

// ---------- DTO ----------
export function badgeOf(o: any) {
  const b = o.buy?.qty ?? 1; const f = o.free?.mode === 'same' ? (o.free?.qty ?? 1) : (o.free?.grant === 'all' ? 1 : (o.free?.items?.[0]?.qty ?? 1));
  return o.buy?.combo?.length ? `BUY ${o.buy.combo.reduce((a: number, c: any) => a + c.qty, 0)} GET ${f} FREE` : `BUY ${b} GET ${f} FREE`;
}
export async function offerDtos(rows: any[], full = true) {
  const ids = rows.flatMap((o) => [...(o.buy?.variantIds ?? []), ...(o.buy?.combo ?? []).map((c: any) => c.variantId), ...(o.free?.items ?? []).map((f: any) => f.variantId)].map(str));
  const m = await describeVariants(ids); const now = new Date();
  const catNames = new Map((await Category.find({ _id: { $in: rows.flatMap((o) => [...(o.buy?.categoryIds ?? []), o.categoryId].filter(Boolean)) } }, { name: 1 }).lean() as any[]).map((c) => [str(c._id), c.name]));
  const brandNames = new Map((await Brand.find({ _id: { $in: rows.flatMap((o) => o.buy?.brandIds ?? []) } }, { name: 1 }).lean() as any[]).map((c) => [str(c._id), c.name]));
  return rows.map((o) => {
    const s = istParts(o.startAt), e = istParts(o.endAt);
    return {
      id: str(o._id), offerId: o.offerId, name: o.name, title: o.title, description: o.description, bannerKey: o.bannerKey, thumbKey: o.thumbKey, offerType: o.offerType, badge: badgeOf(o),
      categoryId: o.categoryId ? str(o.categoryId) : null, categoryName: o.categoryId ? catNames.get(str(o.categoryId)) ?? null : null,
      buy: { scope: o.buy?.scope, qty: o.buy?.qty, variantIds: (o.buy?.variantIds ?? []).map(str), categoryIds: (o.buy?.categoryIds ?? []).map(str), brandIds: (o.buy?.brandIds ?? []).map(str), categoryNames: (o.buy?.categoryIds ?? []).map((c: any) => catNames.get(str(c)) ?? ''), brandNames: (o.buy?.brandIds ?? []).map((c: any) => brandNames.get(str(c)) ?? ''), combo: (o.buy?.combo ?? []).map((c: any) => ({ variantId: str(c.variantId), qty: c.qty })) },
      free: { mode: o.free?.mode, qty: o.free?.qty, grant: o.free?.grant, selection: o.free?.selection, items: (o.free?.items ?? []).map((f: any) => ({ variantId: str(f.variantId), qty: f.qty })) },
      buyProducts: full ? [...new Set([...(o.buy?.variantIds ?? []), ...(o.buy?.combo ?? []).map((c: any) => c.variantId)].map(str))].map((v) => m.get(v)).filter(Boolean) : undefined,
      freeProducts: full ? (o.free?.items ?? []).map((f: any) => m.get(str(f.variantId))).filter(Boolean) : undefined,
      minPurchaseAmount: o.minPurchaseAmount ?? 0, maxSetsPerOrder: o.maxSetsPerOrder ?? 0, maxUsage: o.maxUsage ?? 0, maxUsagePerCustomer: o.maxUsagePerCustomer ?? 0, totalOfferStock: o.totalOfferStock ?? 0, usedCount: o.usedCount ?? 0, freeIssued: o.freeIssued ?? 0,
      allowCoupon: o.allowCoupon !== false, allowLoyalty: o.allowLoyalty !== false, stackWithDiscounts: !!o.stackWithDiscounts, priority: o.priority ?? 0,
      channels: o.channels ?? [], panel: o.panel, customerTarget: o.customerTarget, customerIds: (o.customerIds ?? []).map(str), customerGroups: o.customerGroups ?? [],
      status: o.status, state: scheduleState(o, now), startAt: iso(o.startAt), endAt: iso(o.endAt), startDate: s.date, startTime: s.time, endDate: e.date, endTime: e.time, timezone: TZ,
      createdAt: iso(o.createdAt), updatedAt: iso(o.updatedAt), version: o.version ?? 0,
    };
  });
}

// ---------- audit ----------
async function logAudit(user: AuthUser, panel: Panel, offer: any, action: string, before: unknown, after: unknown, note = '') {
  await BogoAuditLog.create({ offerId: offer?._id, offerCode: offer?.offerId, action, userId: user.id, userName: user.name, panel, before: before ?? null, after: after ?? null, note });
}
const snap = (o: any) => o && ({ name: o.name, offerType: o.offerType, status: o.status, channels: o.channels, startAt: o.startAt, endAt: o.endAt, buy: o.buy, free: o.free, maxUsage: o.maxUsage, totalOfferStock: o.totalOfferStock });

// ---------- validation and input ----------
async function nextOfferId() { const c: any = await BogoCounter.findOneAndUpdate({ key: 'offer' }, { $inc: { seq: 1 } }, { upsert: true, new: true }).lean(); return `BOGO-${String(c.seq).padStart(6, '0')}`; }

async function buildFields(input: any, panel: Panel): Promise<Record<string, any>> {
  const channels: string[] = panel === 'online' ? ['ONLINE'] : [...new Set<string>(input.channels)];
  const startAt = istInstant(input.startDate, input.startTime), endAt = istInstant(input.endDate, input.endTime);
  if (startAt && endAt && endAt <= startAt) throw badRequest('The end must be after the start', [{ path: 'endDate', message: 'End date and time must be after the start' }]);
  if (input.status === 'active' && endAt && endAt <= new Date()) throw badRequest('This offer would already be expired', [{ path: 'endDate', message: 'End date and time are in the past' }]);
  const buy = { scope: input.buy.scope, variantIds: input.buy.variantIds, categoryIds: input.buy.categoryIds, brandIds: input.buy.brandIds, qty: input.buy.qty, combo: input.buy.combo };
  const free = { mode: input.free.mode, items: input.free.items, qty: input.free.qty, grant: input.free.grant, selection: input.free.selection };
  const errs = validateOfferShape({ offerType: input.offerType, buy: { ...buy, combo: buy.combo.map((c: any) => ({ variantId: str(c.variantId), qty: c.qty })), variantIds: buy.variantIds.map(str), categoryIds: buy.categoryIds.map(str), brandIds: buy.brandIds.map(str) }, free: { ...free, items: free.items.map((f: any) => ({ variantId: str(f.variantId), qty: f.qty })) } });
  if (errs.length) throw badRequest(errs[0]!, errs.map((m) => ({ path: 'offerType', message: m })));
  const refs = [...buy.variantIds, ...buy.combo.map((c: any) => c.variantId), ...free.items.map((f: any) => f.variantId)];
  const found = await Variant.countDocuments({ _id: { $in: [...new Set(refs)] }, active: true });
  if (found !== new Set(refs).size) throw badRequest('One of the chosen products is missing or inactive', [{ path: 'buy', message: 'Choose active products' }]);
  if (input.customerTarget === 'selected' && !input.customerIds.length) throw badRequest('Choose at least one customer', [{ path: 'customerIds', message: 'Required' }]);
  if (input.customerTarget === 'group' && !input.customerGroups.length) throw badRequest('Choose at least one customer group', [{ path: 'customerGroups', message: 'Required' }]);
  return {
    name: input.name, title: input.title, description: input.description, bannerKey: input.bannerKey, thumbKey: input.thumbKey, offerType: input.offerType, categoryId: input.categoryId || undefined,
    buy, free, minPurchaseAmount: input.minPurchaseAmount, maxSetsPerOrder: input.maxSetsPerOrder, maxUsage: input.maxUsage, maxUsagePerCustomer: input.maxUsagePerCustomer, totalOfferStock: input.totalOfferStock,
    allowCoupon: input.allowCoupon, allowLoyalty: input.allowLoyalty, stackWithDiscounts: input.stackWithDiscounts, priority: input.priority,
    channels, customerTarget: input.customerTarget, customerIds: input.customerIds, customerGroups: input.customerGroups, startAt, endAt, status: input.status,
  };
}

/** The online panel manages online-only offers. Combined and POS offers can be seen there but only changed from the main panel. */
function assertPanelCanEdit(panel: Panel, o: any) {
  if (panel === 'online' && !((o.channels ?? []).length === 1 && o.channels[0] === 'ONLINE')) throw forbidden('This offer also runs at the counter. Change it from the main admin.');
}

export async function createOffer(user: AuthUser, panel: Panel, input: any, audit: Audit) {
  const fields = await buildFields(input, panel);
  const doc: any = await BogoOffer.create({ ...fields, offerId: await nextOfferId(), panel, createdBy: user.id, updatedBy: user.id });
  await logAudit(user, panel, doc, 'create', null, snap(doc));
  audit({ entity: 'bogo_offer', entityId: str(doc._id), action: 'create', after: snap(doc) });
  return (await offerDtos([doc.toObject()]))[0]!;
}
export async function updateOffer(user: AuthUser, panel: Panel, id: string, input: any, audit: Audit) {
  const cur: any = await BogoOffer.findOne({ _id: id, deletedAt: null }).lean(); if (!cur) throw notFound('Offer');
  assertPanelCanEdit(panel, cur);
  if (input.version !== undefined && input.version !== cur.version) throw new AppError(409, 'STALE_EDIT', 'This offer was changed by someone else. Reload it and try again.');
  const fields = await buildFields(input, panel === 'online' ? 'online' : 'main');
  if (panel === 'main') fields.panel = cur.panel;
  const doc: any = await BogoOffer.findOneAndUpdate({ _id: id, version: cur.version }, { $set: { ...fields, updatedBy: user.id }, $inc: { version: 1 } }, { new: true }).lean();
  if (!doc) throw new AppError(409, 'STALE_EDIT', 'This offer was changed by someone else. Reload it and try again.');
  await logAudit(user, panel, doc, 'update', snap(cur), snap(doc));
  audit({ entity: 'bogo_offer', entityId: id, action: 'update', before: snap(cur), after: snap(doc) });
  return (await offerDtos([doc]))[0]!;
}
export async function setStatus(user: AuthUser, panel: Panel, id: string, action: 'activate' | 'deactivate' | 'pause' | 'resume', audit: Audit) {
  const cur: any = await BogoOffer.findOne({ _id: id, deletedAt: null }).lean(); if (!cur) throw notFound('Offer');
  assertPanelCanEdit(panel, cur);
  const to = { activate: 'active', resume: 'active', pause: 'paused', deactivate: 'inactive' }[action];
  if (action === 'pause' && cur.status !== 'active') throw businessRule('Only an active offer can be paused', 'BAD_STATUS');
  if (action === 'resume' && cur.status !== 'paused') throw businessRule('Only a paused offer can be resumed', 'BAD_STATUS');
  if (to === 'active') {
    if (cur.endAt && new Date(cur.endAt) <= new Date()) throw businessRule('This offer has already ended. Change its end date first.', 'OFFER_EXPIRED');
    const errs = validateOfferShape({ offerType: cur.offerType, buy: { ...cur.buy, variantIds: (cur.buy.variantIds ?? []).map(str), categoryIds: (cur.buy.categoryIds ?? []).map(str), brandIds: (cur.buy.brandIds ?? []).map(str), combo: (cur.buy.combo ?? []).map((c: any) => ({ variantId: str(c.variantId), qty: c.qty })) }, free: { ...cur.free, items: (cur.free.items ?? []).map((f: any) => ({ variantId: str(f.variantId), qty: f.qty })) } });
    if (errs.length) throw badRequest(errs[0]!);
  }
  const doc: any = await BogoOffer.findOneAndUpdate({ _id: id }, { $set: { status: to, updatedBy: user.id }, $inc: { version: 1 } }, { new: true }).lean();
  await logAudit(user, panel, doc, action, { status: cur.status }, { status: to });
  audit({ entity: 'bogo_offer', entityId: id, action, before: { status: cur.status }, after: { status: to } });
  return (await offerDtos([doc]))[0]!;
}
export async function duplicateOffer(user: AuthUser, panel: Panel, id: string, audit: Audit) {
  const cur: any = await BogoOffer.findOne({ _id: id, deletedAt: null }).lean(); if (!cur) throw notFound('Offer');
  const { _id, offerId, createdAt, updatedAt, version, usedCount, freeIssued, ...rest } = cur; void _id; void offerId; void createdAt; void updatedAt; void version; void usedCount; void freeIssued;
  const doc: any = await BogoOffer.create({ ...rest, name: `${cur.name} (copy)`, offerId: await nextOfferId(), status: 'draft', usedCount: 0, freeIssued: 0, panel, ...(panel === 'online' ? { channels: ['ONLINE'] } : {}), createdBy: user.id, updatedBy: user.id });
  await logAudit(user, panel, doc, 'duplicate', { from: cur.offerId }, snap(doc));
  audit({ entity: 'bogo_offer', entityId: str(doc._id), action: 'duplicate', before: { from: cur.offerId }, after: snap(doc) });
  return (await offerDtos([doc.toObject()]))[0]!;
}
/** Soft delete: the offer disappears from every list and stops applying, but its history and reports stay intact. */
export async function deleteOffer(user: AuthUser, panel: Panel, id: string, audit: Audit) {
  const cur: any = await BogoOffer.findOne({ _id: id, deletedAt: null }).lean(); if (!cur) throw notFound('Offer');
  assertPanelCanEdit(panel, cur);
  await BogoOffer.updateOne({ _id: id }, { $set: { deletedAt: new Date(), status: 'inactive', updatedBy: user.id }, $inc: { version: 1 } });
  await logAudit(user, panel, cur, 'delete', snap(cur), null);
  audit({ entity: 'bogo_offer', entityId: id, action: 'delete', before: snap(cur) });
  return { ok: true as const };
}

// ---------- reads ----------
const panelFilter = (panel: Panel) => (panel === 'online' ? { channels: 'ONLINE' } : {});
function stateFilter(state: string | undefined, now: Date): Record<string, any> {
  switch (state) {
    case 'draft': case 'paused': case 'inactive': return { status: state };
    case 'scheduled': return { status: 'active', startAt: { $gt: now } };
    case 'expired': return { status: 'active', endAt: { $lt: now } };
    case 'active': return { status: 'active', $and: [{ $or: [{ startAt: null }, { startAt: { $lte: now } }] }, { $or: [{ endAt: null }, { endAt: { $gte: now } }] }] };
    default: return {};
  }
}
export async function listOffers(panel: Panel, q: { q?: string; state?: string; channel?: string; page: number; pageSize: number }) {
  const f: any = { deletedAt: null, ...panelFilter(panel), ...stateFilter(q.state, new Date()) };
  if (q.channel) f.channels = q.channel;
  if (q.q) { const r = new RegExp(escapeRegex(q.q), 'i'); f.$or = [{ name: r }, { title: r }, { offerId: r }]; }
  const [rows, total] = await Promise.all([BogoOffer.find(f).sort({ createdAt: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(), BogoOffer.countDocuments(f)]);
  return { items: await offerDtos(rows as any[], false), total, nextPage: q.page * q.pageSize < total ? q.page + 1 : null };
}
export async function getOffer(panel: Panel, id: string) {
  const o: any = await BogoOffer.findOne({ _id: id, deletedAt: null, ...panelFilter(panel) }).lean(); if (!o) throw notFound('Offer');
  return (await offerDtos([o]))[0]!;
}
export async function offerHistory(panel: Panel, id: string) {
  await getOffer(panel, id);
  const [logs, usage, moves]: any[] = await Promise.all([BogoAuditLog.find({ offerId: id }).sort({ createdAt: -1 }).limit(100).lean(), BogoUsage.find({ offerId: id }).sort({ createdAt: -1 }).limit(100).lean(), BogoFreeMovement.find({ offerId: id }).sort({ createdAt: -1 }).limit(100).lean()]);
  return {
    audit: logs.map((l: any) => ({ id: str(l._id), action: l.action, by: l.userName, panel: l.panel, at: iso(l.createdAt), before: l.before, after: l.after, note: l.note })),
    usage: usage.map((u: any) => ({ id: str(u._id), at: iso(u.createdAt), channel: u.channel, source: u.source, invoiceNumber: u.invoiceNumber ?? null, orderNumber: u.orderNumber ?? null, sets: u.sets, freeQty: u.freeQty, freeValue: u.freeValue, status: u.status, customerId: u.customerId ? str(u.customerId) : null })),
    movements: moves.map((m: any) => ({ id: str(m._id), at: iso(m.createdAt), variantId: str(m.variantId), qty: m.qty, kind: m.kind, docType: m.docType, docNumber: m.docNumber })),
  };
}

// ---------- dashboard and analytics ----------
const ymd = (s?: string) => (s ? istInstant(s, '00:00') : null);
const rangeMatch = (from?: string, to?: string) => { const a = ymd(from), b = to ? new Date(ymd(to)!.getTime() + 86400000 - 1) : null; return a || b ? { createdAt: { ...(a ? { $gte: a } : {}), ...(b ? { $lte: b } : {}) } } : {}; };
async function usageMatch(panel: Panel, from?: string, to?: string) {
  const m: any = { status: 'applied', ...rangeMatch(from, to) };
  if (panel === 'online') { const ids = await BogoOffer.find({ channels: 'ONLINE' }, { _id: 1 }).lean(); m.offerId = { $in: ids.map((i: any) => i._id) }; m.channel = 'ONLINE'; }
  return m;
}
export async function dashboard(panel: Panel, q: { from?: string; to?: string }) {
  const now = new Date(); const base = { deletedAt: null, ...panelFilter(panel) };
  const count = (st: string) => BogoOffer.countDocuments({ ...base, ...stateFilter(st, now) });
  const [total, active, scheduled, expired, paused, draft, inactive] = await Promise.all([BogoOffer.countDocuments(base), count('active'), count('scheduled'), count('expired'), count('paused'), count('draft'), count('inactive')]);
  const match = await usageMatch(panel, q.from, q.to);
  const [tot]: any[] = await BogoUsage.aggregate([{ $match: match }, { $group: { _id: null, apps: { $sum: '$sets' }, free: { $sum: '$freeQty' }, savings: { $sum: '$freeValue' }, paid: { $sum: '$paidValue' }, cost: { $sum: '$freeCost' }, bills: { $sum: 1 } } }]);
  const byOffer: any[] = await BogoUsage.aggregate([{ $match: match }, { $group: { _id: '$offerId', name: { $first: '$offerName' }, code: { $first: '$offerCode' }, applications: { $sum: '$sets' }, freeQty: { $sum: '$freeQty' }, sales: { $sum: '$paidValue' }, savings: { $sum: '$freeValue' } } }, { $sort: { sales: -1 } }, { $limit: 20 }]);
  const monthly: any[] = await BogoUsage.aggregate([{ $match: match }, { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: TZ } }, applications: { $sum: '$sets' }, freeQty: { $sum: '$freeQty' }, sales: { $sum: '$paidValue' }, savings: { $sum: '$freeValue' } } }, { $sort: { _id: 1 } }]);
  const daily: any[] = await BogoUsage.aggregate([{ $match: match }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: TZ } }, applications: { $sum: '$sets' }, savings: { $sum: '$freeValue' } } }, { $sort: { _id: 1 } }, { $limit: 366 }]);
  return {
    counts: { total, active, scheduled, expired, paused, draft, inactive },
    totals: { applications: tot?.apps ?? 0, freeProducts: tot?.free ?? 0, savings: tot?.savings ?? 0, sales: tot?.paid ?? 0, promoCost: tot?.cost ?? 0 },
    offerWise: byOffer.map((r) => ({ offerId: str(r._id), code: r.code, name: r.name, applications: r.applications, freeQty: r.freeQty, sales: r.sales, savings: r.savings })),
    monthly: monthly.map((r) => ({ month: r._id, applications: r.applications, freeQty: r.freeQty, sales: r.sales, savings: r.savings })),
    daily: daily.map((r) => ({ date: r._id, applications: r.applications, savings: r.savings })),
  };
}
export async function offerAnalytics(panel: Panel, id: string) {
  const offer = await getOffer(panel, id);
  const m = { offerId: oid(id), status: 'applied' };
  const [t]: any[] = await BogoUsage.aggregate([{ $match: m }, { $group: { _id: null, apps: { $sum: '$sets' }, free: { $sum: '$freeQty' }, savings: { $sum: '$freeValue' }, sales: { $sum: '$paidValue' }, cost: { $sum: '$freeCost' }, customers: { $addToSet: '$customerId' } } }]);
  const byChannel: any[] = await BogoUsage.aggregate([{ $match: m }, { $group: { _id: '$channel', apps: { $sum: '$sets' }, sales: { $sum: '$paidValue' }, savings: { $sum: '$freeValue' } } }]);
  const daily: any[] = await BogoUsage.aggregate([{ $match: m }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: TZ } }, apps: { $sum: '$sets' }, savings: { $sum: '$freeValue' } } }, { $sort: { _id: 1 } }, { $limit: 366 }]);
  return { offer, totals: { applications: t?.apps ?? 0, freeQty: t?.free ?? 0, savings: t?.savings ?? 0, sales: t?.sales ?? 0, promoCost: t?.cost ?? 0, customers: (t?.customers ?? []).filter(Boolean).length, remainingUsage: offer.maxUsage ? Math.max(0, offer.maxUsage - offer.usedCount) : null, remainingStock: offer.totalOfferStock ? Math.max(0, offer.totalOfferStock - offer.freeIssued) : null }, byChannel: byChannel.map((r) => ({ channel: r._id, applications: r.apps, sales: r.sales, savings: r.savings })), daily: daily.map((r) => ({ date: r._id, applications: r.apps, savings: r.savings })) };
}

// ---------- storefront ----------
const slotOf = (v: any, qty: number) => v && ({ variantId: v.id, itemId: v.itemId, slug: v.slug, name: v.name, size: v.size, color: v.color, image: v.image, price: v.price, mrp: v.mrp, qty, inStock: v.available >= qty });

async function cardOf(o: any, m: Map<string, any>) {
  const buyIds: { id: string; qty: number }[] = o.buy.combo?.length ? o.buy.combo.map((c: any) => ({ id: str(c.variantId), qty: c.qty })) : (o.buy.variantIds ?? []).map((v: any) => ({ id: str(v), qty: o.buy.qty }));
  const buy = buyIds.map((b) => slotOf(m.get(b.id), b.qty)).filter(Boolean);
  const freeIds: { id: string; qty: number }[] = o.free.mode === 'same' ? buyIds.slice(0, 1).map((b) => ({ id: b.id, qty: o.free.qty })) : (o.free.items ?? []).map((f: any) => ({ id: str(f.variantId), qty: f.qty }));
  const free = freeIds.map((f) => { const s = slotOf(m.get(f.id), f.qty); return s && { ...s, originalPrice: s.price, price: 0 }; }).filter(Boolean);
  const savings = free.slice(0, o.free.grant === 'all' || o.free.mode === 'same' ? 99 : 1).reduce((a: number, f: any) => a + f.originalPrice * f.qty, 0);
  const remainingUses = o.maxUsage ? Math.max(0, o.maxUsage - o.usedCount) : null; const remainingStock = o.totalOfferStock ? Math.max(0, o.totalOfferStock - o.freeIssued) : null;
  const remaining = [remainingUses, remainingStock].filter((x) => x !== null) as number[];
  return {
    id: str(o._id), code: o.offerId, name: o.name, title: o.title || o.name, description: o.description, badge: badgeOf(o), offerType: o.offerType, bannerKey: o.bannerKey, thumbKey: o.thumbKey,
    scope: o.buy.combo?.length ? 'combo' : o.buy.scope, buyQty: o.buy.qty, buy, free, freeSelection: o.free.selection === 'customer' && o.free.grant === 'one_of' && free.length > 1 ? 'customer' : 'auto', savings,
    minPurchaseAmount: o.minPurchaseAmount ?? 0, validFrom: iso(o.startAt), validTo: iso(o.endAt), remaining: remaining.length ? Math.min(...remaining) : null, available: buy.length > 0 && buy.every((b: any) => b.inStock) && free.some((f: any) => f.inStock),
    categoryIds: (o.buy.categoryIds ?? []).map(str), brandIds: (o.buy.brandIds ?? []).map(str),
  };
}
export async function storeOffers(customerId: string | undefined, limit = 24) {
  const rows = (await eligibleFor(await liveOffers('ONLINE', new Date()), customerId)).slice(0, limit);
  const m = await describeVariants(rows.flatMap((o) => [...(o.buy.variantIds ?? []), ...(o.buy.combo ?? []).map((c: any) => c.variantId), ...(o.free.items ?? []).map((f: any) => f.variantId)].map(str)));
  const items = []; for (const o of rows) items.push(await cardOf(o, m));
  return { items };
}
export async function storeOffer(customerId: string | undefined, idOrCode: string) {
  const live = await eligibleFor(await liveOffers('ONLINE', new Date()), customerId);
  const o = live.find((x) => str(x._id) === idOrCode || x.offerId === idOrCode); if (!o) throw notFound('Offer');
  const m = await describeVariants([...(o.buy.variantIds ?? []), ...(o.buy.combo ?? []).map((c: any) => c.variantId), ...(o.free.items ?? []).map((f: any) => f.variantId)].map(str));
  return cardOf(o, m);
}
/** "Add offer to cart": puts the qualifying purchase in the cart. The free goods are never added here; the cart engine adds them. */
export async function addOfferToCart(customerId: string | undefined, cookieId: string | undefined, idOrCode: string, variantId?: string) {
  const card = await storeOffer(customerId, idOrCode);
  const o: any = await BogoOffer.findById(card.id).lean();
  let adds: { variantId: string; qty: number }[];
  if (o.buy.combo?.length) adds = o.buy.combo.map((c: any) => ({ variantId: str(c.variantId), qty: c.qty }));
  else if (o.buy.scope === 'variants') {
    const ids = (o.buy.variantIds ?? []).map(str); const pick = variantId ? ids.find((i: string) => i === variantId) : card.buy.find((b: any) => b.inStock)?.variantId;
    if (!pick) throw badRequest('Choose one of the offer products', [{ path: 'variantId', message: 'Not part of this offer' }]);
    adds = [{ variantId: pick, qty: o.buy.qty }];
  } else {
    if (!variantId) throw businessRule('Choose a product from the offer category first', 'CHOOSE_PRODUCT', [{ path: 'variantId', message: 'Choose a product' }]);
    const m = await describeVariants([variantId]); const v = m.get(variantId); if (!v) throw notFound('Item');
    const okScope = o.buy.scope === 'category' ? (o.buy.categoryIds ?? []).map(str).includes(v.categoryId) : (o.buy.brandIds ?? []).map(str).includes(v.brandId);
    if (!okScope) throw badRequest('That product is not part of this offer', [{ path: 'variantId', message: 'Not eligible' }]);
    adds = [{ variantId, qty: o.buy.qty }];
  }
  let out: any; let cookie: string | undefined = cookieId;
  for (const a of adds) { out = await cartAdd(customerId, cookie, a.variantId, a.qty); cookie = out.cookie ?? cookie; }
  return out as { cookie?: string; cart: any };
}
export async function setCartChoice(customerId: string | undefined, cookieId: string | undefined, offerId: string, variantId: string) {
  const o: any = (await liveOffers('ONLINE', new Date())).find((x) => str(x._id) === offerId); if (!o) throw notFound('Offer');
  if (!(o.free.items ?? []).some((f: any) => str(f.variantId) === variantId)) throw badRequest('That is not one of the free products of this offer', [{ path: 'variantId', message: 'Not allowed' }]);
  const cart: any = customerId ? await Cart.findOne({ customerId }) : cookieId ? await Cart.findOne({ cookieId }) : null; if (!cart) throw notFound('Cart');
  cart.bogoChoices = { ...(cart.bogoChoices ?? {}), [offerId]: variantId }; cart.markModified('bogoChoices'); await cart.save();
  const { getCart } = await import('../store/store.service');
  return getCart(customerId, cart.cookieId ?? undefined);
}
void availability;
