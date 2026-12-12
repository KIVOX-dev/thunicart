import { describe, expect, it } from 'vitest';
import { allocate, allocateCharges, calcCostLine, validateCostLine } from './landedCost';

describe('landed cost', () => {
  it('the spec example: 1000 + 100 charges = 1100', () => {
    const c = calcCostLine({ qty: 1, unitPrice: 100000, charges: 10000 });
    expect(c.inventoryCost).toBe(110000); expect(c.landedUnitCost).toBe(110000);
  });
  it('the spec discount example: 10% off 1000 + 50 charges = 950', () => {
    const c = calcCostLine({ qty: 1, unitPrice: 100000, discountPercent: 10, charges: 5000 });
    expect(c.discount).toBe(10000); expect(c.net).toBe(90000); expect(c.inventoryCost).toBe(95000);
  });
  it('recoverable GST stays out of stock cost, non recoverable goes in', () => {
    const a = calcCostLine({ qty: 2, unitPrice: 50000, gstRate: 12 });
    expect(a.gst).toBe(12000); expect(a.recoverableGst).toBe(12000); expect(a.inventoryCost).toBe(100000); expect(a.totalPurchase).toBe(112000); expect(a.gstInclusiveUnitCost).toBe(56000);
    const b = calcCostLine({ qty: 2, unitPrice: 50000, gstRate: 12, gstRecoverable: false });
    expect(b.nonRecoverableGst).toBe(12000); expect(b.inventoryCost).toBe(112000); expect(b.landedUnitCost).toBe(56000);
  });
  it('a fixed discount amount, and GST is on the discounted value', () => {
    const c = calcCostLine({ qty: 1, unitPrice: 100000, discountAmount: 20000, gstRate: 18 });
    expect(c.net).toBe(80000); expect(c.gst).toBe(14400);
  });
  it('rejects bad input', () => {
    expect(validateCostLine({ qty: 1, unitPrice: 100, gstRate: 7 })).toMatch(/GST/);
    expect(validateCostLine({ qty: 1, unitPrice: 100, discountPercent: 10, discountAmount: 5 })).toMatch(/not both/);
    expect(validateCostLine({ qty: 1, unitPrice: 100, discountPercent: 120 })).toMatch(/between/);
    expect(validateCostLine({ qty: 0, unitPrice: 100 })).toMatch(/Quantity/);
  });
  it('allocation always adds up exactly', () => {
    expect(allocate(100, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100);
    const q = allocateCharges(1000, [{ qty: 1, net: 9000 }, { qty: 3, net: 1000 }], 'quantity'); expect(q).toEqual([250, 750]);
    const v = allocateCharges(1000, [{ qty: 1, net: 9000 }, { qty: 3, net: 1000 }], 'value'); expect(v).toEqual([900, 100]);
    expect(allocate(7, [0, 0])).toEqual([4, 3]);
  });
});
