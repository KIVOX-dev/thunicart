/**
 * The Billing Center calls these: held bills, credit notes, reprint, and returns/exchanges. The answers are in the shapes the
 * screens read; the money and stock work is done by the sales service.
 */
import { z } from 'zod';
import { idParam, listQuery, objectId } from '@thunikart/shared';
import { defineRoute } from '../../lib/route';
import { badRequest, notFound } from '../../lib/errors';
import { calcInvoice } from '../../lib/invoiceCalc';
import { paginate } from '../../lib/list';
import { parseSizes } from '../../lib/sizes';
import { Customer, Item, SalesBill, SalesReturn, Variant } from '../../models';
import { balancesFor, customerDto } from '../parties/parties.service';
import * as svc from './sales.service';

const LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', wallet: 'Wallet', bank_transfer: 'Bank Transfer', credit: 'Adjusted to due', credit_note: 'Credit note', razorpay: 'Online' };
const MODE: Record<string, string> = { Cash: 'cash', UPI: 'upi', Card: 'card', Wallet: 'wallet', 'Bank Transfer': 'bank_transfer' };
const REASONS = { 'Size does not fit': 'size', 'Colour or style not liked': 'other', Defective: 'defect', 'Wrong item given': 'wrong_item', Other: 'other' } as const;
const istDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const sum = (rows: any[], pick: (r: any) => number) => rows.reduce((a, r) => a + pick(r), 0);
const rupees = (paise: number) => String(paise / 100);

/** A held bill, rebuilt as the cart the POS screen keeps, so Resume puts everything back. */
async function heldList() {
  const bills: any[] = await SalesBill.find({ status: 'hold' }).sort({ createdAt: -1 }).limit(100).lean();
  const variants: any[] = await Variant.find({ _id: { $in: bills.flatMap((b) => b.lines.map((l: any) => l.variantId)) } }).lean();
  const vm = new Map(variants.map((v) => [String(v._id), v]));
  const items: any[] = await Item.find({ _id: { $in: variants.map((v) => v.itemId) } }, { name: 1, printName: 1 }).lean();
  const im = new Map(items.map((i) => [String(i._id), i]));
  const ids = bills.filter((b) => b.customerId).map((b) => String(b.customerId));
  const customers: any[] = await Customer.find({ _id: { $in: ids } }).lean();
  const balances = await balancesFor(customers.map((c) => String(c._id)));
  const cm = new Map(customers.map((c) => [String(c._id), customerDto(c, balances)]));
  const discount = (d: any) => (d ? { type: d.type as 'amount' | 'percent', value: d.type === 'amount' ? rupees(d.value) : String(d.value) } : { type: 'amount' as const, value: '' });

  return bills.map((b) => {
    const paid = b.lines.filter((l: any) => !l.isFree);
    const customer = b.customerId ? (cm.get(String(b.customerId)) ?? null) : null;
    const walkIn = !customer && (b.customer?.mobile || (b.customer?.name && b.customer.name !== 'Walk-in Customer')) ? { name: b.customer.name ?? '', mobile: b.customer.mobile ?? '' } : undefined;
    const lines = paid.map((l: any) => {
      const v = vm.get(String(l.variantId)); const item = v ? im.get(String(v.itemId)) : null; const sizes = parseSizes(v?.size);
      const d = discount(l.discountInput);
      return { variantId: String(l.variantId), code: l.itemCode ?? '', name: item?.printName || item?.name || l.description || '', size: l.size ?? '', ...(sizes.multi ? { sizes: sizes.sizes } : {}), color: v?.color ?? '', qty: l.qty, discType: d.type, discValue: d.value };
    });
    const billDiscount = discount(b.billDiscountInput);
    return {
      id: String(b._id), kind: 'hold' as const, name: `at ${new Date(b.createdAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}`,
      customerName: b.customer?.name ?? 'Walk-in Customer', pieces: sum(paid, (l) => l.qty), total: b.grandTotal ?? 0, createdAt: new Date(b.createdAt).toISOString(),
      cart: { ui: { lines, billDiscType: billDiscount.type, billDiscValue: billDiscount.value, customer, ...(walkIn ? { walkIn } : {}) } },
    };
  });
}

