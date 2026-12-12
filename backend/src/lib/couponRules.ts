import { divRoundHalfUp } from './money';

/**
 * Coupon rules that need no database: eligibility of the coupon itself (status, dates, channel, limits, minimum order),
 * which lines it covers (products, categories, brands), and the discount. Online checkout and POS billing both reach these
 * through modules/coupons/coupon.engine.ts, so the two channels can never disagree. All money is whole paise.
 */
export type CouponChannel = 'POS' | 'ONLINE';
export type CouponType = 'flat' | 'percent' | 'buy_x_get_y' | 'first_order';

export interface RuleCoupon {
  id: string; code: string; kind: 'general' | 'individual'; type: CouponType; value: number; maxDiscount: number | null;
  buyQty: number; getQty: number; firstOrderKind: 'flat' | 'percent';
  startsAt: Date | null; endsAt: Date | null; minCartValue: number; usageLimitTotal: number; usageLimitPerCustomer: number; usedCount: number;
  channels: CouponChannel[]; active: boolean; allowCombination: boolean;
  includeCategoryIds: string[]; excludeCategoryIds: string[]; includeBrandIds: string[]; excludeBrandIds: string[]; includeVariantIds: string[]; excludeVariantIds: string[];
}
export interface RuleLine { variantId: string; qty: number; unitPrice: number; categoryId: string | null; brandId: string | null; isFree?: boolean }

/** A rule broken. `code` is the API error code; every one starts with COUPON_ so callers can tell coupon errors apart. */
export interface CouponFault { code: string; message: string; status?: 409 | 422 }

const rs = (p: number) => `Rs ${(p / 100).toFixed(2)}`;
const has = (ids: string[], v: string | null) => !!v && ids.includes(v);

/** The coupon as a plain object with string ids. Older rows (made before channels and kinds existed) were online only. */
export function toRuleCoupon(c: any): RuleCoupon {
  const ids = (a: any[] | undefined) => (a ?? []).map((x) => String(x));
  return {
    id: String(c._id), code: c.code, kind: c.kind === 'individual' ? 'individual' : 'general', type: c.type, value: c.value ?? 0, maxDiscount: c.maxDiscount ?? null,
    buyQty: c.buyQty ?? 0, getQty: c.getQty ?? 0, firstOrderKind: c.firstOrderKind ?? 'percent',
    startsAt: c.startsAt ? new Date(c.startsAt) : null, endsAt: c.endsAt ? new Date(c.endsAt) : null, minCartValue: c.minCartValue ?? 0,
    usageLimitTotal: c.usageLimitTotal ?? 0, usageLimitPerCustomer: c.usageLimitPerCustomer ?? 0, usedCount: c.usedCount ?? 0,
    channels: c.channels?.length ? c.channels : ['ONLINE'], active: c.active !== false, allowCombination: !!(c.allowCombination ?? c.stackable),
    includeCategoryIds: ids(c.includeCategoryIds), excludeCategoryIds: ids(c.excludeCategoryIds), includeBrandIds: ids(c.includeBrandIds), excludeBrandIds: ids(c.excludeBrandIds),
    includeVariantIds: ids(c.includeVariantIds), excludeVariantIds: ids(c.excludeVariantIds),
  };
}

/** Where a coupon is in its life right now. */
export function couponState(c: Pick<RuleCoupon, 'active' | 'startsAt' | 'endsAt' | 'usageLimitTotal' | 'usedCount'>, now: Date): 'active' | 'inactive' | 'scheduled' | 'expired' | 'used_up' {
  if (!c.active) return 'inactive';
  if (c.endsAt && c.endsAt < now) return 'expired';
  if (c.startsAt && c.startsAt > now) return 'scheduled';
  if (c.usageLimitTotal && c.usedCount >= c.usageLimitTotal) return 'used_up';
  return 'active';
}

/** Checks that need only the coupon and the moment: status, dates, channel and the total limit. */
export function checkCoupon(c: RuleCoupon, ctx: { channel: CouponChannel; now: Date }): CouponFault | null {
  if (!c.active) return { code: 'COUPON_INACTIVE', message: 'This coupon is not active' };
  if (c.endsAt && c.endsAt < ctx.now) return { code: 'COUPON_EXPIRED', message: 'This coupon has expired' };
  if (c.startsAt && c.startsAt > ctx.now) return { code: 'COUPON_NOT_STARTED', message: 'This coupon cannot be used yet' };
  if (!c.channels.includes(ctx.channel)) return { code: 'COUPON_CHANNEL', message: ctx.channel === 'POS' ? 'This coupon can only be used in the online store' : 'This coupon can only be used at the store counter' };
  if (c.usageLimitTotal && c.usedCount >= c.usageLimitTotal) return { code: 'COUPON_LIMIT_REACHED', message: 'This coupon has been fully used' };
  return null;
}

