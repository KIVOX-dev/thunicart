import { z } from 'zod';
import { idParam, objectId } from '@thunikart/shared';
import { defineRoute } from '../../lib/route';
import { forbidden, notFound } from '../../lib/errors';
import { toPdf, toXlsx } from '../../lib/excel/write';
import { OFFER_TYPES } from '../../models/bogo';
import * as svc from './bogo.service';
import { BOGO_REPORTS } from './bogo.reports';

const loose = z.any();
const panel = z.enum(['main', 'online']).default('main');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const time = z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm');
const paise = z.number().int().min(0);
const count = z.number().int().min(0).max(1_000_000);

export const offerBody = z.object({
  name: z.string().trim().min(2).max(120), title: z.string().trim().max(160).default(''), description: z.string().trim().max(1000).default(''),
  bannerKey: z.string().trim().max(300).default(''), thumbKey: z.string().trim().max(300).default(''),
  offerType: z.enum(OFFER_TYPES), categoryId: objectId.nullish(),
  buy: z.object({
    scope: z.enum(['variants', 'category', 'brand']).default('variants'), variantIds: z.array(objectId).max(200).default([]), categoryIds: z.array(objectId).max(50).default([]), brandIds: z.array(objectId).max(50).default([]),
    qty: z.number().int().min(1).max(1000).default(1), combo: z.array(z.object({ variantId: objectId, qty: z.number().int().min(1).max(1000) })).max(20).default([]),
  }),
  free: z.object({
    mode: z.enum(['same', 'specific']).default('same'), items: z.array(z.object({ variantId: objectId, qty: z.number().int().min(1).max(1000).default(1) })).max(50).default([]),
    qty: z.number().int().min(1).max(1000).default(1), grant: z.enum(['all', 'one_of']).default('one_of'), selection: z.enum(['auto', 'customer']).default('auto'),
  }),
  minPurchaseAmount: paise.default(0), maxSetsPerOrder: count.default(0), maxUsage: count.default(0), maxUsagePerCustomer: count.default(0), totalOfferStock: count.default(0),
  allowCoupon: z.boolean().default(true), allowLoyalty: z.boolean().default(true), stackWithDiscounts: z.boolean().default(false), priority: z.number().int().min(0).max(1000).default(0),
  channels: z.array(z.enum(['POS', 'ONLINE'])).min(1).default(['POS', 'ONLINE']),
  customerTarget: z.enum(['all', 'selected', 'new', 'existing', 'group', 'loyalty', 'first_order']).default('all'), customerIds: z.array(objectId).max(500).default([]), customerGroups: z.array(z.string().max(60)).max(20).default([]),
  startDate: date.nullish(), startTime: time.nullish(), endDate: date.nullish(), endTime: time.nullish(),
  status: z.enum(['draft', 'active', 'paused', 'inactive']).default('draft'), version: z.number().int().optional(),
});
const offerQuery = z.object({ panel, q: z.string().trim().optional(), state: z.enum(['draft', 'active', 'scheduled', 'expired', 'paused', 'inactive']).optional(), channel: z.enum(['POS', 'ONLINE']).optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) });
const panelQ = z.object({ panel });
const rangeQ = z.object({ panel, from: date.optional(), to: date.optional() });
const reportQ = rangeQ.extend({ format: z.enum(['json', 'xlsx', 'pdf']).default('json') });
const slug = z.object({ id: z.string().trim().min(1).max(40) });
const CART_COOKIE = 'tk_cart';
const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, path: '/', maxAge: 30 * 86400 };

