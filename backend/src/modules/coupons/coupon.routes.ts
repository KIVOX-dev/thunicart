import { z } from 'zod';
import { couponBody, couponDashboardQuery, couponListQuery, couponUsageQuery, idParam, objectId, patchOf } from '@thunikart/shared';
import { defineRoute } from '../../lib/route';
import { forbidden } from '../../lib/errors';
import { toPdf, toXlsx } from '../../lib/excel/write';
import * as svc from './coupon.service';

const loose = z.any();
const updateBody = patchOf(couponBody);

/**
 * Coupon management (coupons.* permissions). Applying a coupon to a bill or a cart is not here: the POS bill routes and the
 * storefront cart take coupon codes and run them through the shared coupon engine.
 */
export const couponRoutes = [
  defineRoute({ method: 'GET', path: '/coupons', summary: 'Coupons, newest first. ?q= code, name or an assigned customer; ?kind=general|individual; ?state=active|inactive|scheduled|expired|used_up; ?channel=POS|ONLINE', tags: ['Coupons'], permission: 'coupons.view', query: couponListQuery, response: loose, handler: async ({ query }) => svc.listCoupons(query) }),
  defineRoute({ method: 'GET', path: '/coupons/dashboard', summary: 'Coupon counts (total, active, expired, individual, general), redemptions, discount given, online and offline usage', tags: ['Coupons'], permission: 'coupons.view', query: couponDashboardQuery, response: loose, handler: async ({ query }) => svc.dashboard(query) }),
  defineRoute({
    method: 'GET', path: '/coupons/usage', summary: 'Coupon usage history: filter by coupon, customer, dates, channel, status. ?format=xlsx or pdf to download (needs coupons.export).', tags: ['Coupons'], permission: 'coupons.view',
    query: couponUsageQuery, response: z.any(), responseContentType: 'application/json', errors: [403],
    handler: async ({ reply, user, query }) => {
      if (query.format === 'json') return svc.usageReport(query);
      if (!user.isAdmin && !user.permissions.has('coupons.export')) throw forbidden('Exporting the coupon report needs export permission');
      const r = await svc.usageReport(query, true);
      const sheet = { name: 'coupon-usage', columns: svc.USAGE_COLUMNS, rows: r.items, totals: { discount: r.totals.discount, orderAmount: r.totals.orderAmount } };
      const sub = [query.from, query.to].filter(Boolean).join(' to ');
      if (query.format === 'xlsx') reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', 'attachment; filename="coupon-usage.xlsx"').send(toXlsx([sheet]));
      else reply.header('content-type', 'application/pdf').header('content-disposition', 'attachment; filename="coupon-usage.pdf"').send(await toPdf('Coupon usage report', sheet, sub));
      return undefined as any;
    },
  }),
  defineRoute({ method: 'GET', path: '/coupons/lookups', summary: 'Categories and brands for the coupon restrictions', tags: ['Coupons'], permission: 'coupons.view', response: loose, handler: async () => svc.lookups() }),
  defineRoute({ method: 'GET', path: '/coupons/products', summary: 'Search products for coupon restrictions: name, barcode, SKU, item code, category, brand', tags: ['Coupons'], permission: 'coupons.view', query: z.object({ q: z.string().trim().max(60).optional(), categoryId: objectId.optional(), brandId: objectId.optional(), limit: z.coerce.number().int().min(1).max(60).default(30) }), response: loose, handler: async ({ query }) => svc.searchProducts(query) }),
  defineRoute({ method: 'GET', path: '/coupons/customer-search', summary: 'Find customers to assign an individual coupon: name, mobile, customer id or email', tags: ['Coupons'], permission: 'coupons.view', query: z.object({ q: z.string().trim().max(60).default(''), limit: z.coerce.number().int().min(1).max(50).default(20) }), response: loose, handler: async ({ query }) => svc.searchCustomers(query.q, query.limit) }),
  defineRoute({ method: 'POST', path: '/coupons/generate-code', summary: 'A new unused coupon code (letters and digits that are hard to misread)', tags: ['Coupons'], permission: 'coupons.create', body: z.object({ prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{0,10}$/).default(''), length: z.number().int().min(6).max(16).default(8) }), response: z.object({ code: z.string() }), handler: async ({ body }) => ({ code: await svc.generateCode(body.prefix, body.length) }) }),
  defineRoute({ method: 'GET', path: '/coupons/:id', summary: 'One coupon with its customers, products and categories', tags: ['Coupons'], permission: 'coupons.view', params: idParam, response: loose, errors: [404], handler: async ({ params }) => svc.getCoupon(params.id) }),
  defineRoute({ method: 'GET', path: '/coupons/:id/history', summary: 'Audit trail (create, edit, activate, redeem, restore) and every use of a coupon', tags: ['Coupons'], permission: 'coupons.view', params: idParam, response: loose, errors: [404], handler: async ({ params }) => svc.couponHistory(params.id) }),
  defineRoute({ method: 'POST', path: '/coupons', summary: 'Create a coupon: general or individual, fixed or percentage, limits, dates, channels, products and categories. Leave out the code and set autoCode to generate one.', tags: ['Coupons'], permission: 'coupons.create', body: couponBody, response: loose, status: 201, errors: [400, 409], handler: async ({ user, body, audit }) => svc.createCoupon(user, body, audit) }),
  defineRoute({ method: 'PUT', path: '/coupons/:id', summary: 'Edit a coupon. Send only what changes (and its version). A used coupon keeps its code and kind.', tags: ['Coupons'], permission: 'coupons.edit', params: idParam, body: updateBody, response: loose, errors: [400, 404, 409, 422], handler: async ({ user, params, body, audit }) => svc.updateCoupon(user, params.id, body, audit) }),
  defineRoute({ method: 'PATCH', path: '/coupons/:id', summary: 'Same as PUT: change some fields of a coupon', tags: ['Coupons'], permission: 'coupons.edit', params: idParam, body: updateBody, response: loose, errors: [400, 404, 409, 422], handler: async ({ user, params, body, audit }) => svc.updateCoupon(user, params.id, body, audit) }),
  defineRoute({ method: 'POST', path: '/coupons/:id/activate', summary: 'Activate a coupon (not when it has expired)', tags: ['Coupons'], permission: 'coupons.edit', params: idParam, response: loose, errors: [404, 422], handler: async ({ user, params, audit }) => svc.setActive(user, params.id, true, audit) }),
  defineRoute({ method: 'POST', path: '/coupons/:id/deactivate', summary: 'Deactivate a coupon: it stops working online and at the counter at once. History is kept.', tags: ['Coupons'], permission: 'coupons.edit', params: idParam, response: loose, errors: [404], handler: async ({ user, params, audit }) => svc.setActive(user, params.id, false, audit) }),
  defineRoute({ method: 'DELETE', path: '/coupons/:id', summary: 'Delete a coupon that was never used. A used coupon is refused (422 COUPON_HAS_HISTORY): deactivate it instead.', tags: ['Coupons'], permission: 'coupons.delete', params: idParam, response: loose, errors: [404, 422], handler: async ({ user, params, audit }) => svc.deleteCoupon(user, params.id, audit) }),
];
