import mongoose, { type ClientSession } from 'mongoose';
import { AppSettings, Item, PriceCounter, PriceHistory, PriceSchedule, Variant } from '../../models';
import { badRequest, businessRule, conflict, notFound } from '../../lib/errors';
import { withTransaction } from '../../lib/transaction';
import { escapeRegex } from '../../lib/list';
import { effectivePrice, priceBreakdown, regularPrice } from '../../lib/stockStatus';
import { DEFAULT_TZ, isValidTimeZone, localParts, nextDailyAt, zonedToUtc } from '../../lib/zonedTime';
import type { AuditEntry } from '../../middleware/audit';

type Audit = (e: AuditEntry) => void;
type Actor = { id: string; name: string } | null;
type Session = ClientSession | undefined;
const str = (x: unknown) => String(x);
const oid = (id: string) => new mongoose.Types.ObjectId(id);

/** Minutes for each fixed duration. 'custom' takes an end date and time; 'daily' ends at the daily reset time. */
export const DURATION_MINUTES: Record<string, number> = { '30m': 30, '1h': 60, '2h': 120, '6h': 360, '12h': 720, '24h': 1440 };
/** A start a few seconds in the past (clock skew, slow form) is taken as "now". */
const START_GRACE_MS = 2 * 60_000;
const MAX_WINDOW_MS = 400 * 86_400_000;
const LIVE = ['scheduled', 'active'] as const;

// ---------------- settings ----------------
export interface PricingSettings { dailyResetTime: string; timezone: string; allowOverlapByPriority: boolean }
export async function getSettings(session?: Session): Promise<PricingSettings> {
  const s: any = await AppSettings.findOne({ singleKey: 'main' }, { pricing: 1 }).session(session ?? null).lean();
  const p = s?.pricing ?? {};
  return { dailyResetTime: /^\d{2}:\d{2}$/.test(p.dailyResetTime ?? '') ? p.dailyResetTime : '23:59', timezone: p.timezone && isValidTimeZone(p.timezone) ? p.timezone : DEFAULT_TZ, allowOverlapByPriority: !!p.allowOverlapByPriority };
}
export async function updateSettings(input: PricingSettings, audit: Audit) {
  if (!isValidTimeZone(input.timezone)) throw badRequest('Unknown time zone', [{ path: 'timezone', message: 'Use a time zone such as Asia/Kolkata' }]);
  const [h, m] = input.dailyResetTime.split(':').map(Number);
  if (!(h! >= 0 && h! <= 23 && m! >= 0 && m! <= 59)) throw badRequest('Reset time is not valid', [{ path: 'dailyResetTime', message: 'Use HH:mm, 00:00 to 23:59' }]);
  const before = await getSettings();
  await AppSettings.updateOne({ singleKey: 'main' }, { $set: { pricing: input } }, { upsert: true });
  audit({ entity: 'app_settings', entityId: 'pricing', action: 'update', before, after: input });
  return getSettings();
}

// ---------------- status, as seen at a moment ----------------
export type LiveStatus = 'scheduled' | 'active' | 'expired' | 'reset' | 'cancelled';
/** Stored status corrected by the clock: a window that has passed is expired even before the scheduler records it. */
export function liveStatus(s: { status: string; startAt: Date | string; endAt: Date | string }, now: number = Date.now()): LiveStatus {
  if (s.status !== 'scheduled' && s.status !== 'active') return s.status as LiveStatus;
  if (new Date(s.endAt).getTime() <= now) return 'expired';
  return new Date(s.startAt).getTime() <= now ? 'active' : 'scheduled';
}
function liveFilter(status: string | undefined, now: Date): any {
  switch (status) {
    case 'active': return { status: { $in: LIVE }, startAt: { $lte: now }, endAt: { $gt: now } };
    case 'scheduled': return { status: { $in: LIVE }, startAt: { $gt: now } };
    case 'expired': return { $or: [{ status: 'expired' }, { status: { $in: LIVE }, endAt: { $lte: now } }] };
    case 'reset': case 'cancelled': return { status };
    case 'all': return {};
    default: return { status: { $in: LIVE }, endAt: { $gt: now } }; // open: running or waiting
  }
}

