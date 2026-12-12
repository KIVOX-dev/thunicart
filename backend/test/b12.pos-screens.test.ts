import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTest, type TestCtx } from './helpers';
import { api, fixtures, key, type Fx } from './b2.helpers';

let t: TestCtx; let fx: Fx; let h: ReturnType<typeof api>; let cust: any;
beforeAll(async () => {
  t = await setupTest(); fx = await fixtures(t); h = fx.h;
  await h.post('/stock/adjustments', { storeId: fx.shop.id, reason: 'Opening for tests', lines: [{ variantId: fx.tee.id, qty: 50 }] });
  cust = (await h.post('/customers', { accountGroup: 'Retail Walk-in', name: 'Kumar', mobile: '9876501234', stateCode: '33' })).body;
});
afterAll(async () => { await t.close(); });

const draft = async (qty: number, extra: object = {}) => (await h.post('/pos/bills', { storeId: fx.shop.id, lines: [{ variantId: fx.tee.id, qty, unitPrice: 45000 }], ...extra })).body;
const sell = async (qty: number, body: object, extra: object = {}) => (await h.post(`/pos/bills/${(await draft(qty, extra)).id}/finalize`, body)).body;

describe('held bills', () => {
  it('lists a held bill with the cart to resume, then deletes it', async () => {
    const b = await draft(2, { hold: true, customerId: cust.id });
    await draft(1); // a plain draft is not a held bill
    const list = await h.get('/pos/held');
    expect(list.status).toBe(200); expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ id: b.id, kind: 'hold', customerName: 'Kumar', pieces: 2, total: 90000 });
    expect(list.body[0].cart.ui.lines[0]).toMatchObject({ variantId: fx.tee.id, qty: 2, discValue: '' });
    expect(list.body[0].cart.ui.customer.id).toBe(cust.id);
    expect((await h.del(`/pos/held/${b.id}`)).status).toBe(200);
    expect((await h.get('/pos/held')).body).toHaveLength(0);
  });
  it('never deletes a finalized bill', async () => {
    const b = await sell(1, { tenders: [{ mode: 'cash', amount: 45000 }] });
    expect((await h.del(`/pos/held/${b.id}`)).status).toBe(404);
    expect((await h.get(`/pos/bills/${b.id}`)).body.invoiceNumber).toBe(b.invoiceNumber);
  });
});

describe('returns from the billing screen', () => {
  it('previews, returns by line position, and lists the credit note with the chosen refund method', async () => {
    const b = await sell(3, { tenders: [{ mode: 'upi', amount: 135000 }] });
    const body = { invoiceId: b.id, lines: [{ lineIndex: 0, qty: 1 }], exchangeLines: [], payments: [] };
    const pv = await h.post('/pos/returns/preview', body);
    expect(pv.status).toBe(200); expect(pv.body).toMatchObject({ returnTotal: 45000, exchangeTotal: 0, refundDue: 45000, collectDue: 0 });
    const r = await h.post('/pos/returns', { ...body, reason: 'Defective', refundMode: 'Cash' }, { idem: key() });
    expect(r.status).toBe(201);
    expect(r.body.creditNote).toMatchObject({ invoiceNumber: b.invoiceNumber, total: 45000, refunded: 45000, refundMode: 'Cash', reason: 'Defective' });
    const list = await h.get('/pos/credit-notes?page=1&pageSize=20');
    expect(list.status).toBe(200); expect(list.body.items[0].number).toBe(r.body.creditNote.number);
    expect((await h.post('/pos/returns/preview', { ...body, lines: [{ lineIndex: 0, qty: 3 }] })).status).toBe(422);
  });
  it('exchanges for more items and collects only the difference', async () => {
    const b = await sell(1, { tenders: [{ mode: 'cash', amount: 45000 }] });
    const body = { invoiceId: b.id, lines: [{ lineIndex: 0, qty: 1 }], exchangeLines: [{ variantId: fx.tee.id, qty: 2 }], payments: [{ mode: 'Cash', amount: 100000 }] };
    const pv = (await h.post('/pos/returns/preview', body)).body;
    expect(pv.collectDue).toBe(pv.exchangeTotal - 45000);
    const r = await h.post('/pos/returns', { ...body, reason: 'Size does not fit', refundMode: 'Cash' }, { idem: key() });
    expect(r.status).toBe(201);
    expect(r.body.creditNote.collected).toBe(pv.collectDue);
    expect(r.body.exchangeInvoice.invoiceNumber).toBe(r.body.creditNote.exchangeInvoiceNumber);
  });
  it('gives money back for a due that was already paid, instead of only reducing the due', async () => {
    const b = await sell(2, { allowDue: true, tenders: [] }, { customerId: cust.id });
    await h.post('/dues/collect', { customerId: cust.id, payments: [{ mode: 'cash', amount: 90000 }] }, { idem: key() });
    const r = await h.post('/pos/returns', { invoiceId: b.id, lines: [{ lineIndex: 0, qty: 1 }], reason: 'Other', refundMode: 'Cash' }, { idem: key() });
    expect(r.status).toBe(201); expect(r.body.creditNote).toMatchObject({ refunded: 45000, refundMode: 'Cash' });
  });
});

describe('customer history and delete', () => {
  it('lists ledgers, deletes an unused customer and refuses one with bills', async () => {
    const extra = (await h.post('/customers', { accountGroup: 'Retail Walk-in', name: 'Temp', mobile: '9876501999', stateCode: '33' })).body;
    expect((await h.get(`/customers/${extra.id}/ledgers`)).body).toEqual({ loyalty: [], wallet: [] });
    expect((await h.del(`/customers/${extra.id}`)).status).toBe(200);
    const used = await h.del(`/customers/${cust.id}`);
    expect(used.status).toBe(422); expect(used.body.message).toContain('Deactivate');
  });
});
