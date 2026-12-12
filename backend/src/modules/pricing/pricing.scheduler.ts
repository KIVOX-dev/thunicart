import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import { PriceSchedule, SchedulerLease, Variant } from '../../models';
import { withTransaction } from '../../lib/transaction';
import { effectivePrice, priceBreakdown, regularPrice } from '../../lib/stockStatus';
import { recordHistory } from './pricing.service';

/**
 * Background work for temporary selling prices. Runs inside the API server every PRICE_TICK_MS and can also be called by the
 * Catalyst cron (POST /internal/jobs/priceSchedules). It never decides a price: effectivePrice() reads the window on the variant,
 * so a price starts and stops on time even if this has not run. This records it: status, audit rows, and removing the copy.
 *
 * - Only one instance works at a time (a lease in Mongo). A second caller skips.
 * - Each row changes inside a transaction with a guarded update (status must still be what was read), so a row is never
 *   activated or reset twice, even if two runs overlap.
 * - After downtime it catches up: rows whose start or end passed while the server was down are recorded late, marked 'catchup',
 *   with the moment they really took effect.
 */
const LEASE = 'price-schedules';
const LEASE_MS = 120_000;
const BATCH = 500;
/** A row processed this much after its start/end counts as caught up after downtime rather than on time. */
const LATE_MS = 3 * 60_000;
export const PRICE_TICK_MS = 30_000;
const OWNER = `${hostname()}:${process.pid}:${randomBytes(4).toString('hex')}`;

async function acquireLease(now: Date): Promise<boolean> {
  try {
    const r: any = await SchedulerLease.findOneAndUpdate(
      { name: LEASE, $or: [{ until: { $lte: now } }, { owner: OWNER }] },
      { $set: { owner: OWNER, until: new Date(now.getTime() + LEASE_MS) } },
      { upsert: true, new: true },
    ).lean();
    return r?.owner === OWNER;
  } catch (e: any) {
    if (e?.code === 11000) return false; // another instance holds a live lease
    throw e;
  }
}
const releaseLease = () => SchedulerLease.updateOne({ name: LEASE, owner: OWNER }, { $set: { until: new Date(0) } }).catch(() => undefined);

/** Records that a scheduled price started (and, if its whole window was missed, that it ended too). */
async function activateOne(id: unknown, now: Date) {
  return withTransaction(async (session) => {
    const s: any = await PriceSchedule.findOne({ _id: id, status: 'scheduled', startAt: { $lte: now } }).session(session).lean();
    if (!s) return null; // done by someone else
    const late = now.getTime() - new Date(s.startAt).getTime() > LATE_MS;
    const missed = new Date(s.endAt).getTime() <= now.getTime();
    const upd: any = await PriceSchedule.findOneAndUpdate({ _id: s._id, status: 'scheduled' }, { $set: missed ? { status: 'expired', activatedAt: s.startAt, endedAt: s.endAt, endReason: 'expired' } : { status: 'active', activatedAt: s.startAt }, $inc: { version: 1 } }, { new: true, session }).lean();
    if (!upd) return null;
    const v: any = await Variant.findById(s.variantId).session(session).lean(); if (!v) return 'skipped';
    const source = late ? 'catchup' as const : 'scheduler' as const;
    const startMs = new Date(s.startAt).getTime();
    const withoutThis = { ...v, priceWindows: (v.priceWindows ?? []).filter((w: any) => String(w.scheduleId) !== String(s._id)) };
    await recordHistory({ variant: v, action: 'activated', source, schedule: upd, permanentBefore: regularPrice(v), permanentAfter: regularPrice(v), effectiveBefore: effectivePrice(withoutThis, startMs - 1), effectiveAfter: effectivePrice(v, startMs), detail: { effectiveFrom: s.startAt, recordedAt: now, lateByMs: now.getTime() - startMs }, at: late ? now : new Date(s.startAt) }, session);
    if (missed) {
      const nv: any = await Variant.findOneAndUpdate({ _id: v._id }, { $pull: { priceWindows: { scheduleId: s._id } } }, { new: true, session }).lean();
      const back = priceBreakdown(nv, now.getTime());
      await recordHistory({ variant: v, action: 'expired', source: 'catchup', schedule: upd, permanentBefore: regularPrice(v), permanentAfter: regularPrice(nv), effectiveBefore: s.price, effectiveAfter: back.price, detail: { effectiveUntil: s.endAt, recordedAt: now, restoredFrom: back.source, missedWhileDown: true }, at: now }, session);
      return 'missed';
    }
    return late ? 'caught_up' : 'activated';
  });
}