// ---------------- history ----------------
interface HistoryInput {
  variant: any; action: string; source: 'user' | 'scheduler' | 'catchup' | 'item_form'; actor?: Actor; schedule?: any;
  permanentBefore?: number | null; permanentAfter?: number | null; effectiveBefore?: number | null; effectiveAfter?: number | null; detail?: unknown; at?: Date;
}
export async function recordHistory(h: HistoryInput, session?: Session) {
  await PriceHistory.create([{
    variantId: h.variant._id, scheduleId: h.schedule?._id ?? null, scheduleNo: h.schedule?.scheduleNo ?? null, action: h.action, source: h.source,
    mrp: h.variant.mrp ?? null, permanentBefore: h.permanentBefore ?? null, permanentAfter: h.permanentAfter ?? null, tempPrice: h.schedule?.price ?? null,
    effectiveBefore: h.effectiveBefore ?? null, effectiveAfter: h.effectiveAfter ?? null, startAt: h.schedule?.startAt ?? null, endAt: h.schedule?.endAt ?? null,
    detail: h.detail ?? null, userId: h.actor?.id ?? null, userName: h.actor?.name ?? null, at: h.at ?? new Date(),
  }], { session });
}

// ---------------- validation ----------------
function assertTempPrice(v: any, price: number, path = 'price') {
  if (!Number.isSafeInteger(price) || price <= 0) throw badRequest('Enter a price above zero', [{ path, message: 'Enter a price above zero' }]);
  if ((v.mrp ?? 0) > 0 && price > v.mrp) throw badRequest(`${v.itemCode}: the price cannot be above the MRP`, [{ path, message: `MRP is ₹${(v.mrp / 100).toFixed(2)}` }]);
}

export interface WindowInput { mode: 'temporary' | 'daily_reset'; duration: string; startDate?: string | null; startTime?: string | null; endDate?: string | null; endTime?: string | null }
/** Works out start and end from the form, in the business time zone. */
export function resolveWindow(inp: WindowInput, settings: PricingSettings, now: Date = new Date()) {
  const tz = settings.timezone;
  let start = now;
  if (inp.startDate) {
    start = zonedToUtc(inp.startDate, inp.startTime || '00:00', tz);
    if (start.getTime() < now.getTime() - START_GRACE_MS) throw badRequest('The start is in the past', [{ path: 'startDate', message: 'Choose a start from now on, or leave it empty to start now' }]);
    if (start.getTime() < now.getTime()) start = now;
  }
  let end: Date; let duration = inp.duration;
  if (inp.mode === 'daily_reset') { end = nextDailyAt(settings.dailyResetTime, tz, start); duration = 'daily'; }
  else if (duration === 'custom') {
    if (!inp.endDate) throw badRequest('Choose when the price ends', [{ path: 'endDate', message: 'Enter an end date and time' }]);
    end = zonedToUtc(inp.endDate, inp.endTime || '23:59', tz);
  } else {
    const mins = DURATION_MINUTES[duration]; if (!mins) throw badRequest('Choose a duration', [{ path: 'duration', message: 'Choose a duration' }]);
    end = new Date(start.getTime() + mins * 60_000);
  }
  if (end.getTime() <= start.getTime()) throw badRequest('The end must be after the start', [{ path: 'endDate', message: 'The end must be after the start' }]);
  if (end.getTime() <= now.getTime()) throw badRequest('The end is in the past', [{ path: 'endDate', message: 'The end must be in the future' }]);
  if (end.getTime() - start.getTime() > MAX_WINDOW_MS) throw badRequest('A temporary price can run for at most 400 days. Use a permanent price instead.', [{ path: 'endDate', message: 'At most 400 days' }]);
  return { start, end, duration };
}

/** Other scheduled or running temporary prices of the variant that share any moment with [start, end). */
async function overlapping(variantId: unknown, start: Date, end: Date, excludeId: unknown, session: Session) {
  const now = new Date();
  return (await PriceSchedule.find({ variantId, status: { $in: LIVE }, startAt: { $lt: end }, endAt: { $gt: start < now ? now : start }, ...(excludeId ? { _id: { $ne: excludeId } } : {}) }).session(session ?? null).lean()) as any[];
}
async function assertNoOverlap(v: any, start: Date, end: Date, excludeId: unknown, settings: PricingSettings, session: Session) {
  const clash = await overlapping(v._id, start, end, excludeId, session);
  if (!clash.length || settings.allowOverlapByPriority) return;
  const c = clash[0];
  throw conflict(`${v.itemCode} already has a temporary price (${c.scheduleNo}) from ${fmt(c.startAt, settings.timezone)} to ${fmt(c.endAt, settings.timezone)}. Change or cancel it first, or turn on "overlap by priority" in the price settings.`, 'PRICE_OVERLAP');
}
const fmt = (d: Date | string, tz: string) => { const p = localParts(d, tz); return `${p.date} ${p.time}`; };

