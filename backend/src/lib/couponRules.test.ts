import { describe, expect, it } from 'vitest';
import { checkCombination, checkCoupon, computeDiscount, couponState, customerLimitOf, eligibleLines, randomCode, toRuleCoupon, type RuleCoupon, type RuleLine } from './couponRules';

const coupon = (o: Partial<RuleCoupon> = {}): RuleCoupon => ({
  id: 'c1', code: 'SAVE', kind: 'general', type: 'percent', value: 10, maxDiscount: null, buyQty: 0, getQty: 0, firstOrderKind: 'percent',
  startsAt: null, endsAt: null, minCartValue: 0, usageLimitTotal: 0, usageLimitPerCustomer: 0, usedCount: 0, channels: ['POS', 'ONLINE'], active: true, allowCombination: false,
  includeCategoryIds: [], excludeCategoryIds: [], includeBrandIds: [], excludeBrandIds: [], includeVariantIds: [], excludeVariantIds: [], ...o,
});
const line = (variantId: string, qty: number, unitPrice: number, o: Partial<RuleLine> = {}): RuleLine => ({ variantId, qty, unitPrice, categoryId: 'cat-tops', brandId: 'brand-a', ...o });
const now = new Date('2026-12-12T10:00:00Z');

describe('coupon status checks', () => {
  it('inactive, expired, not started, wrong channel and used up are refused with their own codes', () => {
    const ctx = { channel: 'POS' as const, now };
    expect(checkCoupon(coupon({ active: false }), ctx)?.code).toBe('COUPON_INACTIVE');
    expect(checkCoupon(coupon({ endsAt: new Date('2026-12-01') }), ctx)?.code).toBe('COUPON_EXPIRED');
    expect(checkCoupon(coupon({ startsAt: new Date('2027-01-01') }), ctx)?.code).toBe('COUPON_NOT_STARTED');
    expect(checkCoupon(coupon({ channels: ['ONLINE'] }), ctx)?.code).toBe('COUPON_CHANNEL');
    expect(checkCoupon(coupon({ usageLimitTotal: 5, usedCount: 5 }), ctx)?.code).toBe('COUPON_LIMIT_REACHED');
    expect(checkCoupon(coupon({ usageLimitTotal: 5, usedCount: 4 }), ctx)).toBeNull();
  });
  it('state for the admin list', () => {
    expect(couponState(coupon(), now)).toBe('active');
    expect(couponState(coupon({ active: false, endsAt: new Date('2020-01-01') }), now)).toBe('inactive');
    expect(couponState(coupon({ usageLimitTotal: 1, usedCount: 1 }), now)).toBe('used_up');
    expect(couponState(coupon({ startsAt: new Date('2030-01-01') }), now)).toBe('scheduled');
  });
  it('older coupons without channels are online only; stackable maps to allowCombination', () => {
    const r = toRuleCoupon({ _id: 'x', code: 'OLD', type: 'flat', value: 100, stackable: true });
    expect(r.channels).toEqual(['ONLINE']); expect(r.allowCombination).toBe(true); expect(r.kind).toBe('general');
  });
});

describe('discount', () => {
  const lines = [line('tee', 2, 45000), line('dress', 1, 149900, { categoryId: 'cat-dresses' })];
  const sub = 2 * 45000 + 149900;
  it('fixed amount, never more than the covered goods', () => {
    expect(computeDiscount(coupon({ type: 'flat', value: 10000 }), lines, sub).discount).toBe(10000);
    expect(computeDiscount(coupon({ type: 'flat', value: 10000, includeVariantIds: ['tee'] }), [line('tee', 1, 5000)], 5000).discount).toBe(5000);
  });
  it('percentage with the maximum discount cap', () => {
    expect(computeDiscount(coupon({ value: 10 }), lines, sub).discount).toBe(23990);
    expect(computeDiscount(coupon({ value: 50, maxDiscount: 10000 }), lines, sub).discount).toBe(10000);
  });
  it('minimum order value is measured on all paid goods', () => {
    const r = computeDiscount(coupon({ minCartValue: 300000 }), lines, sub); expect(r.fault?.code).toBe('COUPON_MIN_CART'); expect(r.fault?.message).toMatch(/Rs 601\.00 more/);
  });
  it('product and category restrictions decide the base; free lines never count', () => {
    expect(eligibleLines(coupon({ includeCategoryIds: ['cat-dresses'] }), lines).map((l) => l.variantId)).toEqual(['dress']);
    expect(eligibleLines(coupon({ excludeVariantIds: ['dress'] }), lines).map((l) => l.variantId)).toEqual(['tee']);
    expect(computeDiscount(coupon({ value: 10, includeCategoryIds: ['cat-dresses'] }), lines, sub).discount).toBe(14990);
    expect(computeDiscount(coupon({ includeVariantIds: ['kurti'] }), lines, sub).fault?.code).toBe('COUPON_NOT_APPLICABLE');
    expect(eligibleLines(coupon(), [line('tee', 1, 0, { isFree: true })])).toHaveLength(0);
  });
  it('buy X get Y gives the cheapest units', () => {
    expect(computeDiscount(coupon({ type: 'buy_x_get_y', buyQty: 2, getQty: 1 }), [line('tee', 3, 45000)], 135000).discount).toBe(45000);
    expect(computeDiscount(coupon({ type: 'buy_x_get_y', buyQty: 2, getQty: 1 }), [line('tee', 2, 45000)], 90000).fault?.code).toBe('COUPON_NOT_APPLICABLE');
  });
});

describe('combination and limits', () => {
  it('two coupons, or a coupon with a manual discount, only when every coupon allows it', () => {
    expect(checkCombination([coupon()], 0)).toBeNull();
    expect(checkCombination([coupon({ code: 'A', allowCombination: true }), coupon({ code: 'B' })], 0)?.code).toBe('COUPON_COMBINATION');
    expect(checkCombination([coupon({ allowCombination: true }), coupon({ allowCombination: true })], 0)).toBeNull();
    expect(checkCombination([coupon()], 500)?.code).toBe('COUPON_COMBINATION');
    expect(checkCombination([coupon({ allowCombination: true })], 500)).toBeNull();
  });
  it('an individual assignment limit wins over the coupon limit', () => {
    expect(customerLimitOf(coupon({ kind: 'individual', usageLimitPerCustomer: 1 }), { usageLimit: 3 })).toBe(3);
    expect(customerLimitOf(coupon({ kind: 'individual', usageLimitPerCustomer: 1 }), { usageLimit: 0 })).toBe(1);
    expect(customerLimitOf(coupon({ usageLimitPerCustomer: 2 }), { usageLimit: 9 })).toBe(2);
  });
  it('generated codes avoid look-alike characters', () => {
    let i = 0; const code = randomCode(12, 'VIP', () => (i++ % 31) / 31);
    expect(code).toMatch(/^VIP[A-HJKMNP-Z2-9]{12}$/);
  });
});
