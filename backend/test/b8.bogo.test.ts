import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BogoFreeMovement, BogoOffer, BogoUsage, StockLedger } from '../src/models';
import { setupTest, type TestCtx } from './helpers';
import { api, fixtures, key, stockOf, tokenFor, type Fx } from './b2.helpers';

let t: TestCtx; let fx: Fx; let h: ReturnType<typeof api>;
beforeAll(async () => {
  t = await setupTest(); fx = await fixtures(t); h = fx.h;
  for (const [v, q] of [[fx.tee, 40], [fx.dress, 10]] as const) await h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Opening for tests', lines: [{ variantId: v.id, qty: q }] });
});
afterAll(async () => { await t.close(); });

const offerBody = (o: any = {}) => ({
  name: 'Tee + free dress', title: 'Buy a tee, get a dress free', offerType: 'another_product', buy: { scope: 'variants', variantIds: [fx.tee.id], qty: 1 },
  free: { mode: 'specific', items: [{ variantId: fx.dress.id, qty: 1 }], grant: 'one_of', selection: 'auto' }, channels: ['POS', 'ONLINE'], endDate: '2035-12-31', endTime: '23:59', status: 'draft', ...o,
});
const mk = async (o: any = {}, activate = true) => { const r = await h.post('/bogo/offers', offerBody(o)); expect(r.status).toBe(201); if (!activate) return r.body; const a = await h.post(`/bogo/offers/${r.body.id}/activate`); expect(a.status).toBe(200); return a.body; };
const reset = async () => { await BogoOffer.deleteMany({}); await BogoUsage.deleteMany({}); await BogoFreeMovement.deleteMany({}); };
const bill = async (lines: any[], extra: object = {}) => (await h.post('/pos/bills', { storeId: fx.shop.id, lines, ...extra })).body;
const finalize = (id: string, amount: number, extra: object = {}) => h.post(`/pos/bills/${id}/finalize`, { tenders: [{ mode: 'cash', amount }], ...extra });
const teeLine = (qty = 1) => ({ variantId: fx.tee.id, qty, unitPrice: 45000 });

describe('offer management', () => {
  it('generates the offer id, rejects a wrong shape and a past end, audits create/activate', async () => {
    const bad = await h.post('/bogo/offers', offerBody({ offerType: 'buy_2_get_1' })); expect(bad.status).toBe(400);
    expect((await h.post('/bogo/offers', offerBody({ status: 'active', endDate: '2020-01-01' }))).status).toBe(400);
    const o = await mk({}, false); expect(o.offerId).toMatch(/^BOGO-\d{6}$/); expect(o.state).toBe('draft'); expect(o.badge).toBe('BUY 1 GET 1 FREE');
    expect((await h.post(`/bogo/offers/${o.id}/activate`)).body.state).toBe('active');
    const hist = (await h.get(`/bogo/offers/${o.id}/history`)).body; expect(hist.audit.map((a: any) => a.action)).toEqual(['activate', 'create']);
  });
  it('pause, resume, deactivate, duplicate, soft delete; the online panel cannot touch a counter offer', async () => {
    const o = await mk();
    expect((await h.post(`/bogo/offers/${o.id}/pause`)).body.state).toBe('paused');
    expect((await h.post(`/bogo/offers/${o.id}/resume`)).body.state).toBe('active');
    expect((await h.post(`/bogo/offers/${o.id}/resume`)).status).toBe(422);
    const copy = (await h.post(`/bogo/offers/${o.id}/duplicate`)).body; expect(copy).toMatchObject({ state: 'draft', usedCount: 0 }); expect(copy.offerId).not.toBe(o.offerId);
    expect((await h.post(`/bogo/offers/${o.id}/deactivate?panel=online`)).status).toBe(403);
    expect((await h.post(`/bogo/offers/${o.id}/deactivate`)).body.state).toBe('inactive');
    expect((await h.del(`/bogo/offers/${copy.id}`)).status).toBe(200);
    expect((await h.get(`/bogo/offers/${copy.id}`)).status).toBe(404);
  });
  it('a schedule in the future is "scheduled" and does not apply yet; an expired one does not apply', async () => {
    await reset();
    const o = await mk({ startDate: '2034-01-01', startTime: '10:00' }); expect(o.state).toBe('scheduled');
    expect((await h.post('/pos/preview', { storeId: fx.shop.id, lines: [teeLine()] })).body.lines).toHaveLength(1);
    await BogoOffer.updateOne({ _id: o.id }, { $set: { startAt: new Date(Date.now() - 2 * 86400000), endAt: new Date(Date.now() - 86400000) } });
    expect((await h.get(`/bogo/offers/${o.id}`)).body.state).toBe('expired');
    expect((await h.post('/pos/preview', { storeId: fx.shop.id, lines: [teeLine()] })).body.lines).toHaveLength(1);
  });
  it('the BOGO sections are permission controlled', async () => {
    const sales = await tokenFor(t, 'Sales', 'bogo-sales@x.in');
    expect((await h.get('/bogo/offers', sales)).status).toBe(403);
    expect((await h.post('/bogo/offers', offerBody(), { token: sales })).status).toBe(403);
  });
});