async function nextSeqs(n: number, session: Session) {
  const c: any = await PriceCounter.findOneAndUpdate({ key: 'schedule' }, { $inc: { seq: n } }, { upsert: true, new: true, session });
  return Array.from({ length: n }, (_, i) => c.seq - n + 1 + i);
}
const windowOf = (s: any) => ({ scheduleId: s._id, price: s.price, startAt: s.startAt, endAt: s.endAt, priority: s.priority ?? 0, seq: s.seq });

// ---------------- create temporary / daily reset / scheduled prices ----------------
export interface CreateInput extends WindowInput { variantIds: string[]; price: number; priority?: number; note?: string }
export async function createSchedules(actor: Actor, inp: CreateInput, audit: Audit) {
  const ids = [...new Set(inp.variantIds)];
  const created = await withTransaction(async (session) => {
    const settings = await getSettings(session); const now = new Date();
    const { start, end, duration } = resolveWindow(inp, settings, now);
    const vs: any[] = await Variant.find({ _id: { $in: ids } }).session(session).lean();
    if (vs.length !== ids.length) throw badRequest('Some products were not found', [{ path: 'variantIds', message: 'Choose existing products' }]);
    for (const v of vs) { if (!v.active) throw businessRule(`${v.itemCode} is inactive`, 'VARIANT_INACTIVE'); assertTempPrice(v, inp.price); await assertNoOverlap(v, start, end, null, settings, session); }
    const seqs = await nextSeqs(vs.length, session);
    const out: any[] = [];
    for (const [i, v] of vs.entries()) {
      const running = start.getTime() <= now.getTime();
      const [s0] = await PriceSchedule.create([{
        scheduleNo: `PS-${String(seqs[i]).padStart(6, '0')}`, seq: seqs[i], variantId: v._id, itemId: v.itemId, mode: inp.mode, duration, price: inp.price, startAt: start, endAt: end,
        priority: inp.priority ?? 0, status: running ? 'active' : 'scheduled', activatedAt: running ? now : null, timezone: settings.timezone, note: inp.note ?? '',
        createdBy: actor?.id ?? null, createdByName: actor?.name ?? '', updatedBy: actor?.id ?? null, updatedByName: actor?.name ?? '',
      }], { session });
      const s = s0!;
      const before = effectivePrice(v, now.getTime());
      const after: any = await Variant.findOneAndUpdate({ _id: v._id }, { $push: { priceWindows: windowOf(s) } }, { new: true, session }).lean();
      const base = { variant: v, source: 'user' as const, actor, schedule: s, permanentBefore: regularPrice(v), permanentAfter: regularPrice(v) };
      await recordHistory({ ...base, action: 'temp_created', effectiveBefore: before, effectiveAfter: effectivePrice(after, now.getTime()), detail: { mode: inp.mode, duration, note: inp.note ?? '' } }, session);
      if (running) await recordHistory({ ...base, action: 'activated', effectiveBefore: before, effectiveAfter: effectivePrice(after, now.getTime()) }, session);
      out.push(s.toObject());
    }
    return out;
  });
  for (const s of created) audit({ entity: 'price_schedule', entityId: str(s._id), action: 'create', after: { scheduleNo: s.scheduleNo, variantId: str(s.variantId), mode: s.mode, price: s.price, startAt: s.startAt, endAt: s.endAt } });
  const rows = await describe(created);
  return { items: rows };
}

// ---------------- changes to one schedule ----------------
async function loadLive(id: string, session: ClientSession, allowed: LiveStatus[]) {
  const s: any = await PriceSchedule.findById(id).session(session).lean(); if (!s) throw notFound('Price schedule');
  const st = liveStatus(s);
  if (!allowed.includes(st)) throw businessRule(`This price is ${st}. Only ${allowed.join(' or ')} prices can be changed this way.`, 'PRICE_SCHEDULE_STATE');
  const v: any = await Variant.findById(s.variantId).session(session).lean(); if (!v) throw notFound('Product');
  return { s, v };
}
/** Optimistic guard: the update only lands if nobody changed the row in between (the transaction then retries or fails cleanly). */
async function guardedUpdate(s: any, set: Record<string, unknown>, session: ClientSession) {
  const r: any = await PriceSchedule.findOneAndUpdate({ _id: s._id, version: s.version, status: s.status }, { $set: set, $inc: { version: 1 } }, { new: true, session }).lean();
  if (!r) throw conflict('This price was changed by someone else or by the scheduler. Refresh and try again.', 'STALE');
  return r;
}

