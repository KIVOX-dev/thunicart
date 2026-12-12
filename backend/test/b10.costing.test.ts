import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { StockCostEntry, Variant } from '../src/models';
import { setupTest, type TestCtx } from './helpers';
import { sheetBuffer, startImport } from './b1.helpers';
import { api, fixtures, stockOf, type Fx } from './b2.helpers';

let t: TestCtx; let fx: Fx; let h: ReturnType<typeof api>;
beforeAll(async () => { t = await setupTest(); fx = await fixtures(t); h = fx.h; });
afterAll(async () => { await t.close(); });
const baseCostOf = async (id: string) => ((await Variant.findById(id).lean()) as any).baseCost;

describe('manual stock entry with GST, discount and charges', () => {
  it('previews the spec examples without saving', async () => {
    const p = await h.post('/stock/cost-preview', { lines: [{ variantId: fx.tee.id, qty: 1, unitPrice: 100000, discountPercent: 10, charges: [{ kind: 'transport', amount: 5000 }] }] });
    expect(p.status).toBe(200); expect(p.body.lines[0]).toMatchObject({ discount: 10000, net: 90000, inventoryCost: 95000 });
    expect(await StockCostEntry.countDocuments()).toBe(0);
  });
  it('rejects bad GST and a discount given twice', async () => {
    expect((await h.post('/stock/cost-preview', { lines: [{ variantId: fx.tee.id, qty: 1, unitPrice: 100, gstRate: 7 }] })).status).toBe(400);
    expect((await h.post('/stock/cost-preview', { lines: [{ variantId: fx.tee.id, qty: 1, unitPrice: 100, discountPercent: 5, discountAmount: 5 }] })).status).toBe(400);
  });
  let entryId: string;
  it('saves stock: recoverable GST stays out of cost, shared charges are allocated, valuation matches', async () => {
    const r = await h.post('/stock/entries', {
      storeId: fx.shop.id, allocationMethod: 'value', charges: [{ kind: 'transport', amount: 10000 }], purchaseDiscountAmount: 0,
      lines: [{ variantId: fx.tee.id, qty: 10, unitPrice: 20000, gstRate: 12, discountPercent: 10 }, { variantId: fx.dress.id, qty: 5, unitPrice: 40000, gstRate: 5, gstRecoverable: false }],
    });
    expect(r.status).toBe(201);
    const [a, b] = r.body.entries;
    // tee: 10 x 200 = 2000 - 10% = 1800 net, GST 12% = 216 (recoverable, not in cost)
    expect(a.net).toBe(180000); expect(a.gst).toBe(21600); expect(a.recoverableGst).toBe(21600);
    // dress: 5 x 400 = 2000 net, GST 5% = 100 not recoverable so it goes into cost
    expect(b.nonRecoverableGst).toBe(10000);
    expect(a.sharedCharges + b.sharedCharges).toBe(10000); // charges add up exactly, nothing counted twice
    expect(r.body.totals.charges).toBe(10000);
    expect(a.inventoryCost).toBe(180000 + a.sharedCharges); expect(b.inventoryCost).toBe(200000 + 10000 + b.sharedCharges);
    expect((await stockOf(h, fx.tee.id, fx.shop.id)).onHand).toBe(10);
    expect(await baseCostOf(fx.tee.id)).toBe(a.landedUnitCost);
    entryId = a.id;
  });
  it('edits GST, discount and charges, keeps history, and the item cost follows', async () => {
    const before = await baseCostOf(fx.tee.id);
    const e = await h.put(`/stock/entries/${entryId}`, { gstRecoverable: false, discountPercent: 0, charges: [{ kind: 'packing', amount: 2000 }, { kind: 'loading', amount: 1000 }], reason: 'Vendor corrected the bill' });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    // 2000 gross, GST 12% = 240 not recoverable, charges 30 (own charges; the shared share was folded into the first calc and is replaced by the charges list)
    expect(e.body.cost.net).toBe(200000); expect(e.body.cost.nonRecoverableGst).toBe(24000); expect(e.body.cost.charges).toBe(3000);
    expect(await baseCostOf(fx.tee.id)).not.toBe(before);
    const g = (await h.get(`/stock/entries/${entryId}`)).body;
    expect(g.history).toHaveLength(1); expect(g.history[0].before.discountPercent).toBe(10); expect(g.history[0].reason).toBe('Vendor corrected the bill');
    expect((await h.put(`/stock/entries/${entryId}`, { gstRate: 9, reason: 'bad gst' })).status).toBe(400);
    expect((await h.put(`/stock/entries/${entryId}`, { discountAmount: 99999999, reason: 'too much' })).status).toBe(400);
  });
  it('GST cost report separates recoverable GST from stock cost', async () => {
    const r = (await h.get('/stock/gst-cost-report?groupBy=gst')).body;
    expect(r.items.map((x: any) => x.key)).toEqual(['5%', '12%']);
    expect(r.totals.gst).toBe(r.totals.recoverableGst + r.totals.nonRecoverableGst);
    expect(r.totals.totalPurchase).toBe(r.totals.taxable + r.totals.gst + r.totals.charges);
    expect((await h.get('/stock/gst-cost-report?groupBy=item')).body.items).toHaveLength(2);
  });
});