export const bogoRoutes = [
  defineRoute({ method: 'GET', path: '/bogo/lookups', summary: 'Categories and brands for the offer builder filters', tags: ['BOGO'], permission: 'bogo.view', response: loose, handler: async () => svc.lookups() }),
  defineRoute({ method: 'GET', path: '/bogo/products', summary: 'Search products for an offer: name, barcode, SKU or item code, category, brand. Shows image, price and stock.', tags: ['BOGO'], permission: 'bogo.view', query: z.object({ q: z.string().trim().max(60).optional(), categoryId: objectId.optional(), brandId: objectId.optional(), limit: z.coerce.number().int().min(1).max(60).default(30) }), response: loose, handler: async ({ query }) => svc.searchProducts(query) }),
  defineRoute({ method: 'GET', path: '/bogo/offers', summary: 'Offers, newest first. ?panel=online shows the offers that run online. ?state= draft, active, scheduled, expired, paused or inactive.', tags: ['BOGO'], permission: 'bogo.view', query: offerQuery, response: loose, handler: async ({ query }) => svc.listOffers(query.panel, query) }),
  defineRoute({ method: 'GET', path: '/bogo/offers/:id', summary: 'One offer with its products', tags: ['BOGO'], permission: 'bogo.view', params: idParam, query: panelQ, response: loose, errors: [404], handler: async ({ params, query }) => svc.getOffer(query.panel, params.id) }),
  defineRoute({ method: 'POST', path: '/bogo/offers', summary: 'Create an offer (all rules are checked on the server). The offer id is generated.', tags: ['BOGO'], permission: 'bogo.create', query: panelQ, body: offerBody, response: loose, status: 201, errors: [400], handler: async ({ user, query, body, audit }) => svc.createOffer(user, query.panel, body, audit) }),
  defineRoute({ method: 'PUT', path: '/bogo/offers/:id', summary: 'Edit an offer (send its version; a stale edit gets 409)', tags: ['BOGO'], permission: 'bogo.edit', params: idParam, query: panelQ, body: offerBody, response: loose, errors: [400, 403, 404, 409], handler: async ({ user, params, query, body, audit }) => svc.updateOffer(user, query.panel, params.id, body, audit) }),
  defineRoute({ method: 'POST', path: '/bogo/offers/:id/activate', summary: 'Activate: live from its start time until its end time', tags: ['BOGO'], permission: 'bogo.approve', params: idParam, query: panelQ, response: loose, errors: [404, 422], handler: async ({ user, params, query, audit }) => svc.setStatus(user, query.panel, params.id, 'activate', audit) }),
  defineRoute({ method: 'POST', path: '/bogo/offers/:id/deactivate', summary: 'Deactivate an offer', tags: ['BOGO'], permission: 'bogo.edit', params: idParam, query: panelQ, response: loose, errors: [404], handler: async ({ user, params, query, audit }) => svc.setStatus(user, query.panel, params.id, 'deactivate', audit) }),
  defineRoute({ method: 'POST', path: '/bogo/offers/:id/pause', summary: 'Pause an active offer', tags: ['BOGO'], permission: 'bogo.edit', params: idParam, query: panelQ, response: loose, errors: [404, 422], handler: async ({ user, params, query, audit }) => svc.setStatus(user, query.panel, params.id, 'pause', audit) }),
  defineRoute({ method: 'POST', path: '/bogo/offers/:id/resume', summary: 'Resume a paused offer', tags: ['BOGO'], permission: 'bogo.edit', params: idParam, query: panelQ, response: loose, errors: [404, 422], handler: async ({ user, params, query, audit }) => svc.setStatus(user, query.panel, params.id, 'resume', audit) }),
  defineRoute({ method: 'POST', path: '/bogo/offers/:id/duplicate', summary: 'Copy an offer as a new draft', tags: ['BOGO'], permission: 'bogo.create', params: idParam, query: panelQ, response: loose, status: 201, errors: [404], handler: async ({ user, params, query, audit }) => svc.duplicateOffer(user, query.panel, params.id, audit) }),
  defineRoute({ method: 'DELETE', path: '/bogo/offers/:id', summary: 'Delete an offer (history and reports are kept)', tags: ['BOGO'], permission: 'bogo.delete', params: idParam, query: panelQ, response: loose, errors: [403, 404], handler: async ({ user, params, query, audit }) => svc.deleteOffer(user, query.panel, params.id, audit) }),
  defineRoute({ method: 'GET', path: '/bogo/offers/:id/history', summary: 'Audit log, applications and free stock movements of an offer', tags: ['BOGO'], permission: 'bogo.view', params: idParam, query: panelQ, response: loose, errors: [404], handler: async ({ params, query }) => svc.offerHistory(query.panel, params.id) }),
  defineRoute({ method: 'GET', path: '/bogo/offers/:id/analytics', summary: 'Totals, channel split and daily trend of one offer', tags: ['BOGO'], permission: 'bogo.view', params: idParam, query: panelQ, response: loose, errors: [404], handler: async ({ params, query }) => svc.offerAnalytics(query.panel, params.id) }),
  defineRoute({ method: 'GET', path: '/bogo/dashboard', summary: 'Offer counts by state, applications, free products given, savings, offer-wise sales, monthly summary', tags: ['BOGO'], permission: 'bogo.view', query: rangeQ, response: loose, handler: async ({ query }) => svc.dashboard(query.panel, query) }),
  defineRoute({
    method: 'GET', path: '/bogo/reports/:kind', summary: `BOGO reports (${Object.keys(BOGO_REPORTS).join(', ')}). ?format=json, xlsx (Excel) or pdf.`, tags: ['BOGO'], permission: 'bogo.view', params: z.object({ kind: z.string() }), query: reportQ, response: z.any(), responseContentType: 'application/json', errors: [403, 404],
    handler: async ({ reply, user, params, query }) => {
      const def = BOGO_REPORTS[params.kind]; if (!def) throw notFound('Report');
      if (query.format !== 'json' && !user.isAdmin && !user.permissions.has('bogo.export')) throw forbidden('Exporting BOGO reports needs export permission');
      const rep = await def.run({ from: query.from, to: query.to, panel: query.panel });
      if (query.format === 'json') return { name: rep.name, title: rep.title, columns: rep.columns, rows: rep.rows, totals: rep.totals ?? null, total: rep.rows.length };
      const sheet = { name: rep.name, columns: rep.columns, rows: rep.rows, totals: rep.totals };
      const sub = [query.from, query.to].filter(Boolean).join(' to ');
      if (query.format === 'xlsx') reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="bogo-${rep.name}.xlsx"`).send(toXlsx([sheet]));
      else reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="bogo-${rep.name}.pdf"`).send(await toPdf(rep.title, sheet, sub));
      return undefined as any;
    },
  }),
  // ---- storefront ----
  defineRoute({ method: 'GET', path: '/store/bogo', summary: 'Live online BOGO offers as promotional cards (for the home page section and the offers page)', tags: ['Store'], permission: 'customer_optional', query: z.object({ limit: z.coerce.number().int().min(1).max(60).default(24) }), response: loose, handler: async ({ customer, query }) => svc.storeOffers(customer?.id, query.limit) }),
  defineRoute({ method: 'GET', path: '/store/bogo/:id', summary: 'One live offer with its products. :id is the offer id or its BOGO-000001 code.', tags: ['Store'], permission: 'customer_optional', params: slug, response: loose, errors: [404], handler: async ({ customer, params }) => svc.storeOffer(customer?.id, params.id) }),
  defineRoute({ method: 'POST', path: '/store/bogo/:id/add-to-cart', summary: 'Put the qualifying purchase of an offer in the cart. The free product is added by the cart itself.', tags: ['Cart'], permission: 'customer_optional', params: slug, body: z.object({ variantId: objectId.optional() }), response: loose, status: 201, errors: [404, 409, 422],
    handler: async ({ req, reply, customer, params, body }) => { const r = await svc.addOfferToCart(customer?.id, req.cookies[CART_COOKIE], params.id, body.variantId); if (r.cookie) reply.setCookie(CART_COOKIE, r.cookie, cookieOpts); return r.cart; } }),
  defineRoute({ method: 'PUT', path: '/cart/bogo-choice', summary: 'Choose the free product where an offer lets the customer pick', tags: ['Cart'], permission: 'customer_optional', body: z.object({ offerId: objectId, variantId: objectId }), response: loose, errors: [400, 404], handler: async ({ req, customer, body }) => svc.setCartChoice(customer?.id, req.cookies[CART_COOKIE], body.offerId, body.variantId) }),
];
