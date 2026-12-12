import { z } from 'zod';
import { idParam, objectId } from '@thunikart/shared';
import { defineRoute } from '../../lib/route';
import { PRICE_DURATIONS, PRICE_MODES } from '../../models/pricing';
import { lookups, searchProducts } from '../bogo/bogo.service';
import * as svc from './pricing.service';
import { processPriceSchedules } from './pricing.scheduler';

const loose = z.any();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const time = z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:mm');
const price = z.number().int().min(1).max(100_000_000);
const page = { page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20) };
const actor = (u: { id: string; name: string }) => ({ id: u.id, name: u.name });
const T = ['Selling price'];

export const createBody = z.object({
  variantIds: z.array(objectId).min(1).max(200),
  mode: z.enum(PRICE_MODES),
  price,
  duration: z.enum(PRICE_DURATIONS).default('custom'),
  startDate: date.nullish(), startTime: time.nullish(), endDate: date.nullish(), endTime: time.nullish(),
  priority: z.number().int().min(0).max(1000).default(0),
  note: z.string().trim().max(300).default(''),
});
const extendBody = z.object({ duration: z.enum(['30m', '1h', '2h', '6h', '12h', '24h', 'custom', 'daily']), endDate: date.nullish(), endTime: time.nullish() });
const settingsBody = z.object({ dailyResetTime: time, timezone: z.string().trim().min(1).max(64), allowOverlapByPriority: z.boolean().default(false) });

export const pricingRoutes = [
  defineRoute({ method: 'GET', path: '/pricing/settings', summary: 'Daily reset time, business time zone, overlap rule', tags: T, permission: 'pricing.view', response: loose, handler: async () => svc.getSettings() }),
  defineRoute({ method: 'PUT', path: '/pricing/settings', summary: 'Change the daily reset time, the business time zone or the overlap rule', tags: T, permission: 'pricing.approve', body: settingsBody, response: loose, errors: [400], handler: async ({ body, audit }) => svc.updateSettings(body, audit) }),
  defineRoute({ method: 'GET', path: '/pricing/lookups', summary: 'Categories and brands for the product search', tags: T, permission: 'pricing.view', response: loose, handler: async () => lookups() }),
  defineRoute({ method: 'GET', path: '/pricing/products', summary: 'Search products by name, barcode, SKU or item code. Price shown is the current selling price.', tags: T, permission: 'pricing.view', query: z.object({ q: z.string().trim().max(60).optional(), categoryId: objectId.optional(), brandId: objectId.optional(), limit: z.coerce.number().int().min(1).max(60).default(30) }), response: loose, handler: async ({ query }) => searchProducts(query) }),
  defineRoute({ method: 'GET', path: '/pricing/dashboard', summary: 'Counts: running, scheduled, ending within the hour, waiting to be recorded, ended today', tags: T, permission: 'pricing.view', response: loose, handler: async () => svc.dashboardCounts() }),
  defineRoute({
    method: 'GET', path: '/pricing/schedules', summary: 'Temporary prices. ?status= open (default: running or waiting), active, scheduled, expired, reset, cancelled or all.', tags: T, permission: 'pricing.view',
    query: z.object({ status: z.enum(['open', 'active', 'scheduled', 'expired', 'reset', 'cancelled', 'all']).default('open'), mode: z.enum(PRICE_MODES).optional(), q: z.string().trim().max(60).optional(), variantId: objectId.optional(), ...page }),
    response: loose, handler: async ({ query }) => svc.listSchedules(query),
  }),
  defineRoute({ method: 'GET', path: '/pricing/schedules/:id', summary: 'One temporary price', tags: T, permission: 'pricing.view', params: idParam, response: loose, errors: [404], handler: async ({ params }) => svc.getSchedule(params.id) }),
  defineRoute({
    method: 'POST', path: '/pricing/schedules', summary: 'Temporary price (fixed duration or custom start and end), daily reset price, or a scheduled price that starts later. For one or many products.', tags: T, permission: 'pricing.create',
    body: createBody, response: loose, status: 201, errors: [400, 409, 422], handler: async ({ user, body, audit }) => svc.createSchedules(actor(user), body, audit),
  }),
  defineRoute({ method: 'POST', path: '/pricing/schedules/:id/extend', summary: 'Extend: by a fixed duration from the current end, to the next daily reset, or to a new end date and time', tags: T, permission: 'pricing.edit', params: idParam, body: extendBody, response: loose, errors: [400, 404, 409, 422], handler: async ({ user, params, body, audit }) => svc.extendSchedule(actor(user), params.id, body, audit) }),
  defineRoute({ method: 'POST', path: '/pricing/schedules/:id/price', summary: 'Change the temporary price', tags: T, permission: 'pricing.edit', params: idParam, body: z.object({ price }), response: loose, errors: [400, 404, 409, 422], handler: async ({ user, params, body, audit }) => svc.changeSchedulePrice(actor(user), params.id, body.price, audit) }),
  defineRoute({ method: 'POST', path: '/pricing/schedules/:id/reset', summary: 'Reset now: the running temporary price ends and the permanent price (or MRP) applies again', tags: T, permission: 'pricing.edit', params: idParam, response: loose, errors: [404, 409, 422], handler: async ({ user, params, audit }) => svc.endSchedule(actor(user), params.id, 'reset_now', audit) }),
  defineRoute({ method: 'POST', path: '/pricing/schedules/:id/cancel', summary: 'Cancel a price that has not started yet', tags: T, permission: 'pricing.edit', params: idParam, response: loose, errors: [404, 409, 422], handler: async ({ user, params, audit }) => svc.endSchedule(actor(user), params.id, 'cancelled', audit) }),
  defineRoute({ method: 'GET', path: '/pricing/variants/:id', summary: 'Prices of one product: MRP, permanent, current (and where it comes from), running and coming temporary prices', tags: T, permission: 'pricing.view', params: idParam, response: loose, errors: [404], handler: async ({ params }) => svc.variantPricing(params.id) }),
  defineRoute({ method: 'PUT', path: '/pricing/variants/:id/permanent', summary: 'Permanent price change (never reset automatically). price: null removes it, so the product sells at MRP.', tags: T, permission: 'pricing.edit', params: idParam, body: z.object({ price: price.nullable() }), response: loose, errors: [400, 404], handler: async ({ user, params, body, audit }) => svc.setPermanentPrice(actor(user), params.id, body.price, audit) }),
  defineRoute({ method: 'GET', path: '/pricing/history', summary: 'Price history: every permanent change, temporary price, activation, extension, change and reset. Filter by product or schedule.', tags: T, permission: 'pricing.view', query: z.object({ variantId: objectId.optional(), scheduleId: objectId.optional(), ...page }), response: loose, handler: async ({ query }) => svc.priceHistory(query) }),
  defineRoute({ method: 'POST', path: '/pricing/run-now', summary: 'Run the price scheduler now (it also runs by itself every 30 seconds)', tags: T, permission: 'pricing.approve', response: loose, handler: async () => processPriceSchedules() }),
];
