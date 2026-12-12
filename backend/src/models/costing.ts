import { defineModel, oid, paise } from './_define';

/**
 * How one purchase line was costed: price, discount, GST, charges and the cost that went into stock. One row per stock-in line
 * (manual entry or Excel import). Editing writes a history entry with the values before and after, and the stock cost follows.
 */
export const StockCostEntry = defineModel('StockCostEntry', 'stock_cost_entries', {
  entryNumber: { type: String, required: true },
  source: { type: String, enum: ['MANUAL', 'IMPORT'], required: true },
  variantId: { ...oid('Variant', true) },
  storeId: { ...oid('Store', true) },
  vendorId: { ...oid('Vendor') },
  importBatchId: { ...oid('ImportBatch') },
  ledgerId: { ...oid('StockLedger') },
  date: { type: Date, required: true },
  qty: { type: Number, required: true },
  unitPrice: { ...paise },
  discountPercent: { type: Number, default: 0 },
  discountAmount: { ...paise },
  gstRate: { type: Number, default: 0 },
  gstRecoverable: { type: Boolean, default: true },
  charges: { type: [{ kind: String, amount: { ...paise }, note: { type: String, default: '' }, _id: false }], default: [] },
  allocationMethod: { type: String, enum: ['quantity', 'value'], default: 'value' },
  /** Share of purchase level discount and charges given to this line (already inside discountAmount and charges). */
  purchaseDiscountShare: { ...paise },
  cost: { type: Object, default: {} }, // the engine result: gross, discount, net, gst, recoverableGst, nonRecoverableGst, charges, totalPurchase, inventoryCost, landedUnitCost
  notes: { type: String, default: '' },
  history: { type: [{ at: Date, by: { ...oid('User') }, reason: String, before: Object, after: Object, _id: false }], default: [] },
  createdBy: { ...oid('User') },
}, [[{ entryNumber: 1 }, { unique: true }], [{ variantId: 1, date: -1 }], [{ date: -1 }], [{ importBatchId: 1 }], [{ gstRate: 1, date: -1 }]], { minimize: false });