/** The lines a coupon covers: paid lines only, inside the include lists (when set) and outside the exclude lists. */
export function eligibleLines(c: RuleCoupon, lines: RuleLine[]): RuleLine[] {
  return lines.filter((l) => !l.isFree && l.unitPrice > 0
    && (!c.includeVariantIds.length || c.includeVariantIds.includes(l.variantId)) && !c.excludeVariantIds.includes(l.variantId)
    && (!c.includeCategoryIds.length || has(c.includeCategoryIds, l.categoryId)) && !has(c.excludeCategoryIds, l.categoryId)
    && (!c.includeBrandIds.length || has(c.includeBrandIds, l.brandId)) && !has(c.excludeBrandIds, l.brandId));
}

/**
 * The discount of one coupon on these lines. `subtotal` is the value of all paid goods (the minimum order is measured on it);
 * the discount itself is measured on the covered lines only and never exceeds them.
 */
export function computeDiscount(c: RuleCoupon, lines: RuleLine[], subtotal: number): { discount: number; base: number; fault: CouponFault | null } {
  if (subtotal < c.minCartValue) return { discount: 0, base: 0, fault: { code: 'COUPON_MIN_CART', message: `Add items worth ${rs(c.minCartValue - subtotal)} more to use this coupon (minimum order ${rs(c.minCartValue)})` } };
  const covered = eligibleLines(c, lines);
  const base = covered.reduce((s, l) => s + l.unitPrice * l.qty, 0);
  if (!base) return { discount: 0, base: 0, fault: { code: 'COUPON_NOT_APPLICABLE', message: 'This coupon does not apply to the items in this bill' } };
  const pct = (p: number) => { let x = divRoundHalfUp(base * Math.round(p * 100), 10000); if (c.maxDiscount) x = Math.min(x, c.maxDiscount); return x; };
  let d = 0;
  if (c.type === 'flat') d = Math.min(c.value, base);
  else if (c.type === 'percent') d = pct(c.value);
  else if (c.type === 'first_order') d = c.firstOrderKind === 'flat' ? Math.min(c.value, base) : pct(c.value);
  else {
    // buy X get Y: the cheapest units are the free ones
    const units = covered.flatMap((l) => Array(l.qty).fill(l.unitPrice) as number[]).sort((a, b) => a - b); const g = c.buyQty + c.getQty;
    if (g > 0) d = units.slice(0, Math.floor(units.length / g) * c.getQty).reduce((a, b) => a + b, 0);
    if (c.maxDiscount) d = Math.min(d, c.maxDiscount);
    if (d <= 0) return { discount: 0, base, fault: { code: 'COUPON_NOT_APPLICABLE', message: `Add ${Math.max(0, g - covered.reduce((s, l) => s + l.qty, 0))} more item(s) to get this offer` } };
  }
  if (d <= 0) return { discount: 0, base, fault: { code: 'COUPON_NOT_APPLICABLE', message: 'This coupon gives no discount on this bill' } };
  return { discount: Math.min(d, base), base, fault: null };
}

/** Combination: several coupons on one bill, or a coupon beside a manual discount, only when every coupon involved allows it. */
export function checkCombination(coupons: RuleCoupon[], manualDiscount: number): CouponFault | null {
  if (coupons.length > 1) { const no = coupons.find((c) => !c.allowCombination); if (no) return { code: 'COUPON_COMBINATION', message: `${no.code} cannot be combined with another coupon` }; }
  if (manualDiscount > 0) { const no = coupons.find((c) => !c.allowCombination); if (no) return { code: 'COUPON_COMBINATION', message: `${no.code} cannot be combined with a manual discount. Remove the discount or the coupon.` }; }
  return null;
}

/** Per-customer limit: an assignment's own limit wins over the coupon's. 0 means no limit. */
export const customerLimitOf = (c: Pick<RuleCoupon, 'kind' | 'usageLimitPerCustomer'>, assignment: { usageLimit?: number } | null) =>
  (c.kind === 'individual' && assignment?.usageLimit ? assignment.usageLimit : c.usageLimitPerCustomer) || 0;

/** A readable code: letters and digits without the ones people misread (0/O, 1/I/L). */
export function randomCode(len = 8, prefix = '', rnd: () => number = Math.random): string {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = ''; for (let i = 0; i < len; i++) s += A[Math.floor(rnd() * A.length)];
  return `${prefix}${s}`.slice(0, 30);
}
