import { defineModel, oid, paise } from './_define';

const money = { ...paise };

/**
 * coupon_customers: one row per coupon and customer.
 * - Individual coupons: the assignment (assigned: true) with the customer's own usage limit (0 = the coupon's per-customer limit).
 * - Both kinds: the customer's running count of uses, moved inside the billing transaction, so the per-customer limit holds
 *   even when the same customer redeems online and at the counter at the same moment.
 */
export const CouponCustomer = defineModel('CouponCustomer', 'coupon_customers', {
  couponId: { ...oid('Coupon', true) }, customerId: { ...oid('Customer', true) },
  assigned: { type: Boolean, default: false }, usageLimit: { type: Number, default: 0 }, usedCount: { type: Number, default: 0 },
  assignedBy: { ...oid('User') },
}, [[{ couponId: 1, customerId: 1 }, { unique: true }], [{ customerId: 1, assigned: 1 }], [{ couponId: 1, assigned: 1 }]]);

export const COUPON_USAGE_STATUS = ['reserved', 'redeemed', 'released', 'restored'] as const;

/**
 * coupon_usage: one row per coupon per order or bill. The history, the report and the source of every count.
 * reserved: an online order is waiting for payment (the use is held). redeemed: the order was confirmed or the bill finalized.
 * released: an unpaid order was abandoned or cancelled. restored: a redeemed use was given back by the coupon's restoration rule.
 */
export const CouponUsage = defineModel('CouponUsage', 'coupon_usage', {
  couponId: { ...oid('Coupon', true) }, code: { type: String, required: true }, couponName: String, kind: String,
  channel: { type: String, enum: ['POS', 'ONLINE'], required: true },
  customerId: { ...oid('Customer') }, customerName: String, customerMobile: String,
  storeId: { ...oid('Store') }, orderId: { ...oid('Order') }, orderNumber: String, billId: { ...oid('SalesBill') }, invoiceNumber: String,
  discount: money, grossAmount: money, orderAmount: money, // grossAmount: goods before the coupon; orderAmount: what the bill or order came to
  status: { type: String, enum: COUPON_USAGE_STATUS, default: 'redeemed' },
  redeemedAt: { type: Date, default: null }, closedAt: { type: Date, default: null }, closeReason: String,
  userId: { ...oid('User') },
}, [
  [{ couponId: 1, status: 1 }], [{ couponId: 1, customerId: 1, status: 1 }], [{ customerId: 1, createdAt: -1 }], [{ billId: 1 }],
  [{ orderNumber: 1 }, { sparse: true }], [{ channel: 1, createdAt: -1 }], [{ status: 1, createdAt: -1 }], [{ createdAt: -1 }],
], { minimize: false });

export const CouponAuditLog = defineModel('CouponAuditLog', 'coupon_audit_logs', {
  couponId: { ...oid('Coupon') }, code: String, action: { type: String, required: true },
  userId: { ...oid('User') }, userName: String, channel: String, docNumber: String,
  before: { type: Object, default: null }, after: { type: Object, default: null }, note: String,
}, [[{ couponId: 1, createdAt: -1 }], [{ action: 1, createdAt: -1 }], [{ createdAt: -1 }]], { minimize: false });
