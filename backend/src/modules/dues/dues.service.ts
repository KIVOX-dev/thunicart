import { Customer, Receipt, SalesBill } from '../../models';
import { badRequest, businessRule, notFound } from '../../lib/errors';
import { withTransaction } from '../../lib/transaction';
import { nextNumber } from '../../lib/numberSeries';
import type { AuthUser } from '../../middleware/auth';
import type { AuditEntry } from '../../middleware/audit';

type Audit = (e: AuditEntry) => void;
type Session = import('mongoose').ClientSession;
const ymd = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : '');
export interface CollectIn { customerId: string; payments: { mode: 'cash' | 'upi' | 'card' | 'bank_transfer' | 'other'; amount: number; reference?: string }[]; allocations?: { invoiceId: string; amount: number }[]; date?: string; notes?: string }

export interface OpenBill { id: string; invoiceNumber: string; date: Date; dueDate: Date | null; total: number; due: number; collected: number; lastPaymentAt: Date | null }

/**
 * What a customer still owes, invoice by invoice. A bill's due is creditDue less what was collected against it.
 * Old receipts that were never tied to an invoice (B2B receipts entered before this feature) are applied to the oldest bills first,
 * so this agrees with the customer outstanding total used elsewhere.
 */
export async function openBills(customerId: string, session?: Session): Promise<OpenBill[]> {
  const bills: any[] = await SalesBill.find({ customerId, status: { $in: ['finalized', 'cancelled'] }, creditDue: { $gt: 0 } }).sort({ finalizedAt: 1 }).session(session ?? null).lean();
  const legacy = ((await Receipt.find({ customerId, $or: [{ allocations: { $exists: false } }, { allocations: { $size: 0 } }] }).session(session ?? null).lean()) as any[]).reduce((a, r) => a + r.amount, 0);
  let spare = legacy; const out: OpenBill[] = [];
  for (const b of bills) {
    let due = Math.max(0, (b.creditDue ?? 0) - (b.duePaid ?? 0));
    const take = Math.min(spare, due); spare -= take; due -= take;
    if (due > 0) out.push({ id: String(b._id), invoiceNumber: b.invoiceNumber, date: b.finalizedAt ?? b.createdAt, dueDate: b.dueDate ?? null, total: b.grandTotal ?? 0, due, collected: (b.grandTotal ?? 0) - (b.creditDue ?? 0) + (b.duePaid ?? 0) + take, lastPaymentAt: b.lastDuePaymentAt ?? null });
  }
  return out;
}
const statusOf = (b: { due: number; collected: number }) => (b.due <= 0 ? 'Paid' : b.collected > 0 ? 'Partial' : 'Unpaid');

export async function customerDues(customerId: string) {
  const c: any = await Customer.findById(customerId).lean(); if (!c) throw notFound('Customer');
  const bills = await openBills(customerId); const now = Date.now();
  return { customerId, customerName: c.name, mobile: c.mobile ?? '', outstanding: bills.reduce((a, b) => a + b.due, 0), overdue: bills.filter((b) => b.dueDate && +b.dueDate < now).reduce((a, b) => a + b.due, 0), creditLimit: c.creditLimit ?? 0, bills: bills.map((b) => ({ ...b, status: statusOf(b), overdue: !!b.dueDate && +b.dueDate < now })), currency: 'INR' as const };
}