/** Credit notes as the list and the "return done" message show them. */
async function creditNotes(returns: any[]) {
  const exchanges: any[] = await SalesBill.find({ _id: { $in: returns.filter((r) => r.exchangeInvoiceId).map((r) => r.exchangeInvoiceId) } }, { invoiceNumber: 1, tenders: 1 }).lean();
  const em = new Map(exchanges.map((e) => [String(e._id), e]));
  return returns.map((r) => {
    const exchange = r.exchangeInvoiceId ? em.get(String(r.exchangeInvoiceId)) : null;
    const refunds: any[] = r.refunds ?? [];
    return {
      id: String(r._id), number: r.creditNoteNumber, invoiceNumber: r.invoiceNumber ?? '', date: istDay(new Date(r.createdAt)),
      reason: r.note || Object.entries(REASONS).find(([, v]) => v === r.reason)?.[0] || 'Other',
      refundMode: [...new Set(refunds.map((x) => LABEL[x.mode] ?? x.mode))].join(' + '), total: r.refundTotal,
      // taking money off an unpaid due hands nothing back to the customer
      refunded: sum(refunds.filter((x) => x.mode !== 'credit'), (x) => x.amount),
      collected: sum((exchange?.tenders ?? []).filter((t: any) => t.mode !== 'credit_note'), (t: any) => t.amount),
      exchangeInvoiceNumber: exchange?.invoiceNumber ?? null,
      lines: (r.lines ?? []).map((l: any) => ({ name: l.description ?? l.itemCode, size: '', qty: l.qty, amount: l.net })),
      customerName: r.customer?.name ?? 'Walk-in Customer',
    };
  });
}

const screenReturn = z.object({
  invoiceId: objectId,
  lines: z.array(z.object({ lineIndex: z.number().int().min(0), qty: z.number().int().min(1) })).min(1),
  exchangeLines: z.array(z.object({ variantId: objectId, qty: z.number().int().min(1) })).default([]),
  payments: z.array(z.object({ mode: z.enum(['Cash', 'UPI', 'Card']), amount: z.number().int().min(0), reference: z.string().trim().max(60).default('') })).max(5).default([]),
  reason: z.enum(Object.keys(REASONS) as [keyof typeof REASONS]).optional(),
  refundMode: z.enum(['Cash', 'UPI', 'Card', 'Wallet', 'Bank Transfer']).default('Cash'),
});
type ScreenReturn = z.infer<typeof screenReturn>;

/** The screen picks lines by position; the service works by item. */
async function returnInput(body: ScreenReturn) {
  const bill: any = await SalesBill.findById(body.invoiceId).lean();
  if (!bill) throw notFound('Invoice');
  const lines = body.lines.map((w, i) => {
    const l = bill.lines[w.lineIndex];
    if (!l) throw badRequest('This item is not on the invoice', [{ path: `lines.${i}.lineIndex`, message: 'Not on the invoice' }]);
    return { variantId: String(l.variantId), qty: w.qty, isFree: !!l.isFree };
  });
  return { bill, lines, reason: REASONS[body.reason ?? 'Other'] };
}

/** What comes back, what the new items cost and who owes the difference. Writes nothing. */
async function returnAmounts(body: ScreenReturn) {
  const { bill, lines, reason } = await returnInput(body);
  if (bill.status !== 'finalized') throw badRequest(`This invoice is ${bill.status}`);
  const returnTotal = sum(await svc.returnLines(bill, { lines, reason }, {}), (l) => l.net);
  let exchangeTotal = 0;
  if (body.exchangeLines.length) {
    const gstOn = bill.gstMode === 'on';
    const plan = await svc.prepareLines(body.exchangeLines, new Date(), gstOn);
    exchangeTotal = calcInvoice(plan.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, lineDiscount: l.lineDiscount, rate: l.rate, hsn: l.hsn })), 0, { gstOn, supply: bill.supply ?? 'intra' }).totals.grandTotal;
  }
  const covered = Math.min(returnTotal, exchangeTotal);
  return { bill, lines, reason, returnTotal, exchangeTotal, refundDue: returnTotal - covered, collectDue: exchangeTotal - covered };
}

