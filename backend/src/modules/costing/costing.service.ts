import mongoose from 'mongoose';
import { StockCostEntry, StockLedger, Store, Variant } from '../../models';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { withTransaction } from '../../lib/transaction';
import { postStock, totalOnHand, weightedAverageCost } from '../../lib/stock';
import { allocate, calcCostLine, sumCharges, validateCostLine, type AllocationMethod, type Charge, type CostLine } from '../../lib/landedCost';
import { divRoundHalfUp } from '../../lib/money';
import type { AuthUser } from '../../middleware/auth';
import type { AuditEntry } from '../../middleware/audit';

type Audit = (e: AuditEntry) => void;
export interface EntryLineIn { variantId: string; qty: number; unitPrice: number; discountPercent?: number; discountAmount?: number; gstRate?: number; gstRecoverable?: boolean; charges?: Charge[] }
export interface EntryIn { storeId: string; vendorId?: string; date?: string; allocationMethod?: AllocationMethod; charges?: Charge[]; purchaseDiscountPercent?: number; purchaseDiscountAmount?: number; notes?: string; lines: EntryLineIn[] }

/**
 * The one calculation for a whole purchase: line discounts first, then the purchase level discount (shared by value),
 * then GST on the discounted value, then purchase level charges (shared by quantity or value) on top of each line's own charges.
 * Pure: used by the preview screen, by manual entry and by the Excel import, so all three give the same numbers.
 */
export function costPurchase(input: Pick<EntryIn, 'allocationMethod' | 'charges' | 'purchaseDiscountPercent' | 'purchaseDiscountAmount' | 'lines'>) {
  const method = input.allocationMethod ?? 'value';
  const lines = input.lines;
  for (const [i, l] of lines.entries()) { const e = validateCostLine({ qty: l.qty, unitPrice: l.unitPrice, discountPercent: l.discountPercent, discountAmount: l.discountAmount, gstRate: l.gstRate, charges: sumCharges(l.charges) }); if (e) throw badRequest(e, [{ path: `lines.${i}`, message: e }]); }
  // each line's own discount as an amount
  const own = lines.map((l) => { const gross = l.qty * l.unitPrice; return l.discountAmount ? l.discountAmount : divRoundHalfUp(gross * Math.round((l.discountPercent ?? 0) * 100), 10000); });
  const afterOwn = lines.map((l, i) => l.qty * l.unitPrice - own[i]!);
  const afterTotal = afterOwn.reduce((a, b) => a + b, 0);
  if ((input.purchaseDiscountPercent ?? 0) > 0 && (input.purchaseDiscountAmount ?? 0) > 0) throw badRequest('Give a purchase discount percent or amount, not both', [{ path: 'purchaseDiscountPercent', message: 'Use one' }]);
  const pd = input.purchaseDiscountAmount ? input.purchaseDiscountAmount : divRoundHalfUp(afterTotal * Math.round((input.purchaseDiscountPercent ?? 0) * 100), 10000);
  if (pd > afterTotal) throw badRequest('Purchase discount is more than the purchase', [{ path: 'purchaseDiscountAmount', message: 'Too high' }]);
  const pdShare = allocate(pd, afterOwn);
  const pooled = sumCharges(input.charges);
  const chShare = pooled ? allocate(pooled, lines.map((l, i) => (method === 'quantity' ? l.qty : afterOwn[i]! - pdShare[i]!))) : lines.map(() => 0);
  const out = lines.map((l, i) => {
    const c = calcCostLine({ qty: l.qty, unitPrice: l.unitPrice, discountAmount: own[i]! + pdShare[i]!, gstRate: l.gstRate, gstRecoverable: l.gstRecoverable, charges: sumCharges(l.charges) + chShare[i]! });
    return { ...c, ownDiscount: own[i]!, purchaseDiscountShare: pdShare[i]!, sharedCharges: chShare[i]! };
  });
  const sum = (k: keyof CostLine) => out.reduce((a, c) => a + (c[k] as number), 0);
  return { lines: out, totals: { gross: sum('gross'), discount: sum('discount'), net: sum('net'), gst: sum('gst'), recoverableGst: sum('recoverableGst'), nonRecoverableGst: sum('nonRecoverableGst'), charges: sum('charges'), totalPurchase: sum('totalPurchase'), inventoryCost: sum('inventoryCost') } };
}