describe('Excel import with GST, discount and charges', () => {
  it('validates rows, computes the landed cost and records a cost entry, which can be undone with the import', async () => {
    const head = ['Product Name', 'Size', 'Category', 'MRP', 'Cost', 'Qty', 'GST %', 'Discount %', 'Transportation Charges', 'Packing Charges', 'Other Expenses'];
    const rows: unknown[][] = [
      ['Cord Set', 'M', 'Sets', 1999, 1000, 1, 12, 10, 50, 20, 30],   // 1000 - 100 = 900 net, + 100 charges = 1000 cost (GST recoverable)
      ['Cord Set', 'L', 'Sets', 1999, 1000, 2, 7, 0, 0, 0, 0],          // bad GST
      ['Cord Set', 'XL', 'Sets', 1999, 1000, 2, 5, 10, 0, 0, 0],        // fine
    ];
    const r = await startImport(t, t.adminToken, 'opening_stock', 'costed.xlsx', sheetBuffer({ Stock: [head, ...rows] }), undefined, {
      sheet: 'Stock', map: { name: 'Product Name', size: 'Size', category: 'Category', mrp: 'MRP', sellingPrice: 'MRP', baseCost: 'Cost', openingQty: 'Qty', gstRate: 'GST %', discountPercent: 'Discount %', transportCharges: 'Transportation Charges', packingCharges: 'Packing Charges', otherCharges: 'Other Expenses' },
    });
    const prev = await t.api('GET', `/api/v1/imports/${r.id}/preview`, { token: t.adminToken });
    expect(JSON.stringify(prev.body)).toMatch(/GST 7 is not allowed/);
    const c = await t.api('POST', `/api/v1/imports/${r.id}/commit`, { token: t.adminToken, body: {} });
    expect(c.body.done).toBe(true);
    const es: any[] = await StockCostEntry.find({ source: 'IMPORT' }).lean();
    expect(es).toHaveLength(2);
    const m = es.find((e) => e.qty === 1); expect(m.cost).toMatchObject({ discount: 10000, net: 90000, charges: 10000, recoverableGst: 10800, inventoryCost: 100000, landedUnitCost: 100000 });
    expect(m.charges.map((x: any) => x.kind).sort()).toEqual(['other', 'packing', 'transport']);
    await t.api('POST', `/api/v1/imports/${r.id}/rollback`, { token: t.adminToken, body: {} });
    expect(await StockCostEntry.countDocuments({ source: 'IMPORT' })).toBe(0);
  });
});