export async function extendSchedule(actor: Actor, id: string, inp: { duration: string; endDate?: string | null; endTime?: string | null }, audit: Audit) {
  const r = await withTransaction(async (session) => {
    const settings = await getSettings(session); const now = new Date();
    const { s, v } = await loadLive(id, session, ['active', 'scheduled']);
    let end: Date;
    if (inp.duration === 'custom') { if (!inp.endDate) throw badRequest('Choose the new end', [{ path: 'endDate', message: 'Enter an end date and time' }]); end = zonedToUtc(inp.endDate, inp.endTime || '23:59', settings.timezone); }
    else if (inp.duration === 'daily') end = nextDailyAt(settings.dailyResetTime, settings.timezone, new Date(Math.max(now.getTime(), new Date(s.endAt).getTime())));
    else { const mins = DURATION_MINUTES[inp.duration]; if (!mins) throw badRequest('Choose how long to extend', [{ path: 'duration', message: 'Choose a duration' }]); end = new Date(new Date(s.endAt).getTime() + mins * 60_000); }
    if (end.getTime() <= new Date(s.endAt).getTime()) throw badRequest('The new end must be later than the current end', [{ path: 'endDate', message: `It ends at ${fmt(s.endAt, settings.timezone)} now` }]);
    if (end.getTime() - new Date(s.startAt).getTime() > MAX_WINDOW_MS) throw badRequest('A temporary price can run for at most 400 days', [{ path: 'endDate', message: 'At most 400 days' }]);
    await assertNoOverlap(v, new Date(s.startAt), end, s._id, settings, session);
    const after = await guardedUpdate(s, { endAt: end, updatedBy: actor?.id ?? null, updatedByName: actor?.name ?? '' }, session);
    await Variant.updateOne({ _id: v._id, 'priceWindows.scheduleId': s._id }, { $set: { 'priceWindows.$.endAt': end } }, { session });
    const p = effectivePrice(v, now.getTime());
    await recordHistory({ variant: v, action: 'extended', source: 'user', actor, schedule: after, permanentBefore: regularPrice(v), permanentAfter: regularPrice(v), effectiveBefore: p, effectiveAfter: p, detail: { previousEnd: s.endAt, newEnd: end } }, session);
    return { before: s, after };
  });
  audit({ entity: 'price_schedule', entityId: id, action: 'extend', before: { endAt: r.before.endAt }, after: { endAt: r.after.endAt } });
  return (await describe([r.after]))[0];
}

export async function changeSchedulePrice(actor: Actor, id: string, price: number, audit: Audit) {
  const r = await withTransaction(async (session) => {
    const now = Date.now();
    const { s, v } = await loadLive(id, session, ['active', 'scheduled']);
    assertTempPrice(v, price);
    if (price === s.price) throw badRequest('That is already the temporary price', [{ path: 'price', message: 'Enter a different price' }]);
    const after = await guardedUpdate(s, { price, updatedBy: actor?.id ?? null, updatedByName: actor?.name ?? '' }, session);
    const nv: any = await Variant.findOneAndUpdate({ _id: v._id, 'priceWindows.scheduleId': s._id }, { $set: { 'priceWindows.$.price': price } }, { new: true, session }).lean();
    await recordHistory({ variant: v, action: 'price_changed', source: 'user', actor, schedule: after, permanentBefore: regularPrice(v), permanentAfter: regularPrice(v), effectiveBefore: effectivePrice(v, now), effectiveAfter: effectivePrice(nv ?? v, now), detail: { previousPrice: s.price, newPrice: price } }, session);
    return { before: s, after };
  });
  audit({ entity: 'price_schedule', entityId: id, action: 'change_price', before: { price: r.before.price }, after: { price: r.after.price } });
  return (await describe([r.after]))[0];
}