describe('POS billing', () => {
  beforeAll(reset);
  it('adds the free product at 0, the customer pays for the tee only, both stocks drop, the free one is a promotional issue', async () => {
    const o = await mk();
    const pv = (await h.post('/pos/preview', { storeId: fx.shop.id, lines: [teeLine()] })).body;
    expect(pv.lines).toHaveLength(2); expect(pv.lines[1]).toMatchObject({ isFree: true, unitPrice: 0, net: 0, freeValue: 149900 }); expect(pv.totals.grandTotal).toBe(45000);
    expect(pv.bogo).toMatchObject({ savings: 149900, applied: [{ offerId: o.id, sets: 1, freeQty: 1 }] });
    const d = await bill([teeLine()]); expect(d.lines.filter((l: any) => l.isFree)).toHaveLength(1);
    const r = await finalize(d.id, 45000); expect(r.status).toBe(200);
    expect(r.body.grandTotal).toBe(45000); expect(r.body.snapshot.bogo).toMatchObject({ savings: 149900, applied: [{ name: o.name, freeQty: 1 }] });
    expect(r.body.snapshot.lines.find((l: any) => l.isFree)).toMatchObject({ net: 0, offer: o.name });
    expect((await stockOf(h, fx.tee.id, fx.shop.id)).onHand).toBe(39); expect((await stockOf(h, fx.dress.id, fx.shop.id)).onHand).toBe(9);
    expect(await StockLedger.findOne({ type: 'PROMO_ISSUE', docNumber: r.body.invoiceNumber, variantId: fx.dress.id })).toMatchObject({ qty: -1 });
    expect(await StockLedger.countDocuments({ type: 'SALE', docNumber: r.body.invoiceNumber, variantId: fx.dress.id })).toBe(0);
    const u: any = await BogoUsage.findOne({ billId: r.body.id }).lean(); expect(u).toMatchObject({ sets: 1, freeQty: 1, freeValue: 149900, source: 'pos', invoiceNumber: r.body.invoiceNumber }); expect(u.freeCost).toBe(fx.dress.baseCost ?? u.freeCost);
    expect(await BogoFreeMovement.countDocuments({ offerId: o.id, kind: 'issue', docNumber: r.body.invoiceNumber })).toBe(1);
    expect((await BogoOffer.findById(o.id).lean() as any)).toMatchObject({ usedCount: 1, freeIssued: 1 });
  });
  it('two tees earn two dresses; changing the quantity back removes the extra; client supplied free lines are ignored', async () => {
    const d = await bill([teeLine(2), { variantId: fx.dress.id, qty: 5, unitPrice: 0 }]);
    const free = d.lines.filter((l: any) => l.isFree); expect(free.map((l: any) => l.qty)).toEqual([2]);
    const d2 = await h.put(`/pos/bills/${d.id}`, { storeId: fx.shop.id, lines: [teeLine(1)] }, { headers: { 'if-match': String(d.version) } });
    expect(d2.body.lines.filter((l: any) => l.isFree).map((l: any) => l.qty)).toEqual([1]);
  });
  it('free product out of stock: no free line and no failure', async () => {
    await h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Drain', lines: [{ variantId: fx.dress.id, qty: -(await stockOf(h, fx.dress.id, fx.shop.id)).onHand }] });
    const pv = (await h.post('/pos/preview', { storeId: fx.shop.id, lines: [teeLine()] })).body; expect(pv.lines).toHaveLength(1);
    await h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Refill', lines: [{ variantId: fx.dress.id, qty: 10 }] });
  });
  it('removing an offer by hand needs approval permission; an Admin can', async () => {
    const o: any = await BogoOffer.findOne({}).lean();
    const emp = await tokenFor(t, 'Employee', 'bogo-emp@x.in');
    const r = await h.post('/pos/preview', { storeId: fx.shop.id, lines: [teeLine()], bogo: { excluded: [String(o._id)] } }, { token: emp }); expect(r.status).toBe(403);
    expect((await h.post('/pos/preview', { storeId: fx.shop.id, lines: [teeLine()], bogo: { excluded: [String(o._id)] } })).body.lines).toHaveLength(1);
  });
  it('limits hold under concurrency: maxUsage 1 gives exactly one free product to two simultaneous bills', async () => {
    await reset(); const o = await mk({ maxUsage: 1 });
    const [a, b] = await Promise.all([bill([teeLine()]), bill([teeLine()])]);
    const rs = await Promise.all([finalize(a.id, 45000), finalize(b.id, 45000)]);
    expect(rs.map((r) => r.status)).toEqual([200, 200]);
    expect(rs.filter((r) => r.body.lines.some((l: any) => l.isFree))).toHaveLength(1);
    expect((await BogoOffer.findById(o.id).lean() as any).usedCount).toBe(1);
  });
  it('cancelling the invoice restocks both items, reverses usage and gives the offer its count back', async () => {
    await reset(); const o = await mk({ maxUsage: 3 });
    const before = [(await stockOf(h, fx.tee.id, fx.shop.id)).onHand, (await stockOf(h, fx.dress.id, fx.shop.id)).onHand];
    const r = await finalize((await bill([teeLine(2)])).id, 90000); expect(r.status).toBe(200);
    expect((await BogoOffer.findById(o.id).lean() as any).usedCount).toBe(2);
    expect((await h.post(`/sales/invoices/${r.body.id}/cancel`, { note: 'test' })).status).toBe(200);
    expect([(await stockOf(h, fx.tee.id, fx.shop.id)).onHand, (await stockOf(h, fx.dress.id, fx.shop.id)).onHand]).toEqual(before);
    expect((await BogoOffer.findById(o.id).lean() as any)).toMatchObject({ usedCount: 0, freeIssued: 0 });
    expect(await BogoUsage.countDocuments({ status: 'reversed' })).toBe(1);
    expect(await BogoFreeMovement.countDocuments({ kind: 'restore' })).toBe(1);
  });
  it('a free product can be returned on its own and is logged against the offer', async () => {
    await reset(); await mk();
    const r = await finalize((await bill([teeLine()])).id, 45000);
    const ret = await h.post('/sales/returns', { invoiceId: r.body.id, reason: 'other', lines: [{ variantId: fx.dress.id, qty: 1, isFree: true }] });
    expect(ret.status).toBe(201); expect(ret.body.refundTotal).toBe(0);
    expect(await BogoFreeMovement.countDocuments({ kind: 'restore' })).toBe(1);
  });
});

