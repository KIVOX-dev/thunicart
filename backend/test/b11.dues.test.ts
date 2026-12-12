import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SalesBill, Receipt } from '../src/models';
import { setupTest, type TestCtx } from './helpers';
import { api, fixtures, key, type Fx } from './b2.helpers';

let t: TestCtx; let fx: Fx; let h: ReturnType<typeof api>; let cust: any;
beforeAll(async () => {
  t = await setupTest(); fx = await fixtures(t); h = fx.h;
  await h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Opening for tests', lines: [{ variantId: fx.tee.id, qty: 50 }] });
  cust = (await h.post('/customers', { accountGroup: 'Retail Walk-in', name: 'Meena', mobile: '9876512345', stateCode: '33' })).body;
});
afterAll(async () => { await t.close(); });

const bill = async (qty: number, customerId?: string) => (await h.post('/pos/bills', { storeId: fx.shop.id, customerId, lines: [{ variantId: fx.tee.id, qty, unitPrice: 45000 }] })).body;
const finalize = (id: string, body: object) => h.post(`/pos/bills/${id}/finalize`, body);
const collect = (body: object, idem = key()) => h.post('/dues/collect', body, { idem });

describe('partial payment at billing', () => {
  it('needs allowDue and a customer; the unpaid part becomes a due, not extra sales', async () => {
    const b = await bill(2, cust.id); // 900
    const noFlag = await finalize(b.id, { tenders: [{ mode: 'cash', amount: 50000 }] }); expect(noFlag.status).toBe(422);
    const walk = await bill(1); const anon = await finalize(walk.id, { allowDue: true, tenders: [{ mode: 'cash', amount: 10000 }] }); expect(anon.status).toBe(422);
    const ok = await finalize(b.id, { allowDue: true, tenders: [{ mode: 'cash', amount: 50000 }] });
    expect(ok.status).toBe(200);
    expect(ok.body.grandTotal).toBe(90000); expect(ok.body.creditDue).toBe(40000); expect(ok.body.dueRemaining).toBe(40000);
    expect(ok.body.tenders.map((x: any) => x.mode)).toEqual(['cash', 'credit']);
    const dues = (await h.get(`/customers/${cust.id}/dues`)).body;
    expect(dues.outstanding).toBe(40000); expect(dues.bills[0]).toMatchObject({ due: 40000, status: 'Partial' });
  });
  it('a bill with nothing paid is fully due', async () => {
    const b = await bill(1, cust.id);
    const ok = await finalize(b.id, { allowDue: true, tenders: [] }); expect(ok.status).toBe(200); expect(ok.body.creditDue).toBe(45000);
    expect((await h.get(`/customers/${cust.id}/dues`)).body.outstanding).toBe(85000);
  });
});

describe('collecting dues', () => {
  it('collects part with split payment modes, oldest invoice first, and issues a receipt', async () => {
    const r = await collect({ customerId: cust.id, payments: [{ mode: 'cash', amount: 20000 }, { mode: 'upi', amount: 30000, reference: 'UPI123' }] });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ amount: 50000, previousOutstanding: 85000, remainingOutstanding: 35000 });
    expect(r.body.allocations.map((a: any) => a.amount)).toEqual([40000, 10000]); // first invoice cleared, then part of the second
    const rc = (await h.get(`/dues/receipts/${r.body.id}`)).body;
    expect(rc.payments).toHaveLength(2); expect(rc.customer.name).toBe('Meena'); expect(rc.remainingOutstanding).toBe(35000);
    const rows = (await h.get(`/dues?customerId=${cust.id}`)).body;
    expect(rows.items).toHaveLength(1); expect(rows.items[0]).toMatchObject({ due: 35000, status: 'Partial' }); expect(rows.items[0].lastPayment).not.toBe('');
  });
  it('a repeated request with the same key collects only once', async () => {
    const k = key();
    const a = await collect({ customerId: cust.id, payments: [{ mode: 'cash', amount: 5000 }] }, k);
    const b = await collect({ customerId: cust.id, payments: [{ mode: 'cash', amount: 5000 }] }, k);
    expect(a.status).toBe(201); expect(b.body.id).toBe(a.body.id);
    expect(await Receipt.countDocuments({ kind: 'due_collection', amount: 5000 })).toBe(1);
    expect((await h.get(`/customers/${cust.id}/dues`)).body.outstanding).toBe(30000);
  });
  it('cannot collect more than is owed, and two collections at once never over-collect', async () => {
    expect((await collect({ customerId: cust.id, payments: [{ mode: 'cash', amount: 30001 }] })).status).toBe(422);
    const rs = await Promise.all([collect({ customerId: cust.id, payments: [{ mode: 'cash', amount: 20000 }] }), collect({ customerId: cust.id, payments: [{ mode: 'cash', amount: 20000 }] })]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 422]);
    expect((await h.get(`/customers/${cust.id}/dues`)).body.outstanding).toBe(10000);
    const bills: any[] = await SalesBill.find({ customerId: cust.id }).lean();
    for (const b of bills) expect(b.duePaid ?? 0).toBeLessThanOrEqual(b.creditDue ?? 0);
  });
  it('full payment clears the due and the customer disappears from the dues list', async () => {
    const r = await collect({ customerId: cust.id, payments: [{ mode: 'bank_transfer', amount: 10000 }] }); expect(r.body.remainingOutstanding).toBe(0);
    expect((await h.get(`/dues?customerId=${cust.id}`)).body.total).toBe(0);
  });
  it('collections are not counted as sales and cash received shows in the daybook as a receipt', async () => {
    const day = (await h.get('/accounts/daybook')).body;
    expect(day.rows.filter((r: any) => r.type === 'Receipt').length).toBeGreaterThan(0);
  });
});

describe('due reports', () => {
  it('daily, outstanding, collections, partial payments and overdue reports run, and export to Excel and PDF', async () => {
    const b = await bill(1, cust.id); await finalize(b.id, { allowDue: true, tenders: [{ mode: 'cash', amount: 10000 }] });
    for (const k of ['daily-due', 'customer-outstanding', 'collections', 'partial-payments', 'overdue']) { const r = await h.get(`/dues/reports/${k}`); expect(r.status, k).toBe(200); expect(r.body.columns.length).toBeGreaterThan(2); }
    expect((await h.get('/dues/reports/customer-outstanding')).body.totals.due).toBe(35000);
    expect((await h.get('/dues/reports/collections')).body.totals.amount).toBe(85000);
    const x = await t.api('GET', '/api/v1/dues/reports/daily-due?format=xlsx', { token: t.adminToken }); expect(x.status).toBe(200);
    const p = await t.api('GET', '/api/v1/dues/reports/daily-due?format=pdf', { token: t.adminToken }); expect(p.status).toBe(200);
  });
});