/** Ends a temporary price now (reset immediately) or drops one that has not started (cancel). The underlying permanent price, or MRP, applies again. */
export async function endSchedule(actor: Actor, id: string, kind: 'reset_now' | 'cancelled', audit: Audit) {
  const r = await withTransaction(async (session) => {
    const now = new Date();
    const { s, v } = await loadLive(id, session, kind === 'reset_now' ? ['active'] : ['scheduled']);
    const after = await guardedUpdate(s, { status: kind === 'reset_now' ? 'reset' : 'cancelled', endedAt: now, endReason: kind, updatedBy: actor?.id ?? null, updatedByName: actor?.name ?? '' }, session);
    const nv: any = await Variant.findOneAndUpdate({ _id: v._id }, { $pull: { priceWindows: { scheduleId: s._id } } }, { new: true, session }).lean();
    const restored = priceBreakdown(nv, now.getTime());
    await recordHistory({ variant: v, action: kind, source: 'user', actor, schedule: after, permanentBefore: regularPrice(v), permanentAfter: regularPrice(v), effectiveBefore: effectivePrice(v, now.getTime()), effectiveAfter: restored.price, detail: { restoredFrom: restored.source } }, session);
    return { before: s, after };
  });
  audit({ entity: 'price_schedule', entityId: id, action: kind === 'reset_now' ? 'reset_now' : 'cancel', before: { status: r.before.status }, after: { status: r.after.status } });
  return (await describe([r.after]))[0];
}

// ---------------- permanent price ----------------
/**
 * Permanent price change: it stays until changed again and is never reset by the scheduler. null removes it, so MRP applies.
 * A running temporary price keeps applying; when it ends, this (latest) permanent price is what comes back.
 * The offer price is cleared so the price set here is the permanent price. MRP is never changed.
 */
export async function setPermanentPrice(actor: Actor, variantId: string, price: number | null, audit: Audit) {
  const r = await withTransaction(async (session) => {
    const v: any = await Variant.findById(variantId).session(session).lean(); if (!v) throw notFound('Product');
    if (price != null) {
      if (!Number.isSafeInteger(price) || price <= 0) throw badRequest('Enter a price above zero', [{ path: 'price', message: 'Enter a price above zero, or remove the price to sell at MRP' }]);
      if ((v.mrp ?? 0) > 0 && price > v.mrp) throw badRequest('The selling price cannot be above the MRP', [{ path: 'price', message: `MRP is ₹${(v.mrp / 100).toFixed(2)}` }]);
    }
    const now = Date.now();
    const nv: any = await Variant.findOneAndUpdate({ _id: v._id }, { $set: { sellingPrice: price ?? 0, offerPrice: null, ...(price != null ? { priceMissing: false } : {}) } }, { new: true, session }).lean();
    await recordHistory({ variant: v, action: price == null ? 'permanent_removed' : 'permanent_set', source: 'user', actor, permanentBefore: regularPrice(v), permanentAfter: regularPrice(nv), effectiveBefore: effectivePrice(v, now), effectiveAfter: effectivePrice(nv, now), detail: { sellingPriceBefore: v.sellingPrice ?? 0, offerPriceBefore: v.offerPrice ?? null, sellingPriceAfter: nv.sellingPrice } }, session);
    return { v, nv };
  });
  audit({ entity: 'variant', entityId: variantId, action: 'price_permanent', before: { sellingPrice: r.v.sellingPrice, offerPrice: r.v.offerPrice ?? null }, after: { sellingPrice: r.nv.sellingPrice, offerPrice: null } });
  return variantPricing(variantId);
}

/** Price changes made on the item master screen (or by the one day sale) are written to the same price history. */
export async function recordMasterChange(before: any, after: any, actor: Actor, action: 'permanent_set' | 'permanent_removed' | 'sale_today' | 'sale_end' = 'permanent_set') {
  const now = Date.now();
  if (action === 'permanent_set' && before.mrp === after.mrp && before.sellingPrice === after.sellingPrice && (before.offerPrice ?? null) === (after.offerPrice ?? null)) return;
  const removed = action === 'permanent_set' && !(after.sellingPrice > 0) && !(after.offerPrice > 0);
  await recordHistory({ variant: after, action: removed ? 'permanent_removed' : action, source: 'item_form', actor, permanentBefore: regularPrice(before), permanentAfter: regularPrice(after), effectiveBefore: effectivePrice(before, now), effectiveAfter: effectivePrice(after, now), detail: { mrpBefore: before.mrp, mrpAfter: after.mrp, sellingBefore: before.sellingPrice ?? 0, sellingAfter: after.sellingPrice ?? 0, offerBefore: before.offerPrice ?? null, offerAfter: after.offerPrice ?? null, saleBefore: before.salePrice ?? null, saleAfter: after.salePrice ?? null } }).catch(() => undefined);
}