/** Collect money against a customer's dues, in one or several payment modes, oldest invoice first unless invoices are chosen. */
export async function collect(user: AuthUser, input: CollectIn, audit: Audit) {
  const total = input.payments.reduce((a, p) => a + p.amount, 0);
  if (total <= 0) throw badRequest('Enter an amount to collect', [{ path: 'payments', message: 'Amount must be above zero' }]);
  const out = await withTransaction(async (session) => {
    const c: any = await Customer.findById(input.customerId).session(session).lean(); if (!c) throw notFound('Customer');
    const bills = await openBills(input.customerId, session); const prev = bills.reduce((a, b) => a + b.due, 0);
    if (total > prev) throw businessRule(`The customer owes ${(prev / 100).toFixed(2)}. You cannot collect more than that.`, 'OVER_COLLECTION', [{ path: 'payments', message: 'More than the amount due' }]);
    const plan: { id: string; number: string; amount: number }[] = [];
    if (input.allocations?.length) {
      if (input.allocations.reduce((a, x) => a + x.amount, 0) !== total) throw badRequest('The invoices chosen must add up to the amount collected', [{ path: 'allocations', message: 'Does not match the amount' }]);
      for (const x of input.allocations) {
        const b = bills.find((y) => y.id === x.invoiceId);
        if (!b) throw badRequest('That invoice has nothing due', [{ path: 'allocations', message: 'Not due' }]);
        if (x.amount > b.due) throw businessRule(`Invoice ${b.invoiceNumber} has only ${(b.due / 100).toFixed(2)} due`, 'OVER_COLLECTION');
        plan.push({ id: b.id, number: b.invoiceNumber, amount: x.amount });
      }
    } else { let left = total; for (const b of bills) { if (left <= 0) break; const t = Math.min(left, b.due); plan.push({ id: b.id, number: b.invoiceNumber, amount: t }); left -= t; } }
    const date = input.date ? new Date(input.date) : new Date();
    for (const p of plan) {
      // guarded: an invoice can never be collected beyond what was left to pay, even with two collections at the same moment
      const r = await SalesBill.updateOne({ _id: p.id, $expr: { $lte: [{ $add: [{ $ifNull: ['$duePaid', 0] }, p.amount] }, '$creditDue'] } }, { $inc: { duePaid: p.amount, version: 1 }, $set: { lastDuePaymentAt: date } }, { session });
      if (r.modifiedCount !== 1) throw businessRule(`Invoice ${p.number} was just updated. Reload and try again.`, 'DUE_CHANGED');
    }
    const modes = new Set(input.payments.map((p) => p.mode)); const first = input.payments[0]!.mode;
    const mode = modes.size > 1 ? 'mixed' : first === 'bank_transfer' ? 'bank' : first;
    const [r]: any[] = await Receipt.create([{ receiptNumber: await nextNumber('RCT', { date, session }), customerId: input.customerId, date, mode, amount: total, reference: input.payments.map((p) => p.reference).filter(Boolean).join(', '), notes: input.notes ?? '', kind: 'due_collection', payments: input.payments.map((p) => ({ mode: p.mode, amount: p.amount, reference: p.reference ?? '' })), allocations: plan.map((p) => ({ invoiceId: p.id, invoiceNumber: p.number, amount: p.amount })), previousOutstanding: prev, remainingOutstanding: prev - total, createdBy: user.id }], { session });
    return { id: String(r._id), receiptNumber: r.receiptNumber, customerId: input.customerId, customerName: c.name, amount: total, previousOutstanding: prev, remainingOutstanding: prev - total, allocations: r.allocations, payments: r.payments };
  });
  audit({ entity: 'due_collection', entityId: out.receiptNumber, action: 'collect', after: { customerId: input.customerId, amount: out.amount, remaining: out.remainingOutstanding } });
  return out;
}

export async function receipt(id: string) {
  const r: any = await Receipt.findById(id).lean(); if (!r) throw notFound('Receipt');
  const c: any = await Customer.findById(r.customerId).lean();
  return { id: String(r._id), receiptNumber: r.receiptNumber, date: r.date, customer: { id: String(r.customerId), name: c?.name ?? '', mobile: c?.mobile ?? '', address: c?.address ?? '', gstin: c?.gstin ?? '' }, payments: r.payments?.length ? r.payments : [{ mode: r.mode, amount: r.amount, reference: r.reference }], allocations: r.allocations ?? [], amount: r.amount, previousOutstanding: r.previousOutstanding ?? null, remainingOutstanding: r.remainingOutstanding ?? null, notes: r.notes ?? '', currency: 'INR' as const };
}

interface Q { customerId?: string; from?: string; to?: string; status?: string; overdue?: boolean; page?: number; pageSize?: number }
async function allDueRows(q: Q) {
  const ids: string[] = q.customerId ? [q.customerId] : ((await SalesBill.distinct('customerId', { creditDue: { $gt: 0 }, status: { $in: ['finalized', 'cancelled'] } })) as unknown[]).map(String);
  const names = new Map(((await Customer.find({ _id: { $in: ids } }, { name: 1, mobile: 1 }).lean()) as any[]).map((c) => [String(c._id), c])); const now = Date.now(); const rows: any[] = [];
  for (const id of ids) for (const b of await openBills(id)) {
    const date = ymd(b.date);
    if ((q.from && date < q.from) || (q.to && date > q.to)) continue;
    const overdue = !!b.dueDate && +b.dueDate < now; if (q.overdue && !overdue) continue;
    const status = statusOf(b); if (q.status && status.toLowerCase() !== q.status) continue;
    rows.push({ customerId: id, customer: names.get(id)?.name ?? '', mobile: names.get(id)?.mobile ?? '', invoiceId: b.id, invoiceNumber: b.invoiceNumber, billDate: date, dueDate: ymd(b.dueDate), total: b.total, paid: b.total - b.due, due: b.due, status, overdue, lastPayment: ymd(b.lastPaymentAt) });
  }
  return rows.sort((a, b) => a.billDate.localeCompare(b.billDate));
}
export async function listDues(q: Q) {
  const rows = await allDueRows(q); const page = q.page ?? 1; const size = Math.min(100, q.pageSize ?? 25);
  return { items: rows.slice((page - 1) * size, page * size), total: rows.length, page, pageSize: size, totals: { due: rows.reduce((a, r) => a + r.due, 0), invoices: rows.length, overdue: rows.filter((r) => r.overdue).reduce((a, r) => a + r.due, 0) } };
}

