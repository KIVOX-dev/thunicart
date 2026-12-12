import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PriceHistory, PriceSchedule, SalesBill, SchedulerLease, Variant } from '../src/models';
import { effectivePrice, priceBreakdown } from '../src/lib/stockStatus';
import { localParts, nextDailyAt, zonedToUtc } from '../src/lib/zonedTime';
import { processPriceSchedules } from '../src/modules/pricing/pricing.scheduler';
import { setupTest, type TestCtx } from './helpers';
import { A, fixtures, type Fx } from './b2.helpers';

let t: TestCtx; let fx: Fx; let h: Fx['h'];
const MRP = 100000; // ₹1,000
let pid: string; let slug: string; let vid: string;

beforeAll(async () => {
  t = await setupTest(); fx = await fixtures(t); h = fx.h;
  // ₹1,000 MRP, no selling price: sells at MRP until a price is set.
  const item = (await h.post('/items', { name: 'Linen Shirt', hsn: '6205', showOnWebsite: true, variants: [{ size: 'L', color: 'White', mrp: MRP, sellingPrice: 0 }] })).body;
  pid = item.id; vid = item.variants[0].id; slug = item.slug;
  await h.put(`/items/${pid}`, { showOnWebsite: true });
  slug = (await h.get(`/items/${pid}`)).body.slug;
  await h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Opening for tests', lines: [{ variantId: vid, qty: 20 }] });
});
afterAll(async () => { await t.close(); });

const posPrice = async () => (await h.post('/pos/preview', { storeId: fx.shop.id, lines: [{ variantId: vid, qty: 1 }] })).body.lines[0].unitPrice as number;
const storePrice = async () => (await t.api('GET', `${A}/store/products/${slug}`)).body.variants.find((v: any) => v.id === vid).price as number;
const prices = async () => ({ pos: await posPrice(), store: await storePrice(), admin: (await h.get(`/pricing/variants/${vid}`)).body.currentPrice as number });
const mrpNow = async () => ((await Variant.findById(vid).lean()) as any).mrp;
const temp = async (o: any = {}) => h.post('/pricing/schedules', { variantIds: [vid], mode: 'temporary', duration: '1h', price: 75000, ...o });
/** Moves a schedule (and its copy on the product) in time, as if the clock had moved on. */
const shift = async (id: string, startAt: Date, endAt: Date) => {
  await PriceSchedule.updateOne({ _id: id }, { $set: { startAt, endAt } });
  await Variant.updateOne({ _id: vid, 'priceWindows.scheduleId': id }, { $set: { 'priceWindows.$.startAt': startAt, 'priceWindows.$.endAt': endAt } });
};
const clear = async () => { await PriceSchedule.deleteMany({}); await PriceHistory.deleteMany({}); await Variant.updateOne({ _id: vid }, { $set: { priceWindows: [] } }); };
const ago = (ms: number) => new Date(Date.now() - ms);