// ---------------- reads ----------------
async function productFacts(variantIds: unknown[]) {
  const vs: any[] = await Variant.find({ _id: { $in: variantIds } }).lean();
  const its: any[] = await Item.find({ _id: { $in: vs.map((v) => v.itemId) } }, { name: 1, printName: 1, images: 1 }).lean();
  const im = new Map(its.map((i) => [str(i._id), i]));
  return new Map(vs.map((v) => [str(v._id), { v, item: im.get(str(v.itemId)) }]));
}

/** Rows for the dashboard: the product, its prices now, and the temporary price with its window and status. */
async function describe(rows: any[], now: number = Date.now()) {
  const facts = await productFacts(rows.map((s) => s.variantId));
  const tz = (await getSettings()).timezone;
  return rows.map((s) => {
    const f = facts.get(str(s.variantId)); const v = f?.v ?? { mrp: 0 }; const st = liveStatus(s, now);
    const cur = f ? priceBreakdown(v, now) : { price: 0, source: 'mrp' };
    const start = new Date(s.startAt).getTime(), end = new Date(s.endAt).getTime();
    const overdue = (s.status === 'scheduled' || s.status === 'active') && end <= now; // ended by the clock; the scheduler has yet to record it
    return {
      id: str(s._id), scheduleNo: s.scheduleNo, variantId: str(s.variantId), itemId: f?.v ? str(f.v.itemId) : null,
      productName: f?.item?.printName || f?.item?.name || f?.v?.itemCode || '', image: f?.item?.images?.[0] ?? null,
      itemCode: f?.v?.itemCode ?? '', sku: f?.v?.sku ?? '', barcode: f?.v?.barcode ?? '', size: f?.v?.size ?? null, color: f?.v?.color ?? null,
      mrp: v.mrp ?? 0, permanentPrice: (v.offerPrice ?? 0) > 0 ? v.offerPrice : (v.sellingPrice ?? 0) > 0 ? v.sellingPrice : null, defaultPrice: f ? regularPrice(v) : 0,
      currentPrice: cur.price, currentSource: cur.source, tempPrice: s.price,
      mode: s.mode, duration: s.duration, priority: s.priority ?? 0, status: st, storedStatus: s.status, overdue,
      startAt: new Date(s.startAt).toISOString(), endAt: new Date(s.endAt).toISOString(), start: localParts(s.startAt, tz), end: localParts(s.endAt, tz), timezone: tz,
      remainingMs: st === 'active' ? end - now : st === 'scheduled' ? end - start : 0, startsInMs: st === 'scheduled' ? start - now : 0,
      activatedAt: s.activatedAt ? new Date(s.activatedAt).toISOString() : null, endedAt: s.endedAt ? new Date(s.endedAt).toISOString() : null, endReason: s.endReason ?? null,
      note: s.note ?? '', createdByName: s.createdByName ?? '', updatedByName: s.updatedByName ?? '', createdAt: s.createdAt ? new Date(s.createdAt).toISOString() : null, version: s.version ?? 0,
    };
  });
}

export async function listSchedules(q: { status?: string; mode?: string; q?: string; variantId?: string; page: number; pageSize: number }) {
  const now = new Date();
  const f: any = { ...liveFilter(q.status, now) };
  if (q.mode) f.mode = q.mode;
  if (q.variantId) f.variantId = oid(q.variantId);
  if (q.q) {
    const r = new RegExp(escapeRegex(q.q), 'i');
    const items: any[] = await Item.find({ $or: [{ name: r }, { printName: r }] }, { _id: 1 }).limit(300).lean();
    const vs: any[] = await Variant.find({ $or: [{ itemCode: r }, { sku: r }, { barcode: q.q }, { itemId: { $in: items.map((i) => i._id) } }] }, { _id: 1 }).limit(1000).lean();
    f.variantId = { $in: vs.map((v) => v._id) };
  }
  const sort: any = q.status === 'scheduled' ? { startAt: 1 } : q.status && !['active', 'open'].includes(q.status) ? { updatedAt: -1 } : { endAt: 1 };
  const [rows, total]: [any[], number] = await Promise.all([PriceSchedule.find(f).sort(sort).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(), PriceSchedule.countDocuments(f)]);
  return { items: await describe(rows, now.getTime()), total, nextPage: q.page * q.pageSize < total ? q.page + 1 : null };
}

