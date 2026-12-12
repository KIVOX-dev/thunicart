import { z } from 'zod';
import { idParam, objectId } from '@thunikart/shared';
import { defineRoute } from '../../lib/route';
import { CHARGE_KINDS, GST_RATES } from '../../lib/landedCost';
import * as svc from './costing.service';
import * as bogoSvc from '../bogo/bogo.service';

const loose = z.any();
const paise = z.number().int().min(0);
const gst = z.number().refine((n) => (GST_RATES as readonly number[]).includes(n), 'GST must be 0, 5, 12, 18 or 28');
const charge = z.object({ kind: z.enum(CHARGE_KINDS), amount: paise, note: z.string().trim().max(200).optional() });
const line = z.object({ variantId: objectId, qty: z.number().int().min(1).max(1_000_000), unitPrice: paise, discountPercent: z.number().min(0).max(100).optional(), discountAmount: paise.optional(), gstRate: gst.optional(), gstRecoverable: z.boolean().optional(), charges: z.array(charge).max(20).optional() });
const entry = z.object({
  storeId: objectId, vendorId: objectId.optional(), date: z.string().optional(), allocationMethod: z.enum(['quantity', 'value']).optional(), charges: z.array(charge).max(20).optional(),
  purchaseDiscountPercent: z.number().min(0).max(100).optional(), purchaseDiscountAmount: paise.optional(), notes: z.string().max(500).optional(), lines: z.array(line).min(1).max(500),
});
const range = z.object({ from: z.string().optional(), to: z.string().optional() });

export const costingRoutes = [
  defineRoute({ method: 'GET', path: '/stock/product-search', summary: 'Search products by name, barcode, SKU or code for stock entry', tags: ['Stock'], permission: 'stock.view', query: z.object({ q: z.string().trim().max(60).optional(), categoryId: objectId.optional(), brandId: objectId.optional(), limit: z.coerce.number().int().min(1).max(60).default(30) }), response: loose, handler: async ({ query }) => bogoSvc.searchProducts(query) }),
  defineRoute({ method: 'GET', path: '/stock/lookups', summary: 'Categories and brands for the product search filters', tags: ['Stock'], permission: 'stock.view', response: loose, handler: async () => bogoSvc.lookups() }),
  defineRoute({ method: 'POST', path: '/stock/cost-preview', summary: 'Work out the cost of a stock purchase (GST, discounts, charges and how they are shared) without saving anything', tags: ['Stock'], permission: 'stock.view', body: entry.omit({ storeId: true }), response: loose, handler: async ({ body }) => svc.costPurchase(body as any) }),
  defineRoute({ method: 'POST', path: '/stock/entries', summary: 'Add stock by hand with GST, discounts and miscellaneous charges. Moves stock and sets the weighted average cost.', tags: ['Stock'], permission: 'stock.create', body: entry, response: loose, status: 201, errors: [400, 409], handler: async ({ user, body, audit }) => svc.createEntry(user, body as any, audit) }),
  defineRoute({ method: 'GET', path: '/stock/entries', summary: 'Costed stock entries (manual and Excel import)', tags: ['Stock'], permission: 'stock.view', query: range.extend({ variantId: objectId.optional(), source: z.enum(['MANUAL', 'IMPORT']).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }), response: loose, handler: async ({ query }) => svc.listEntries(query) }),
  defineRoute({ method: 'GET', path: '/stock/entries/:id', summary: 'One costed entry with its edit history', tags: ['Stock'], permission: 'stock.view', params: idParam, response: loose, errors: [404], handler: async ({ params }) => svc.getEntry(params.id) }),
  defineRoute({ method: 'PUT', path: '/stock/entries/:id', summary: 'Edit price, discount, GST or charges of a stock entry. The old values are kept in its history and the item cost is recalculated.', tags: ['Stock'], permission: 'stock.edit', params: idParam, body: z.object({ unitPrice: paise.optional(), discountPercent: z.number().min(0).max(100).optional(), discountAmount: paise.optional(), gstRate: gst.optional(), gstRecoverable: z.boolean().optional(), charges: z.array(charge).max(20).optional(), reason: z.string().trim().min(3).max(300), version: z.number().int().optional() }), response: loose, errors: [400, 404, 409], handler: async ({ user, params, body, audit }) => svc.editEntry(user, params.id, body as any, audit) }),
  defineRoute({ method: 'GET', path: '/stock/gst-cost-report', summary: 'GST cost analysis by GST rate or by item: taxable value, GST, recoverable input GST, charges and the cost that went into stock', tags: ['Stock'], permission: 'stock.view', query: range.extend({ groupBy: z.enum(['gst', 'item']).default('gst') }), response: loose, handler: async ({ query }) => svc.gstCostReport(query) }),
];