describe('price rule: temporary -> permanent -> MRP', () => {
  it('matches the table for every combination', () => {
    const now = Date.now(); const live = [{ price: 75000, startAt: new Date(now - 1000), endAt: new Date(now + 60000) }]; const gone = [{ price: 75000, startAt: new Date(now - 9000), endAt: new Date(now - 1000) }];
    expect(effectivePrice({ mrp: MRP, sellingPrice: 0 }, now)).toBe(100000);
    expect(effectivePrice({ mrp: MRP, sellingPrice: 90000 }, now)).toBe(90000);
    expect(effectivePrice({ mrp: MRP, sellingPrice: 90000, priceWindows: live }, now)).toBe(75000);
    expect(effectivePrice({ mrp: MRP, sellingPrice: 90000, priceWindows: gone }, now)).toBe(90000);
    expect(effectivePrice({ mrp: MRP, sellingPrice: 0, priceWindows: live }, now)).toBe(75000);
    expect(effectivePrice({ mrp: MRP, sellingPrice: null, priceWindows: gone }, now)).toBe(100000);
    expect(priceBreakdown({ mrp: MRP, sellingPrice: 0 }, now).source).toBe('mrp');
    // never above MRP, even if MRP was lowered while a temporary price was running
    expect(effectivePrice({ mrp: 70000, sellingPrice: 0, priceWindows: live }, now)).toBe(70000);
    // a window that has not started yet does not count
    expect(effectivePrice({ mrp: MRP, sellingPrice: 90000, priceWindows: [{ price: 75000, startAt: new Date(now + 1000), endAt: new Date(now + 9000) }] }, now)).toBe(90000);
    // with overlaps allowed: highest priority wins, then the newest
    expect(effectivePrice({ mrp: MRP, priceWindows: [{ ...live[0]!, price: 60000, priority: 5, seq: 1 }, { ...live[0]!, price: 70000, priority: 1, seq: 2 }] }, now)).toBe(60000);
  });
  it('uses the business time zone for wall-clock times and the daily reset', () => {
    expect(zonedToUtc('2026-12-12', '23:59', 'Asia/Kolkata').toISOString()).toBe('2026-12-12T18:29:00.000Z');
    expect(zonedToUtc('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z'); // summer time
    expect(localParts(new Date('2026-12-12T18:29:00Z'), 'Asia/Kolkata')).toMatchObject({ date: '2026-12-12', time: '23:59' });
    expect(nextDailyAt('23:59', 'Asia/Kolkata', new Date('2026-12-12T04:30:00Z')).toISOString()).toBe('2026-12-12T18:29:00.000Z'); // 10:00 IST -> 23:59 same day
    expect(nextDailyAt('23:59', 'Asia/Kolkata', new Date('2026-12-12T18:29:30Z')).toISOString()).toBe('2026-12-13T18:29:00.000Z'); // just after -> next day
  });
  it('no selling price: every channel sells at MRP and MRP was not copied into the selling price', async () => {
    expect(await prices()).toEqual({ pos: MRP, store: MRP, admin: MRP });
    expect(((await Variant.findById(vid).lean()) as any).sellingPrice).toBe(0);
  });
});

describe('temporary prices across channels', () => {
  it('applies a temporary price everywhere, restores the latest permanent price at expiry even before the scheduler runs, and never touches MRP', async () => {
    await clear();
    expect((await h.put(`/pricing/variants/${vid}/permanent`, { price: 90000 })).body.currentPrice).toBe(90000);
    const s = (await temp()).body.items[0];
    expect(s).toMatchObject({ status: 'active', mode: 'temporary', tempPrice: 75000, defaultPrice: 90000, currentPrice: 75000, mrp: MRP });
    expect(await prices()).toEqual({ pos: 75000, store: 75000, admin: 75000 });
    // a permanent change while the temporary price runs: temporary keeps applying
    await h.put(`/pricing/variants/${vid}/permanent`, { price: 85000 });
    expect(await posPrice()).toBe(75000);
    // the window passes; the scheduler has not run: the price is already back, to the LATEST permanent price
    await shift(s.id, ago(3 * 3600_000), ago(60_000));
    expect(await prices()).toEqual({ pos: 85000, store: 85000, admin: 85000 });
    expect((await h.get(`/pricing/schedules/${s.id}`)).body).toMatchObject({ status: 'expired', overdue: true });
    const r: any = await processPriceSchedules();
    expect(r.expired).toBe(1);
    const row: any = await PriceSchedule.findById(s.id).lean(); expect(row).toMatchObject({ status: 'expired', endReason: 'expired' });
    expect(((await Variant.findById(vid).lean()) as any).priceWindows).toHaveLength(0);
    const exp: any = await PriceHistory.findOne({ scheduleId: s.id, action: 'expired' }).lean(); expect(exp).toMatchObject({ effectiveBefore: 75000, effectiveAfter: 85000, source: 'scheduler' });
    expect(await mrpNow()).toBe(MRP);
    // a second run does nothing (no duplicate reset)
    expect((await processPriceSchedules() as any).expired).toBe(0);
    expect(await PriceHistory.countDocuments({ scheduleId: s.id, action: 'expired' })).toBe(1);
  });
  it('after expiry with no permanent price, falls back to MRP', async () => {
    await clear(); await h.put(`/pricing/variants/${vid}/permanent`, { price: null });
    const s = (await temp()).body.items[0];
    expect(await posPrice()).toBe(75000);
    await shift(s.id, ago(7200_000), ago(1000));
    expect(await prices()).toEqual({ pos: MRP, store: MRP, admin: MRP });
  });
  it('a completed invoice keeps the price it was sold at', async () => {
    await clear(); await h.put(`/pricing/variants/${vid}/permanent`, { price: 90000 });
    const s = (await temp()).body.items[0];
    const bill = (await h.post('/pos/bills', { storeId: fx.shop.id, lines: [{ variantId: vid, qty: 1 }] })).body;
    expect((await h.post(`/pos/bills/${bill.id}/finalize`, { tenders: [{ mode: 'cash', amount: bill.grandTotal }] })).status).toBe(200);
    expect((await h.post(`/pricing/schedules/${s.id}/reset`)).body).toMatchObject({ status: 'reset', currentPrice: 90000 });
    const saved: any = await SalesBill.findById(bill.id).lean(); expect(saved.lines[0].unitPrice).toBe(75000);
    expect(await posPrice()).toBe(90000);
  });
});

describe('modes, overlap and actions', () => {
  it('daily reset ends at the configured reset time in the business time zone', async () => {
    await clear();
    expect((await h.put('/pricing/settings', { dailyResetTime: '23:59', timezone: 'Asia/Kolkata', allowOverlapByPriority: false })).status).toBe(200);
    const s = (await temp({ mode: 'daily_reset', duration: 'daily' })).body.items[0];
    expect(s.end.time).toBe('23:59'); expect(s.duration).toBe('daily');
    expect(new Date(s.endAt).getTime()).toBe(nextDailyAt('23:59', 'Asia/Kolkata', new Date(s.startAt)).getTime());
  });
  it('refuses an overlapping temporary price unless priority rules are turned on', async () => {
    const r = await temp({ price: 70000 }); expect(r.status).toBe(409); expect(r.body.code).toBe('PRICE_OVERLAP');
    await h.put('/pricing/settings', { dailyResetTime: '23:59', timezone: 'Asia/Kolkata', allowOverlapByPriority: true });
    const hi = (await temp({ price: 60000, priority: 10 })); expect(hi.status).toBe(201);
    expect(await posPrice()).toBe(60000);
    await h.put('/pricing/settings', { dailyResetTime: '23:59', timezone: 'Asia/Kolkata', allowOverlapByPriority: false });
  });
  it('validates price and times', async () => {
    await clear();
    expect((await temp({ price: MRP + 1 })).status).toBe(400); // above MRP
    expect((await temp({ duration: 'custom', startDate: '2020-01-01', startTime: '10:00', endDate: '2020-01-02', endTime: '10:00' })).status).toBe(400); // past
    expect((await temp({ duration: 'custom', startDate: '2034-01-02', startTime: '10:00', endDate: '2034-01-01', endTime: '10:00' })).status).toBe(400); // end before start
  });
  it('extends, changes the price, cancels a scheduled one; audits every step', async () => {
    await clear();
    const s = (await temp({ duration: '30m' })).body.items[0];
    const ext = (await h.post(`/pricing/schedules/${s.id}/extend`, { duration: '1h' })).body;
    expect(new Date(ext.endAt).getTime() - new Date(s.endAt).getTime()).toBe(3600_000);
    expect((await h.post(`/pricing/schedules/${s.id}/price`, { price: 72000 })).body.tempPrice).toBe(72000);
    expect(await posPrice()).toBe(72000);
    const later = (await temp({ duration: 'custom', startDate: '2034-01-01', startTime: '09:00', endDate: '2034-01-01', endTime: '22:00' })).body.items[0];
    expect(later.status).toBe('scheduled');
    expect((await h.post(`/pricing/schedules/${later.id}/reset`)).status).toBe(422); // not running: cancel, not reset
    expect((await h.post(`/pricing/schedules/${later.id}/cancel`)).body.status).toBe('cancelled');
    const hist = (await h.get(`/pricing/history?variantId=${vid}`)).body.items.map((x: any) => x.action);
    expect(hist).toEqual(expect.arrayContaining(['temp_created', 'activated', 'extended', 'price_changed', 'cancelled']));
    expect(await mrpNow()).toBe(MRP);
  });
});

describe('scheduled prices and the background scheduler', () => {
  it('a scheduled price applies at its start by the clock, then the scheduler records it', async () => {
    await clear(); await h.put(`/pricing/variants/${vid}/permanent`, { price: 90000 });
    const s = (await temp({ duration: 'custom', startDate: '2034-01-01', startTime: '09:00', endDate: '2034-01-01', endTime: '22:00' })).body.items[0];
    expect(await posPrice()).toBe(90000);
    await shift(s.id, ago(10_000), new Date(Date.now() + 3600_000));
    expect(await posPrice()).toBe(75000); // before the scheduler runs
    const r: any = await processPriceSchedules(); expect(r.activated).toBe(1);
    expect(((await PriceSchedule.findById(s.id).lean()) as any).status).toBe('active');
    expect(await PriceHistory.countDocuments({ scheduleId: s.id, action: 'activated' })).toBe(1);
  });
  it('catches up after downtime: a window that started and ended while the server was down is recorded, marked catchup', async () => {
    await clear();
    const s = (await temp({ duration: 'custom', startDate: '2034-01-01', startTime: '09:00', endDate: '2034-01-01', endTime: '22:00' })).body.items[0];
    await shift(s.id, ago(5 * 3600_000), ago(2 * 3600_000));
    const r: any = await processPriceSchedules(); expect(r).toMatchObject({ missedWhileDown: 1 });
    const acts = ((await PriceHistory.find({ scheduleId: s.id }).sort({ _id: 1 }).lean()) as any[]).map((x) => `${x.action}:${x.source}`);
    expect(acts).toEqual(['temp_created:user', 'activated:catchup', 'expired:catchup']);
    expect(await posPrice()).toBe(90000);
  });
  it('only one runner at a time; parallel runs never record a reset twice', async () => {
    await clear();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) { const s = (await temp({ duration: 'custom', startDate: `2034-0${i + 1}-01`, startTime: '09:00', endDate: `2034-0${i + 1}-01`, endTime: '22:00' })).body.items[0]; ids.push(s.id); await shift(s.id, ago(7200_000 - i), ago(3600_000 - i)); }
    await Promise.all([processPriceSchedules(), processPriceSchedules(), processPriceSchedules()]);
    await SchedulerLease.updateMany({}, { $set: { until: new Date(0) } });
    await processPriceSchedules();
    for (const id of ids) expect(await PriceHistory.countDocuments({ scheduleId: id, action: 'expired' })).toBe(1);
  });
  it('is permission controlled', async () => {
    expect((await t.api('GET', `${A}/pricing/schedules`)).status).toBe(401);
    expect((await t.api('POST', `${A}/internal/jobs/priceSchedules`)).status).toBe(401);
  });
});