const entryNo = () => `SE-${new mongoose.Types.ObjectId().toHexString().slice(-8).toUpperCase()}`;

/** Add stock by hand with GST, discounts and charges. Stock, the ledger, the cost entry and the item's average cost move in one transaction. */
export async function createEntry(user: AuthUser, input: EntryIn, audit: Audit) {
  const priced = costPurchase(input);
  const out = await withTransaction(async (session) => {
    const store: any = await Store.findById(input.storeId).session(session).lean();
    if (!store?.active) throw badRequest('Store not found', [{ path: 'storeId', message: 'Choose an active store' }]);
    const ids = input.lines.map((l) => l.variantId);
    if (new Set(ids).size !== ids.length) throw badRequest('A variant is listed twice', [{ path: 'lines', message: 'Combine duplicate variants into one line' }]);
    const vs: any[] = await Variant.find({ _id: { $in: ids } }).session(session).lean(); const vm = new Map(vs.map((v) => [String(v._id), v]));
    const date = input.date ? new Date(input.date) : new Date(); const created: any[] = [];
    for (const [i, l] of input.lines.entries()) {
      const v = vm.get(l.variantId); if (!v) throw badRequest('Variant not found', [{ path: `lines.${i}.variantId`, message: 'Choose an existing variant' }]);
      const c = priced.lines[i]!; const no = entryNo();
      const existing = await totalOnHand(l.variantId, session);
      await postStock({ variantId: l.variantId, storeId: input.storeId, type: 'GRN', qty: l.qty, unitCost: c.landedUnitCost, docType: 'STOCK_ENTRY', docNumber: no, userId: user.id, note: 'Manual stock entry', at: date }, session);
      await Variant.updateOne({ _id: l.variantId }, { $set: { baseCost: weightedAverageCost(existing, v.baseCost ?? 0, l.qty, c.landedUnitCost) } }, { session });
      const led: any = await StockLedger.findOne({ docType: 'STOCK_ENTRY', docNumber: no }).session(session).lean();
      const [e]: any[] = await StockCostEntry.create([{ entryNumber: no, source: 'MANUAL', variantId: l.variantId, storeId: input.storeId, vendorId: input.vendorId, ledgerId: led?._id, date, qty: l.qty, unitPrice: l.unitPrice, discountPercent: l.discountPercent ?? 0, discountAmount: l.discountAmount ?? 0, gstRate: l.gstRate ?? 0, gstRecoverable: l.gstRecoverable !== false, charges: [...(l.charges ?? []), ...(input.charges?.length ? [{ kind: 'other', amount: c.sharedCharges, note: 'Share of purchase charges' }] : [])].filter((x) => x.amount > 0), allocationMethod: input.allocationMethod ?? 'value', purchaseDiscountShare: c.purchaseDiscountShare, cost: c, notes: input.notes ?? '', createdBy: user.id }], { session });
      created.push({ id: String(e._id), entryNumber: no, itemCode: v.itemCode, ...c });
    }
    return { entries: created, totals: priced.totals };
  });
  audit({ entity: 'stock_entry', entityId: out.entries.map((e: any) => e.entryNumber).join(','), action: 'create', after: out.totals });
  return out;
}

export interface EntryEdit { unitPrice?: number; discountPercent?: number; discountAmount?: number; gstRate?: number; gstRecoverable?: boolean; charges?: Charge[]; reason: string; version?: number }

/**
 * Edit a costed line: price, discount, GST or charges (add, change or remove). The cost is recalculated, the old values go to the history,
 * and the item's average cost moves by the difference spread over the stock on hand, so valuation stays right after an edit.
 */
