import { describe, expect, it } from 'vitest';
import { evaluateOffers, scheduleState, validateOfferShape, type RuleCtx, type RuleLine, type RuleOffer } from './bogoRules';

const offer = (o: Partial<RuleOffer> & Record<string, unknown> = {}): RuleOffer => ({
  id: 'o1', offerId: 'BOGO-000001', name: 'BOGO', buy: { scope: 'variants', variantIds: ['shampoo'], categoryIds: [], brandIds: [], qty: 1, combo: [] },
  free: { mode: 'same', items: [], qty: 1, grant: 'one_of', selection: 'auto' }, minPurchaseAmount: 0, maxSetsPerOrder: 0, maxUsage: 0, maxUsagePerCustomer: 0, totalOfferStock: 0, usedCount: 0, freeIssued: 0,
  allowCoupon: true, allowLoyalty: true, stackWithDiscounts: false, priority: 0, ...o,
});
const line = (variantId: string, qty: number, unitPrice = 20000, extra: Partial<RuleLine> = {}): RuleLine => ({ variantId, qty, unitPrice, lineDiscount: 0, ...extra });
const ctx = (c: Partial<RuleCtx> = {}): RuleCtx => ({ customerUsage: {}, available: { shampoo: 10, conditioner: 10, soap: 10, wash: 10 }, priceOf: (v) => ({ shampoo: 20000, conditioner: 15000, soap: 5000, wash: 30000 } as any)[v] ?? 0, ...c });

