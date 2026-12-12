import { z } from 'zod';
import { objectId } from './common';

const money = z.number().int().min(0);
const count = z.number().int().min(0).max(10_000_000);

export const COUPON_KINDS = ['general', 'individual'] as const;
/** flat (fixed amount, paise) and percent are the two discount types offered in the admin. The other two are kept for coupons made before. */
export const COUPON_TYPES = ['flat', 'percent', 'buy_x_get_y', 'first_order'] as const;
export const COUPON_CHANNELS = ['POS', 'ONLINE'] as const;
export const COUPON_STATES = ['active', 'inactive', 'scheduled', 'expired', 'used_up'] as const;
export const COUPON_USAGE_STATUSES = ['reserved', 'redeemed', 'released', 'restored'] as const;

/** A code typed at a counter or a checkout. Checked by the coupon engine; this only bounds its size. */
export const couponCodeInput = z.string().trim().min(1).max(40);
export const couponCodeField = z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,30}$/, 'Use 3 to 30 letters, digits, - or _');

export const couponAssignment = z.object({ customerId: objectId, usageLimit: count.default(0) });

/**
 * Create or edit a coupon. Money is whole paise; a percent is 0 to 100. Leave `code` out and set `autoCode` to have one generated.
 * Older clients that send `stackable` instead of `allowCombination` keep working.
 */
export const couponBody = z.object({
  name: z.string().trim().max(120).default(''), description: z.string().trim().max(500).default(''),
  code: couponCodeField.optional(), autoCode: z.boolean().default(false), codePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{0,10}$/).default(''),
  kind: z.enum(COUPON_KINDS).default('general'),
  type: z.enum(COUPON_TYPES), value: z.number().min(0).default(0),
  maxDiscount: money.nullable().optional(), buyQty: z.number().int().min(0).default(0), getQty: z.number().int().min(0).default(0), firstOrderKind: z.enum(['flat', 'percent']).default('percent'),
  startsAt: z.string().datetime({ offset: true }).nullable().optional(), endsAt: z.string().datetime({ offset: true }).nullable().optional(), minCartValue: money.default(0),
  usageLimitTotal: count.default(0), usageLimitPerCustomer: count.default(0),
  channels: z.array(z.enum(COUPON_CHANNELS)).min(1).default(['POS', 'ONLINE']),
  includeCategoryIds: z.array(objectId).max(200).default([]), excludeCategoryIds: z.array(objectId).max(200).default([]),
  includeBrandIds: z.array(objectId).max(200).default([]), excludeBrandIds: z.array(objectId).max(200).default([]),
  includeVariantIds: z.array(objectId).max(500).default([]), excludeVariantIds: z.array(objectId).max(500).default([]),
  /** Individual coupons: the customers who may use it, each with an optional own limit (0 = the per-customer limit). */
  customers: z.array(couponAssignment).max(2000).default([]),
  allowCombination: z.boolean().optional(), stackable: z.boolean().optional(),
  restoreOnCancel: z.boolean().default(true), restoreOnRefund: z.boolean().default(false),
  active: z.boolean().default(true), version: z.number().int().optional(),
});
export type CouponBody = z.infer<typeof couponBody>;

export const couponListQuery = z.object({
  q: z.string().trim().max(60).optional(), kind: z.enum(COUPON_KINDS).optional(), state: z.enum(COUPON_STATES).optional(), channel: z.enum(COUPON_CHANNELS).optional(),
  page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['createdAt', '-createdAt', 'code', '-code', 'endsAt', '-endsAt']).default('-createdAt'),
});
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const couponUsageQuery = z.object({
  couponId: objectId.optional(), code: z.string().trim().max(40).optional(), customerId: objectId.optional(), q: z.string().trim().max(60).optional(),
  from: ymd.optional(), to: ymd.optional(), channel: z.enum(COUPON_CHANNELS).optional(), status: z.enum(COUPON_USAGE_STATUSES).optional(), kind: z.enum(COUPON_KINDS).optional(),
  page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(25), format: z.enum(['json', 'xlsx', 'pdf']).default('json'),
});
export const couponDashboardQuery = z.object({ from: ymd.optional(), to: ymd.optional() });