/** Records that a temporary price ended and the permanent price (or MRP, or a lower-priority temporary price) applies again. */
async function expireOne(id: unknown, now: Date) {
  return withTransaction(async (session) => {
    const s: any = await PriceSchedule.findOne({ _id: id, status: 'active', endAt: { $lte: now } }).session(session).lean();
    if (!s) return null;
    const upd: any = await PriceSchedule.findOneAndUpdate({ _id: s._id, status: 'active' }, { $set: { status: 'expired', endedAt: s.endAt, endReason: 'expired' }, $inc: { version: 1 } }, { new: true, session }).lean();
    if (!upd) return null;
    const nv: any = await Variant.findOneAndUpdate({ _id: s.variantId }, { $pull: { priceWindows: { scheduleId: s._id } } }, { new: true, session }).lean();
    if (!nv) return 'skipped';
    const late = now.getTime() - new Date(s.endAt).getTime() > LATE_MS;
    const endMs = new Date(s.endAt).getTime();
    const back = priceBreakdown(nv, endMs);
    // The permanent price restored is whatever is on the product now: a permanent change made while this ran is respected.
    await recordHistory({ variant: nv, action: 'expired', source: late ? 'catchup' : 'scheduler', schedule: upd, permanentBefore: regularPrice(nv), permanentAfter: regularPrice(nv), effectiveBefore: s.price, effectiveAfter: back.price, detail: { effectiveUntil: s.endAt, recordedAt: now, lateByMs: now.getTime() - endMs, restoredFrom: back.source }, at: late ? now : new Date(s.endAt) }, session);
    return late ? 'caught_up' : 'expired';
  });
}

let running = false;
/** One pass. Safe to call any time, from any instance, as often as wanted. */
export async function processPriceSchedules(now: Date = new Date()) {
  if (running) return { skipped: 'already running in this process' };
  running = true;
  try {
    if (!(await acquireLease(now))) return { skipped: 'another server is running it' };
    const out = { activated: 0, expired: 0, caughtUp: 0, missedWhileDown: 0, cleaned: 0, errors: [] as string[] };
    const due: any[] = await PriceSchedule.find({ status: 'scheduled', startAt: { $lte: now } }, { _id: 1 }).sort({ startAt: 1 }).limit(BATCH).lean();
    for (const s of due) {
      try { const r = await activateOne(s._id, now); if (r === 'activated') out.activated++; else if (r === 'caught_up') { out.activated++; out.caughtUp++; } else if (r === 'missed') { out.missedWhileDown++; out.caughtUp++; } }
      catch (e: any) { out.errors.push(`${String(s._id)}: ${e?.message ?? e}`); }
    }
    const ended: any[] = await PriceSchedule.find({ status: 'active', endAt: { $lte: now } }, { _id: 1 }).sort({ endAt: 1 }).limit(BATCH).lean();
    for (const s of ended) {
      try { const r = await expireOne(s._id, now); if (r === 'expired') out.expired++; else if (r === 'caught_up') { out.expired++; out.caughtUp++; } }
      catch (e: any) { out.errors.push(`${String(s._id)}: ${e?.message ?? e}`); }
    }
    // Self-heal: a window whose schedule is gone or no longer live is removed from the product (prices are already right by the clock).
    const stale: any[] = await Variant.find({ 'priceWindows.endAt': { $lte: now } }, { _id: 1, priceWindows: 1 }).limit(BATCH).lean();
    for (const v of stale) {
      const ids = (v.priceWindows ?? []).filter((w: any) => new Date(w.endAt).getTime() <= now.getTime()).map((w: any) => w.scheduleId);
      const stillLive = await PriceSchedule.countDocuments({ _id: { $in: ids }, status: { $in: ['scheduled', 'active'] } });
      if (stillLive) continue; // the next pass expires them properly, with their audit rows
      const r = await Variant.updateOne({ _id: v._id }, { $pull: { priceWindows: { endAt: { $lte: now } } } }); out.cleaned += r.modifiedCount;
    }
    if (out.errors.length) throw new Error(`Price schedules: ${out.errors.length} failed. First: ${out.errors[0]}`);
    return out;
  } finally {
    await releaseLease();
    running = false;
  }
}

let timer: NodeJS.Timeout | null = null;
/** Starts the in-process ticker. The first pass runs right away, which also catches up whatever was missed while the server was down. */
export function startPriceScheduler(log: { info: (m: string) => void; error: (m: string) => void }) {
  if (timer) return;
  const tick = async () => {
    try {
      const r: any = await processPriceSchedules();
      if (r && !r.skipped && (r.activated || r.expired || r.cleaned)) log.info(`price schedules: ${JSON.stringify(r)}`);
    } catch (e: any) { log.error(`price schedules: ${e?.message ?? e}`); }
  };
  setTimeout(() => void tick(), 2_000).unref();
  timer = setInterval(() => void tick(), PRICE_TICK_MS); timer.unref();
}
export function stopPriceScheduler() { if (timer) clearInterval(timer); timer = null; }