describe('dashboard, reports and exports', () => {
  it('has the counts, totals and offer-wise sales', async () => {
    const d = (await h.get('/bogo/dashboard')).body;
    expect(d.counts.total).toBeGreaterThan(0); expect(d.totals.applications).toBeGreaterThan(0); expect(d.offerWise.length).toBeGreaterThan(0); expect(d.monthly.length).toBeGreaterThan(0);
  });
  it('every report returns data as JSON, and Excel and PDF files', async () => {
    for (const k of ['offer-wise', 'product-wise', 'free-distribution', 'customer-wise', 'daily', 'monthly', 'online', 'pos', 'stock-consumption', 'profitability']) {
      const r = await h.get(`/bogo/reports/${k}`); expect(r.status, k).toBe(200); expect(r.body.columns.length, k).toBeGreaterThan(0);
    }
    const x = await t.api('GET', '/api/v1/bogo/reports/profitability?format=xlsx', { token: t.adminToken }); expect(x.status).toBe(200);
    const p = await t.api('GET', '/api/v1/bogo/reports/offer-wise?format=pdf', { token: t.adminToken }); expect(p.status).toBe(200);
    expect(key()).toBeTruthy();
  });
});

describe('invoice print', () => {
  it('prints the free line as FREE with the offer details, on thermal and A4', async () => {
    await reset(); await mk();
    const r = await finalize((await bill([teeLine()])).id, 45000);
    for (const size of ['3in', 'a4']) {
      const html = (await t.api('GET', `/api/v1/sales/invoices/${r.body.id}/print?size=${size}&format=html`, { token: t.adminToken })).body as string;
      expect(html, size).toMatch(/FREE/); if (size === '3in') expect(html).toMatch(/BOGO OFFER APPLIED/);
    }
    const pdf = await t.api('GET', `/api/v1/sales/invoices/${r.body.id}/print?size=a4`, { token: t.adminToken }); expect(pdf.status).toBe(200);
  });
});