export async function editEntry(user: AuthUser, id: string, input: EntryEdit, audit: Audit) {
  const out = await withTransaction(async (session) => {
    const e: any = await StockCostEntry.findById(id).session(session);
    if (!e) throw notFound('Stock entry');
    if (input.version !== undefined && input.version !== e.version) throw conflict('This entry was changed by someone else. Reload and try again.');
    const before = { unitPrice: e.unitPrice, discountPercent: e.discountPercent, discountAmount: e.discountAmount, gstRate: e.gstRate, gstRecoverable: e.gstRecoverable, charges: e.charges.map((c: any) => ({ kind: c.kind, amount: c.amount, note: c.note })), cost: e.cost };
    const dp = input.discountPercent ?? (input.discountAmount !== undefined ? 0 : e.discountPercent); const da = input.discountAmount ?? (input.discountPercent !== undefined ? 0 : e.discountAmount);
    const charges: Charge[] = input.charges ?? before.charges;
    const err = validateCostLine({ qty: e.qty, unitPrice: input.unitPrice ?? e.unitPrice, discountPercent: dp, discountAmount: da, gstRate: input.gstRate ?? e.gstRate, charges: sumCharges(charges) });
    if (err) throw badRequest(err, [{ path: 'body', message: err }]);
    // the purchase level share was folded into the amount when the entry was created, so it stays on top of the line's own discount
    const own = da ? da : divRoundHalfUp(e.qty * (input.unitPrice ?? e.unitPrice) * Math.round(dp * 100), 10000);
    const c = calcCostLine({ qty: e.qty, unitPrice: input.unitPrice ?? e.unitPrice, discountAmount: own + (e.purchaseDiscountShare ?? 0), gstRate: input.gstRate ?? e.gstRate, gstRecoverable: input.gstRecoverable ?? e.gstRecoverable, charges: sumCharges(charges) });
    const old: any = e.cost ?? {};
    const delta = (c.inventoryCost - (old.inventoryCost ?? c.inventoryCost));
    e.set({ unitPrice: input.unitPrice ?? e.unitPrice, discountPercent: dp, discountAmount: da, gstRate: input.gstRate ?? e.gstRate, gstRecoverable: input.gstRecoverable ?? e.gstRecoverable, charges, cost: c });
    e.history.push({ at: new Date(), by: user.id, reason: input.reason, before, after: { unitPrice: e.unitPrice, discountPercent: dp, discountAmount: da, gstRate: e.gstRate, gstRecoverable: e.gstRecoverable, charges, cost: c } });
    await e.save({ session });
    if (e.ledgerId) await StockLedger.updateOne({ _id: e.ledgerId }, { $set: { unitCost: c.landedUnitCost } }, { session });
    if (delta !== 0) {
      const onHand = await totalOnHand(String(e.variantId), session);
      const v: any = await Variant.findById(e.variantId).session(session).lean();
      if (onHand > 0 && v) await Variant.updateOne({ _id: e.variantId }, { $set: { baseCost: Math.max(0, (v.baseCost ?? 0) + divRoundHalfUp(delta * Math.min(e.qty, onHand), onHand * e.qty)) } }, { session });
    }
    return { id, entryNumber: e.entryNumber, cost: c, version: e.version };
  });
  audit({ entity: 'stock_entry', entityId: out.entryNumber, action: 'edit', after: { reason: input.reason, inventoryCost: out.cost.inventoryCost } });
  return out;
}

const dto = (e: any, names?: Map<string, any>) => ({ id: String(e._id), entryNumber: e.entryNumber, source: e.source, date: e.date, variantId: String(e.variantId), itemCode: names?.get(String(e.variantId))?.itemCode ?? '', name: names?.get(String(e.variantId))?.name ?? '', qty: e.qty, unitPrice: e.unitPrice, discountPercent: e.discountPercent, discountAmount: e.discountAmount, gstRate: e.gstRate, gstRecoverable: e.gstRecoverable, charges: e.charges ?? [], cost: e.cost, notes: e.notes, version: e.version, edited: (e.history ?? []).length > 0 });

