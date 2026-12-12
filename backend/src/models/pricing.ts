import { defineModel, oid, paise } from './_define';

/**
 * Selling price management: temporary, daily reset and scheduled selling prices.
 *
 * The permanent selling price stays on the Variant (sellingPrice / offerPrice) and MRP is never touched. A temporary price lives here,
 * and while it is scheduled or running a copy of its window sits on Variant.priceWindows so effectivePrice() can apply it, and stop
 * applying it, by the clock alone. The scheduler only tidies up (status, audit, removing the copy); prices never depend on it running.
 */
export const PRICE_MODES = ['temporary', 'daily_reset'] as const;
export const PRICE_DURATIONS = ['30m', '1h', '2h', '6h', '12h', '24h', 'custom', 'daily'] as const;
/** Stored status. A scheduled/active row whose window has passed is shown as expired until the scheduler records it. */
export const PRICE_SCHEDULE_STATUS = ['scheduled', 'active', 'expired', 'reset', 'cancelled'] as const;

export const PriceSchedule = defineModel('PriceSchedule', 'price_schedules', {
  scheduleNo: { type: String, required: true }, // PS-000001
  seq: { type: Number, required: true },
  variantId: { ...oid('Variant', true) },
  itemId: { ...oid('Item') },
  mode: { type: String, enum: PRICE_MODES, required: true },
  duration: { type: String, enum: PRICE_DURATIONS, required: true },
  price: { ...paise },
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true },
  priority: { type: Number, default: 0 },
  status: { type: String, enum: PRICE_SCHEDULE_STATUS, default: 'scheduled' },
  activatedAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  endReason: { type: String, enum: ['expired', 'reset_now', 'cancelled', null], default: null },
  timezone: { type: String, default: 'Asia/Kolkata' },
  note: { type: String, default: '' },
  createdBy: { ...oid('User') }, createdByName: { type: String, default: '' },
  updatedBy: { ...oid('User') }, updatedByName: { type: String, default: '' },
}, [
  [{ scheduleNo: 1 }, { unique: true }],
  [{ status: 1, startAt: 1 }],
  [{ status: 1, endAt: 1 }],
  [{ variantId: 1, status: 1, startAt: 1 }],
  [{ createdAt: -1 }],
]);

export const PRICE_ACTIONS = ['permanent_set', 'permanent_removed', 'temp_created', 'activated', 'expired', 'reset_now', 'cancelled', 'extended', 'price_changed', 'sale_today', 'sale_end'] as const;

/** Append only: every price activation, change, extension and reset. */
export const PriceHistory = defineModel('PriceHistory', 'price_history', {
  variantId: { ...oid('Variant', true) },
  scheduleId: { ...oid('PriceSchedule') },
  scheduleNo: { type: String, default: null },
  action: { type: String, enum: PRICE_ACTIONS, required: true },
  /** user: a person did it; scheduler: on time; catchup: done late, after the server was down; item_form: the item master screen. */
  source: { type: String, enum: ['user', 'scheduler', 'catchup', 'item_form'], required: true },
  mrp: { ...paise, default: null },
  permanentBefore: { ...paise, default: null },
  permanentAfter: { ...paise, default: null },
  tempPrice: { ...paise, default: null },
  effectiveBefore: { ...paise, default: null },
  effectiveAfter: { ...paise, default: null },
  startAt: { type: Date, default: null },
  endAt: { type: Date, default: null },
  detail: { type: Object, default: null },
  userId: { ...oid('User') }, userName: { type: String, default: null },
  at: { type: Date, default: Date.now },
}, [[{ variantId: 1, at: -1 }], [{ scheduleId: 1, at: -1 }], [{ at: -1 }]], { timestamps: false });

export const PriceCounter = defineModel('PriceCounter', 'price_counters', { key: { type: String, required: true }, seq: { type: Number, default: 0 } }, [[{ key: 1 }, { unique: true }]]);

/** A lease so only one server instance runs a background job at a time. */
export const SchedulerLease = defineModel('SchedulerLease', 'scheduler_leases', {
  name: { type: String, required: true },
  owner: { type: String, required: true },
  until: { type: Date, required: true },
}, [[{ name: 1 }, { unique: true }]], { timestamps: false });