const money = (k: string, l: string) => ({ key: k, label: l, type: 'paise' as const });
const dateRange = (q: Q, field: string) => (q.from || q.to ? { [field]: { ...(q.from ? { $gte: new Date(q.from) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999Z`) } : {}) } } : {});
const sum = (rows: any[], k: string) => rows.reduce((a, r) => a + r[k], 0);
type Rep = { name: string; title: string; columns: any[]; rows: any[]; totals?: Record<string, unknown> };
export const DUE_REPORTS: Record<string, { title: string; run: (q: Q) => Promise<Rep> }> = {
  'daily-due': { title: 'Daily due', run: async (q) => {
    const bills: any[] = await SalesBill.find({ status: 'finalized', creditDue: { $gt: 0 }, ...dateRange(q, 'finalizedAt') }).lean();
    const m = new Map<string, any>();
    for (const b of bills) { const k = ymd(b.finalizedAt); const r = m.get(k) ?? { date: k, bills: 0, billed: 0, received: 0, due: 0 }; r.bills++; r.billed += b.grandTotal; r.due += b.creditDue; r.received += b.grandTotal - b.creditDue; m.set(k, r); }
    const rows = [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
    return { name: 'daily-due', title: 'Daily due report', columns: [{ key: 'date', label: 'Date' }, { key: 'bills', label: 'Bills with a due', type: 'int' }, money('billed', 'Billed'), money('received', 'Received at billing'), money('due', 'Left due')], rows, totals: { bills: sum(rows, 'bills'), billed: sum(rows, 'billed'), received: sum(rows, 'received'), due: sum(rows, 'due') } };
  } },
  'customer-outstanding': { title: 'Customer outstanding', run: async (q) => {
    const by = new Map<string, any>();
    for (const r of await allDueRows(q)) { const x = by.get(r.customerId) ?? { customer: r.customer, mobile: r.mobile, invoices: 0, total: 0, paid: 0, due: 0, overdue: 0 }; x.invoices++; x.total += r.total; x.paid += r.paid; x.due += r.due; if (r.overdue) x.overdue += r.due; by.set(r.customerId, x); }
    const rows = [...by.values()].sort((a, b) => b.due - a.due);
    return { name: 'customer-outstanding', title: 'Customer outstanding report', columns: [{ key: 'customer', label: 'Customer' }, { key: 'mobile', label: 'Mobile' }, { key: 'invoices', label: 'Open invoices', type: 'int' }, money('total', 'Billed'), money('paid', 'Paid'), money('due', 'Outstanding'), money('overdue', 'Overdue')], rows, totals: { due: sum(rows, 'due'), overdue: sum(rows, 'overdue') } };
  } },
  'overdue': { title: 'Overdue', run: async (q) => {
    const rows = await allDueRows({ ...q, overdue: true });
    return { name: 'overdue', title: 'Overdue report', columns: [{ key: 'customer', label: 'Customer' }, { key: 'invoiceNumber', label: 'Invoice' }, { key: 'billDate', label: 'Bill date' }, { key: 'dueDate', label: 'Due date' }, money('total', 'Total'), money('due', 'Overdue amount')], rows, totals: { due: sum(rows, 'due') } };
  } },
  'collections': { title: 'Payment collection', run: async (q) => {
    const rs: any[] = await Receipt.find({ kind: 'due_collection', ...dateRange(q, 'date'), ...(q.customerId ? { customerId: q.customerId } : {}) }).sort({ date: 1 }).lean();
    const names = new Map(((await Customer.find({ _id: { $in: rs.map((r) => r.customerId) } }, { name: 1 }).lean()) as any[]).map((c) => [String(c._id), c.name]));
    const rows = rs.map((r) => ({ date: ymd(r.date), receipt: r.receiptNumber, customer: names.get(String(r.customerId)) ?? '', invoices: (r.allocations ?? []).map((a: any) => a.invoiceNumber).join(', '), mode: r.mode, amount: r.amount, remaining: r.remainingOutstanding ?? 0 }));
    return { name: 'collections', title: 'Payment collection report', columns: [{ key: 'date', label: 'Date' }, { key: 'receipt', label: 'Receipt' }, { key: 'customer', label: 'Customer' }, { key: 'invoices', label: 'Invoices' }, { key: 'mode', label: 'Mode' }, money('amount', 'Collected'), money('remaining', 'Balance after')], rows, totals: { amount: sum(rows, 'amount') } };
  } },
  'partial-payments': { title: 'Partial payments', run: async (q) => {
    const bills: any[] = await SalesBill.find({ status: 'finalized', creditDue: { $gt: 0 }, ...dateRange(q, 'finalizedAt') }).lean();
    const rows = bills.filter((b) => b.grandTotal - b.creditDue > 0).map((b) => ({ date: ymd(b.finalizedAt), invoiceNumber: b.invoiceNumber, customer: b.customer?.name ?? '', total: b.grandTotal, paidAtBilling: b.grandTotal - b.creditDue, collectedLater: b.duePaid ?? 0, due: Math.max(0, b.creditDue - (b.duePaid ?? 0)) }));
    return { name: 'partial-payments', title: 'Partial payment report', columns: [{ key: 'date', label: 'Date' }, { key: 'invoiceNumber', label: 'Invoice' }, { key: 'customer', label: 'Customer' }, money('total', 'Total'), money('paidAtBilling', 'Paid at billing'), money('collectedLater', 'Collected later'), money('due', 'Still due')], rows, totals: { due: sum(rows, 'due') } };
  } },
};