export async function listEntries(q: { variantId?: string; from?: string; to?: string; source?: string; page?: number; pageSize?: number }) {
  const f: any = {}; if (q.variantId) f.variantId = q.variantId; if (q.source) f.source = q.source;
  if (q.from || q.to) f.date = { ...(q.from ? { $gte: new Date(q.from) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999Z`) } : {}) };
  const page = q.page ?? 1; const size = Math.min(100, q.pageSize ?? 25);
  const [rows, total]: [any[], number] = await Promise.all([StockCostEntry.find(f).sort({ date: -1, _id: -1 }).skip((page - 1) * size).limit(size).lean(), StockCostEntry.countDocuments(f)]);
  const vs: any[] = await Variant.find({ _id: { $in: rows.map((r) => r.variantId) } }).populate('itemId', 'name').lean();
  const names = new Map(vs.map((v) => [String(v._id), { itemCode: v.itemCode, name: v.itemId?.name ?? v.itemCode }]));
  return { items: rows.map((r) => dto(r, names)), total, page, pageSize: size };
}
export async function getEntry(id: string) {
  const e: any = await StockCostEntry.findById(id).lean(); if (!e) throw notFound('Stock entry');
  const v: any = await Variant.findById(e.variantId).populate('itemId', 'name').lean();
  return { ...dto(e, new Map([[String(e.variantId), { itemCode: v?.itemCode, name: v?.itemId?.name }]])), history: (e.history ?? []).map((h: any) => ({ at: h.at, by: h.by ? String(h.by) : null, reason: h.reason, before: h.before, after: h.after })) };
}

/** GST cost analysis, grouped by GST rate or by item. Recoverable input GST is shown apart from the cost that went into stock. */
export async function gstCostReport(q: { from?: string; to?: string; groupBy?: 'gst' | 'item' }) {
  const f: any = {}; if (q.from || q.to) f.date = { ...(q.from ? { $gte: new Date(q.from) } : {}), ...(q.to ? { $lte: new Date(`${q.to}T23:59:59.999Z`) } : {}) };
  const rows: any[] = await StockCostEntry.find(f).lean();
  const by = q.groupBy ?? 'gst'; const m = new Map<string, any>();
  const vs: any[] = by === 'item' ? await Variant.find({ _id: { $in: rows.map((r) => r.variantId) } }).populate('itemId', 'name').lean() : [];
  const nm = new Map(vs.map((v) => [String(v._id), `${v.itemCode} ${v.itemId?.name ?? ''}`.trim()]));
  for (const e of rows) {
    const k = by === 'gst' ? `${e.gstRate}%` : nm.get(String(e.variantId)) ?? String(e.variantId); const c = e.cost ?? {};
    const r = m.get(k) ?? { key: k, qty: 0, gross: 0, discount: 0, taxable: 0, gst: 0, recoverableGst: 0, nonRecoverableGst: 0, charges: 0, totalPurchase: 0, inventoryCost: 0 };
    r.qty += e.qty; r.gross += c.gross ?? 0; r.discount += c.discount ?? 0; r.taxable += c.net ?? 0; r.gst += c.gst ?? 0; r.recoverableGst += c.recoverableGst ?? 0; r.nonRecoverableGst += c.nonRecoverableGst ?? 0; r.charges += c.charges ?? 0; r.totalPurchase += c.totalPurchase ?? 0; r.inventoryCost += c.inventoryCost ?? 0;
    m.set(k, r);
  }
  const items = [...m.values()].sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  const sum = (k: string) => items.reduce((a, r) => a + r[k], 0);
  return { groupBy: by, items, totals: { qty: sum('qty'), gross: sum('gross'), discount: sum('discount'), taxable: sum('taxable'), gst: sum('gst'), recoverableGst: sum('recoverableGst'), nonRecoverableGst: sum('nonRecoverableGst'), charges: sum('charges'), totalPurchase: sum('totalPurchase'), inventoryCost: sum('inventoryCost') } };
}
