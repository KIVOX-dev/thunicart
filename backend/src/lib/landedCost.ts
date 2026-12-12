import { divRoundHalfUp } from './money';

/**
 * One cost engine for stock entry, Excel import, stock edit and the reports. All money is whole paise.
 *
 * Per line:  gross = qty x unit price (ex GST); discount comes off gross (a percent OR a fixed amount); net = gross - discount (the taxable value);
 * GST = net x rate. Charges (transport, packing, loading ...) are added to the cost of the goods.
 * Recoverable input GST is a tax asset, NOT part of stock cost. GST that cannot be claimed IS part of stock cost.
 * inventoryCost = net + charges + non recoverable GST. This is what stock valuation and cost of goods sold use.
 */
export const GST_RATES = [0, 5, 12, 18, 28] as const;
export const CHARGE_KINDS = ['transport', 'loading', 'unloading', 'packing', 'handling', 'other'] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];
export type AllocationMethod = 'quantity' | 'value';

export interface CostLineIn { qty: number; unitPrice: number; discountPercent?: number; discountAmount?: number; gstRate?: number; gstRecoverable?: boolean; charges?: number }
export interface CostLine {
  qty: number; gross: number; discount: number; net: number; gstRate: number; gst: number; recoverableGst: number; nonRecoverableGst: number; charges: number;
  totalPurchase: number; inventoryCost: number; landedUnitCost: number; gstInclusiveUnitCost: number;
}

export function validateCostLine(l: CostLineIn): string | null {
  if (!Number.isInteger(l.qty) || l.qty <= 0) return 'Quantity must be a whole number above zero';
  if (!Number.isInteger(l.unitPrice) || l.unitPrice < 0) return 'Price must not be negative';
  if (l.gstRate !== undefined && !(GST_RATES as readonly number[]).includes(l.gstRate)) return 'GST must be 0, 5, 12, 18 or 28 percent';
  const dp = l.discountPercent ?? 0; const da = l.discountAmount ?? 0;
  if (dp < 0 || dp > 100) return 'Discount percent must be between 0 and 100';
  if (da < 0 || !Number.isInteger(da)) return 'Discount amount must not be negative';
  if (dp > 0 && da > 0) return 'Give a discount percent or a discount amount, not both';
  if (da > l.qty * l.unitPrice) return 'Discount is more than the price';
  if ((l.charges ?? 0) < 0 || !Number.isInteger(l.charges ?? 0)) return 'Charges must not be negative';
  return null;
}

export function calcCostLine(l: CostLineIn): CostLine {
  const err = validateCostLine(l); if (err) throw new Error(err);
  const gross = l.qty * l.unitPrice;
  const discount = l.discountAmount ? l.discountAmount : divRoundHalfUp(gross * Math.round((l.discountPercent ?? 0) * 100), 10000);
  const net = gross - discount;
  const rate = l.gstRate ?? 0;
  const gst = divRoundHalfUp(net * Math.round(rate * 100), 10000);
  const recoverable = l.gstRecoverable === false ? 0 : gst; const nonRecoverable = gst - recoverable;
  const charges = l.charges ?? 0;
  const inventoryCost = net + charges + nonRecoverable;
  return { qty: l.qty, gross, discount, net, gstRate: rate, gst, recoverableGst: recoverable, nonRecoverableGst: nonRecoverable, charges, totalPurchase: net + gst + charges, inventoryCost, landedUnitCost: divRoundHalfUp(inventoryCost, l.qty), gstInclusiveUnitCost: divRoundHalfUp(net + gst + charges, l.qty) };
}

/**
 * Split one amount across lines by quantity or by value. The parts always add up to the total exactly:
 * every line gets its rounded-down share and the leftover paise go to the lines with the biggest remainders.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!weights.length) return [];
  if (sum <= 0) { const even = Math.floor(total / weights.length); const out = weights.map(() => even); out[0]! += total - even * weights.length; return out; }
  const raw = weights.map((w) => (total * w) / sum); const floor = raw.map(Math.floor);
  let left = total - floor.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: r - Math.floor(r) })).sort((a, b) => b.f - a.f);
  for (const o of order) { if (left <= 0) break; floor[o.i]! += 1; left--; }
  return floor;
}
export const allocateCharges = (total: number, lines: Array<{ qty: number; net: number }>, method: AllocationMethod) => allocate(total, lines.map((l) => (method === 'quantity' ? l.qty : l.net)));

export interface Charge { kind: ChargeKind; amount: number; note?: string }
export const sumCharges = (c: Charge[] | undefined) => (c ?? []).reduce((a, x) => a + x.amount, 0);