export async function dashboardCounts() {
  const now = new Date(); const tz = (await getSettings()).timezone; const { date } = localParts(now, tz); const dayStart = zonedToUtc(date, '00:00', tz);
  const [active, scheduled, expiringSoon, pendingReset, endedToday, daily] = await Promise.all([
    PriceSchedule.countDocuments(liveFilter('active', now)),
    PriceSchedule.countDocuments(liveFilter('scheduled', now)),
    PriceSchedule.countDocuments({ status: { $in: LIVE }, startAt: { $lte: now }, endAt: { $gt: now, $lte: new Date(now.getTime() + 3600_000) } }),
    PriceSchedule.countDocuments({ status: { $in: LIVE }, endAt: { $lte: now } }),
    PriceSchedule.countDocuments({ status: { $in: ['expired', 'reset'] }, endedAt: { $gte: dayStart } }),
    PriceSchedule.countDocuments({ ...liveFilter('open', now), mode: 'daily_reset' }),
  ]);
  return { active, scheduled, expiringSoon, pendingReset, endedToday, dailyReset: daily, now: now.toISOString(), timezone: tz, localNow: localParts(now, tz) };
}

export async function getSchedule(id: string) {
  const s: any = await PriceSchedule.findById(id).lean(); if (!s) throw notFound('Price schedule');
  return (await describe([s]))[0];
}

/** Prices of one product now: MRP, permanent, current (with where it comes from), and its running and coming temporary prices. */
export async function variantPricing(variantId: string) {
  const f = (await productFacts([variantId])).get(variantId); if (!f) throw notFound('Product');
  const now = Date.now(); const v = f.v; const cur = priceBreakdown(v, now);
  const open: any[] = await PriceSchedule.find({ variantId: v._id, status: { $in: LIVE }, endAt: { $gt: new Date(now) } }).sort({ startAt: 1 }).lean();
  return {
    variantId: str(v._id), itemId: str(v.itemId), productName: f.item?.printName || f.item?.name || v.itemCode, itemCode: v.itemCode, sku: v.sku, size: v.size ?? null, color: v.color ?? null,
    mrp: v.mrp ?? 0, sellingPrice: (v.sellingPrice ?? 0) > 0 ? v.sellingPrice : null, offerPrice: v.offerPrice ?? null, defaultPrice: regularPrice(v),
    currentPrice: cur.price, currentSource: cur.source, schedules: await describe(open, now),
  };
}

export async function priceHistory(q: { variantId?: string; scheduleId?: string; page: number; pageSize: number }) {
  const f: any = {};
  if (q.variantId) f.variantId = oid(q.variantId);
  if (q.scheduleId) f.scheduleId = oid(q.scheduleId);
  const [rows, total]: [any[], number] = await Promise.all([PriceHistory.find(f).sort({ at: -1, _id: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).lean(), PriceHistory.countDocuments(f)]);
  const facts = await productFacts([...new Set(rows.map((r) => str(r.variantId)))].map(oid));
  return {
    items: rows.map((r) => {
      const p = facts.get(str(r.variantId));
      return {
        id: str(r._id), at: new Date(r.at).toISOString(), action: r.action, source: r.source, scheduleId: r.scheduleId ? str(r.scheduleId) : null, scheduleNo: r.scheduleNo ?? null,
        variantId: str(r.variantId), itemCode: p?.v?.itemCode ?? '', productName: p?.item?.name ?? '',
        mrp: r.mrp, permanentBefore: r.permanentBefore, permanentAfter: r.permanentAfter, tempPrice: r.tempPrice, effectiveBefore: r.effectiveBefore, effectiveAfter: r.effectiveAfter,
        startAt: r.startAt ? new Date(r.startAt).toISOString() : null, endAt: r.endAt ? new Date(r.endAt).toISOString() : null, detail: r.detail ?? null, userName: r.userName ?? null,
      };
    }),
    total, nextPage: q.page * q.pageSize < total ? q.page + 1 : null,
  };
}