describe('BOGO engine', () => {
  it('buy 1 get 1 free (same product): 1 shampoo earns 1 free, 3 earn 3', () => {
    expect(evaluateOffers([offer()], [line('shampoo', 1)], ctx()).applications[0]).toMatchObject({ sets: 1, freeQty: 1, freeValue: 20000, freeLines: [{ variantId: 'shampoo', qty: 1 }] });
    expect(evaluateOffers([offer()], [line('shampoo', 3)], ctx()).applications[0]).toMatchObject({ sets: 3, freeQty: 3 });
  });
  it('buy 2 get 1: one unit is not enough, 5 units give 2 sets', () => {
    const o = offer({ buy: { ...offer().buy, qty: 2 } });
    expect(evaluateOffers([o], [line('shampoo', 1)], ctx()).applications).toHaveLength(0);
    expect(evaluateOffers([o], [line('shampoo', 5)], ctx()).applications[0]).toMatchObject({ sets: 2, freeQty: 2 });
  });
  it('different free product, and it is not given when it is out of stock', () => {
    const o = offer({ free: { mode: 'specific', items: [{ variantId: 'conditioner', qty: 1 }], qty: 1, grant: 'one_of', selection: 'auto' } });
    expect(evaluateOffers([o], [line('shampoo', 1)], ctx()).applications[0]!.freeLines).toEqual([{ variantId: 'conditioner', qty: 1, unitValue: 15000 }]);
    const r = evaluateOffers([o], [line('shampoo', 1)], ctx({ available: { shampoo: 5, conditioner: 0 } }));
    expect(r.applications).toHaveLength(0); expect(r.skipped[0]!.reason).toBe('FREE_PRODUCT_OUT_OF_STOCK');
  });
  it('free stock counts what the customer is buying: last unit cannot be both bought and given', () => {
    const r = evaluateOffers([offer()], [line('shampoo', 1)], ctx({ available: { shampoo: 1 } }));
    expect(r.applications).toHaveLength(0);
    expect(evaluateOffers([offer()], [line('shampoo', 3)], ctx({ available: { shampoo: 5 } })).applications[0]!.sets).toBe(2); // 3 bought, 2 left to give
  });
  it('combination: soap + shampoo gives a body wash; needs both; sets = the scarcer one', () => {
    const o = offer({ offerType: 'combination', buy: { scope: 'variants', variantIds: [], categoryIds: [], brandIds: [], qty: 1, combo: [{ variantId: 'soap', qty: 1 }, { variantId: 'shampoo', qty: 1 }] }, free: { mode: 'specific', items: [{ variantId: 'wash', qty: 1 }], qty: 1, grant: 'one_of', selection: 'auto' } });
    expect(evaluateOffers([o], [line('soap', 1)], ctx()).applications).toHaveLength(0);
    expect(evaluateOffers([o], [line('soap', 3), line('shampoo', 2)], ctx()).applications[0]).toMatchObject({ sets: 2, freeLines: [{ variantId: 'wash', qty: 2 }] });
  });
  it('category: any 2 from the category earn 1 chosen free product; the cheapest goods earn', () => {
    const o = offer({ buy: { scope: 'category', variantIds: [], categoryIds: ['c1'], brandIds: [], qty: 2, combo: [] }, free: { mode: 'specific', items: [{ variantId: 'wash', qty: 1 }], qty: 1, grant: 'one_of', selection: 'auto' } });
    const r = evaluateOffers([o], [line('shampoo', 1, 20000, { categoryId: 'c1' }), line('soap', 1, 5000, { categoryId: 'c1' }), line('x', 1, 100, { categoryId: 'c2' })], ctx());
    expect(r.applications[0]).toMatchObject({ sets: 1, paidValue: 25000 });
  });
  it('group: any 3 get 2 free products (grant all)', () => {
    const o = offer({ free: { mode: 'specific', items: [{ variantId: 'conditioner', qty: 1 }, { variantId: 'wash', qty: 1 }], qty: 1, grant: 'all', selection: 'auto' }, buy: { ...offer().buy, qty: 3 } });
    expect(evaluateOffers([o], [line('shampoo', 3)], ctx()).applications[0]).toMatchObject({ sets: 1, freeQty: 2, freeValue: 45000 });
  });
  it('customer chooses: waits for a choice, then honours only a listed product', () => {
    const o = offer({ free: { mode: 'specific', items: [{ variantId: 'conditioner', qty: 1 }, { variantId: 'wash', qty: 1 }], qty: 1, grant: 'one_of', selection: 'customer' } });
    const r = evaluateOffers([o], [line('shampoo', 1)], ctx()); expect(r.applications).toHaveLength(0); expect(r.pending[0]!.options).toHaveLength(2);
    expect(evaluateOffers([o], [line('shampoo', 1)], ctx({ choices: { o1: 'wash' } })).applications[0]!.freeLines[0]!.variantId).toBe('wash');
    expect(evaluateOffers([o], [line('shampoo', 1)], ctx({ choices: { o1: 'soap' } })).pending).toHaveLength(1); // not a listed product: ignored
  });
  it('limits: total usage, per customer, offer stock, per order', () => {
    expect(evaluateOffers([offer({ maxUsage: 5, usedCount: 4 })], [line('shampoo', 3)], ctx()).applications[0]!.sets).toBe(1);
    expect(evaluateOffers([offer({ maxUsage: 5, usedCount: 5 })], [line('shampoo', 3)], ctx()).skipped[0]!.reason).toBe('USAGE_LIMIT');
    expect(evaluateOffers([offer({ maxUsagePerCustomer: 2 })], [line('shampoo', 5)], ctx({ customerId: 'c', customerUsage: { o1: 1 } })).applications[0]!.sets).toBe(1);
    expect(evaluateOffers([offer({ maxUsagePerCustomer: 2 })], [line('shampoo', 5)], ctx()).skipped[0]!.reason).toBe('CUSTOMER_REQUIRED');
    expect(evaluateOffers([offer({ totalOfferStock: 10, freeIssued: 8 })], [line('shampoo', 5)], ctx()).applications[0]!.freeQty).toBe(2);
    expect(evaluateOffers([offer({ maxSetsPerOrder: 1 })], [line('shampoo', 5)], ctx()).applications[0]!.sets).toBe(1);
  });
  it('minimum purchase amount: fewer sets until the goods earning the offer meet it', () => {
    const o = offer({ minPurchaseAmount: 40000 });
    expect(evaluateOffers([o], [line('shampoo', 1)], ctx()).skipped[0]!.reason).toBe('BELOW_MIN_PURCHASE');
    expect(evaluateOffers([o], [line('shampoo', 3)], ctx()).applications[0]!.sets).toBe(3);
  });
  it('no double discount, and coupon / loyalty rules', () => {
    expect(evaluateOffers([offer()], [line('shampoo', 1, 20000, { lineDiscount: 1000 })], ctx()).applications).toHaveLength(0);
    expect(evaluateOffers([offer({ stackWithDiscounts: true })], [line('shampoo', 1, 20000, { lineDiscount: 1000 })], ctx()).applications).toHaveLength(1);
    expect(evaluateOffers([offer({ allowCoupon: false })], [line('shampoo', 1)], ctx({ hasCoupon: true })).skipped[0]!.reason).toBe('COUPON_CONFLICT');
    expect(evaluateOffers([offer({ allowLoyalty: false })], [line('shampoo', 1)], ctx({ hasLoyaltyRedeem: true })).skipped[0]!.reason).toBe('LOYALTY_CONFLICT');
    expect(evaluateOffers([offer()], [line('shampoo', 1)], ctx({ excluded: ['o1'] })).skipped[0]!.reason).toBe('REMOVED_BY_CASHIER');
  });
  it('the same goods never earn two offers; a higher priority offer goes first', () => {
    const a = offer({ id: 'a', offerId: 'A', priority: 1 }), b = offer({ id: 'b', offerId: 'B', priority: 0 });
    const r = evaluateOffers([b, a], [line('shampoo', 1)], ctx());
    expect(r.applications.map((x) => x.offerId)).toEqual(['a']); expect(r.skipped.map((x) => x.offerId)).toEqual(['b']);
  });
  it('schedule state: draft, scheduled, active, expired, paused', () => {
    const now = new Date('2026-12-10T10:00:00Z'); const day = 86400000;
    expect(scheduleState({ status: 'draft' }, now)).toBe('draft'); expect(scheduleState({ status: 'paused' }, now)).toBe('paused');
    expect(scheduleState({ status: 'active', startAt: new Date(+now + day) }, now)).toBe('scheduled');
    expect(scheduleState({ status: 'active', startAt: new Date(+now - day), endAt: new Date(+now + day) }, now)).toBe('active');
    expect(scheduleState({ status: 'active', endAt: new Date(+now - 1) }, now)).toBe('expired');
  });
  it('named types are checked', () => {
    const o = offer();
    expect(validateOfferShape({ offerType: 'buy_2_get_1', buy: o.buy, free: o.free })).toHaveLength(1);
    expect(validateOfferShape({ offerType: 'bogo_1_1', buy: o.buy, free: o.free })).toEqual([]);
    expect(validateOfferShape({ offerType: 'another_product', buy: o.buy, free: { ...o.free, mode: 'specific' } })[0]).toMatch(/free product/);
  });
});