const anyObject = z.looseObject({});

export const posScreenRoutes = [
  defineRoute({ method: 'GET', path: '/pos/bills/:id', summary: 'One bill, to view or reprint from the Billing Center', tags: ['POS'], permission: 'pos.view', params: idParam, response: anyObject, errors: [404], handler: async ({ params }) => svc.getBill(params.id) }),

  defineRoute({ method: 'GET', path: '/pos/held', summary: 'Held bills, newest first, each with the cart needed to resume it', tags: ['POS'], permission: 'pos.view', response: z.array(anyObject), handler: async () => heldList() }),
  defineRoute({
    method: 'DELETE', path: '/pos/held/:id', summary: 'Discard a held bill. It never touched stock or money.', tags: ['POS'], permission: 'pos.create', params: idParam, response: anyObject, errors: [404],
    handler: async ({ params, audit }) => {
      const gone: any = await SalesBill.findOneAndDelete({ _id: params.id, status: { $in: ['hold', 'draft'] } }).lean();
      if (!gone) throw notFound('Held bill');
      audit({ entity: 'sales_bill', entityId: params.id, action: 'delete', after: { status: gone.status, grandTotal: gone.grandTotal } });
      return { ok: true as const };
    },
  }),

  defineRoute({
    method: 'GET', path: '/pos/credit-notes', summary: 'Credit notes for the Billing Center, newest first', tags: ['POS'], permission: 'pos.view', query: listQuery, response: anyObject,
    handler: async ({ query }) => {
      const page = await paginate(SalesReturn, {}, query, { createdAt: -1 }, (r) => r);
      return { ...page, items: await creditNotes(page.items) };
    },
  }),

  defineRoute({
    method: 'POST', path: '/pos/returns/preview', summary: 'Return and exchange amounts while the cashier chooses. Writes nothing.', tags: ['POS'], permission: 'sales.create', body: screenReturn, response: anyObject, errors: [400, 404, 422],
    handler: async ({ body }) => {
      const a = await returnAmounts(body);
      const paid = sum(body.payments, (p) => p.amount);
      return { returnTotal: a.returnTotal, exchangeTotal: a.exchangeTotal, refundDue: a.refundDue, collectDue: a.collectDue, exchange: null, payment: { paid, left: Math.max(0, a.collectDue - paid), changeDue: Math.max(0, paid - a.collectDue) } };
    },
  }),
  defineRoute({
    method: 'POST', path: '/pos/returns', summary: 'Return or exchange from the Billing Center: credit note, restock, refund or collect. Idempotency-Key required.', tags: ['POS'], permission: 'sales.create', body: screenReturn.required({ reason: true }), response: anyObject, status: 201, idempotency: 'required', errors: [400, 404, 409, 422],
    handler: async ({ user, body, audit }) => {
      const a = await returnAmounts(body);
      const tenders = body.payments.filter((p) => p.amount > 0).map((p) => ({ mode: MODE[p.mode]!, amount: p.amount, ...(p.reference ? { reference: p.reference } : {}) }));
      // Cash handed over above the difference is change, not a payment.
      let over = sum(tenders, (t) => t.amount) - a.collectDue;
      for (const t of tenders) if (over > 0 && t.mode === 'cash') { const cut = Math.min(over, t.amount); t.amount -= cut; over -= cut; }
      const made = await svc.createReturn(user, {
        invoiceId: body.invoiceId, lines: a.lines, reason: a.reason, note: body.reason, refundTo: body.refundMode === 'Wallet' ? 'wallet' : 'original',
        ...(body.refundMode === 'Wallet' ? {} : { refundMode: MODE[body.refundMode] }),
        ...(body.exchangeLines.length ? { exchange: { lines: body.exchangeLines, tenders: tenders.filter((t) => t.amount > 0) } } : {}),
      }, audit);
      const stored: any = await SalesReturn.findById(made.id).lean();
      return { creditNote: (await creditNotes([stored]))[0]!, exchangeInvoice: made.exchangeInvoiceId ? await svc.getBill(made.exchangeInvoiceId) : null };
    },
  }),
];
