import { defineModel, oid, paise } from './_define';

const money = { ...paise };

/** Atomic counters (offer ids). */
export const BogoCounter = defineModel('BogoCounter', 'bogo_counters', { key: { type: String, required: true }, seq: { type: Number, default: 0 } }, [[{ key: 1 }, { unique: true }]]);

export const OFFER_TYPES = ['bogo_1_1', 'buy_2_get_1', 'buy_3_get_1', 'buy_2_get_2', 'buy_x_get_y', 'another_product', 'multi_buy_get_one', 'combination'] as const;

/**
 * One BOGO rule. Product references are VARIANTS (what the POS scans and the cart holds), so one list serves billing, stock and the storefront.
 * Products, free products, conditions and channels are embedded (they are always read together with the offer); usage and free-stock
 * movements are separate collections because they grow without bound.
 */
export const BogoOffer = defineModel('BogoOffer', 'bogo_offers', {
  offerId: { type: String, required: true }, // BOGO-000001
  name: { type: String, required: true }, title: { type: String, default: '' }, description: { type: String, default: '' },
  bannerKey: { type: String, default: '' }, thumbKey: { type: String, default: '' },
  offerType: { type: String, enum: OFFER_TYPES, required: true },
  categoryId: { ...oid('Category') }, // display category
  // ---- bogo_offer_products ----
  buy: {
    scope: { type: String, enum: ['variants', 'category', 'brand'], default: 'variants' },
    variantIds: [{ ...oid('Variant') }], categoryIds: [{ ...oid('Category') }], brandIds: [{ ...oid('Brand') }],
    qty: { type: Number, default: 1 }, // units that earn one free set (pooled over the group)
    combo: [{ variantId: { ...oid('Variant') }, qty: Number, _id: false }], // when set, EVERY listed product must be bought in its quantity
    _id: false,
  },
  free: {
    mode: { type: String, enum: ['same', 'specific'], default: 'same' },
    items: [{ variantId: { ...oid('Variant') }, qty: { type: Number, default: 1 }, _id: false }],
    qty: { type: Number, default: 1 }, // free units per set when mode = same
    grant: { type: String, enum: ['all', 'one_of'], default: 'one_of' },
    selection: { type: String, enum: ['auto', 'customer'], default: 'auto' },
    _id: false,
  },
  // ---- bogo_offer_conditions ----
  minPurchaseAmount: money, // paise, over the qualifying products
  maxSetsPerOrder: { type: Number, default: 0 }, // 0 = no limit
  maxUsage: { type: Number, default: 0 }, // 0 = unlimited; counts sets
  maxUsagePerCustomer: { type: Number, default: 0 },
  totalOfferStock: { type: Number, default: 0 }, // free units this offer may give away in total; 0 = unlimited
  usedCount: { type: Number, default: 0 }, freeIssued: { type: Number, default: 0 },
  allowCoupon: { type: Boolean, default: true }, allowLoyalty: { type: Boolean, default: true }, stackWithDiscounts: { type: Boolean, default: false },
  gstTreatment: { type: String, enum: ['paid_only'], default: 'paid_only' },
  priority: { type: Number, default: 0 }, // higher first when several offers match the same goods
  // ---- bogo_offer_channels ----
  channels: [{ type: String, enum: ['POS', 'ONLINE'] }],
  panel: { type: String, enum: ['main', 'online'], default: 'main' }, // where it was created
  // ---- bogo_offer_customers ----
  customerTarget: { type: String, enum: ['all', 'selected', 'new', 'existing', 'group', 'loyalty', 'first_order'], default: 'all' },
  customerIds: [{ ...oid('Customer') }], customerGroups: [String],
  // ---- schedule ----
  status: { type: String, enum: ['draft', 'active', 'paused', 'inactive'], default: 'draft' },
  startAt: { type: Date, default: null }, endAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
  createdBy: { ...oid('User') }, updatedBy: { ...oid('User') },
}, [
  [{ offerId: 1 }, { unique: true }],
  [{ status: 1, startAt: 1, endAt: 1 }], [{ channels: 1, status: 1 }], [{ 'buy.variantIds': 1 }], [{ 'free.items.variantId': 1 }], [{ deletedAt: 1, createdAt: -1 }],
], { minimize: false });

/** One row per offer per bill or order: the history, the per-customer limit and the source of every application. */
export const BogoUsage = defineModel('BogoUsage', 'bogo_offer_usage', {
  offerId: { ...oid('BogoOffer', true) }, offerCode: String, offerName: String,
  channel: { type: String, enum: ['POS', 'ONLINE'], required: true }, source: { type: String, enum: ['pos', 'online'], required: true },
  customerId: { ...oid('Customer') }, storeId: { ...oid('Store') },
  billId: { ...oid('SalesBill') }, invoiceNumber: String, orderNumber: String,
  sets: { type: Number, required: true }, freeQty: { type: Number, default: 0 },
  paidValue: money, paidCost: money, freeValue: money, freeCost: money, // freeValue: at selling price (the saving); freeCost: what the goods cost us
  freeLines: [{ variantId: { ...oid('Variant') }, itemCode: String, name: String, qty: Number, unitValue: money, unitCost: money, _id: false }],
  status: { type: String, enum: ['applied', 'reversed'], default: 'applied' }, reversedAt: { type: Date, default: null }, reverseReason: String,
}, [[{ offerId: 1, customerId: 1, status: 1 }], [{ billId: 1 }], [{ orderNumber: 1 }, { sparse: true }], [{ createdAt: -1 }], [{ channel: 1, createdAt: -1 }]], { minimize: false });

/** bogo_free_product_movements: every free unit issued (and returned), tied to the offer. The stock itself moves in the ordinary stock ledger (type PROMO_ISSUE). */
export const BogoFreeMovement = defineModel('BogoFreeMovement', 'bogo_free_product_movements', {
  offerId: { ...oid('BogoOffer', true) }, usageId: { ...oid('BogoUsage') }, variantId: { ...oid('Variant', true) }, storeId: { ...oid('Store') },
  qty: { type: Number, required: true }, // + issued, - restored
  unitCost: money, docType: String, docNumber: String, kind: { type: String, enum: ['issue', 'restore'], default: 'issue' },
}, [[{ offerId: 1, createdAt: -1 }], [{ variantId: 1 }], [{ docNumber: 1 }]]);

export const BogoAuditLog = defineModel('BogoAuditLog', 'bogo_offer_audit_logs', {
  offerId: { ...oid('BogoOffer') }, offerCode: String, action: { type: String, required: true }, userId: { ...oid('User') }, userName: String, panel: String,
  before: { type: Object, default: null }, after: { type: Object, default: null }, note: String,
}, [[{ offerId: 1, createdAt: -1 }], [{ createdAt: -1 }]], { minimize: false });
