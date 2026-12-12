import { z } from 'zod';
import { objectId } from '@thunikart/shared';
import { defineRoute } from '../../lib/route';
import { forbidden, notFound } from '../../lib/errors';
import { toPdf, toXlsx } from '../../lib/excel/write';
import * as svc from './dues.service';

const loose = z.any();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const range = z.object({ from: date.optional(), to: date.optional(), customerId: objectId.optional() });
const idp = z.object({ id: objectId });
const collectBody = z.object({
  customerId: objectId, date: z.string().datetime().optional(), notes: z.string().trim().max(300).optional(),
  payments: z.array(z.object({ mode: z.enum(['cash', 'upi', 'card', 'bank_transfer', 'other']), amount: z.number().int().min(1), reference: z.string().trim().max(60).optional() })).min(1).max(6),
  allocations: z.array(z.object({ invoiceId: objectId, amount: z.number().int().min(1) })).max(100).optional(),
});

export const duesRoutes = [
  defineRoute({ method: 'GET', path: '/dues', summary: 'Customer dues, invoice by invoice: bill, paid, due, status, last payment. Filter by customer, date, status or overdue.', tags: ['Dues'], permission: 'pos.view', query: range.extend({ status: z.enum(['unpaid', 'partial']).optional(), overdue: z.enum(['true', 'false']).transform((v) => v === 'true').optional(), page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(100).default(25) }), response: loose, handler: async ({ query }) => svc.listDues(query) }),
  defineRoute({ method: 'GET', path: '/customers/:id/dues', summary: 'What one customer owes now: previous outstanding and the open invoices (shown at billing)', tags: ['Dues'], permission: 'pos.view', params: idp, response: loose, errors: [404], handler: async ({ params }) => svc.customerDues(params.id) }),
  defineRoute({ method: 'POST', path: '/dues/collect', summary: 'Collect a payment against a customer\'s dues (full or part, one or several modes). Oldest invoice first unless invoices are chosen. Send an Idempotency-Key so a double click never collects twice.', tags: ['Dues'], permission: 'pos.create', body: collectBody, response: loose, status: 201, idempotency: 'required', errors: [400, 404, 422], handler: async ({ user, body, audit }) => svc.collect(user, body as any, audit) }),
  defineRoute({ method: 'GET', path: '/dues/receipts/:id', summary: 'A due payment receipt: customer, invoices cleared, previous outstanding, amount, remaining balance, modes', tags: ['Dues'], permission: 'pos.view', params: idp, response: loose, errors: [404], handler: async ({ params }) => svc.receipt(params.id) }),
  defineRoute({
    method: 'GET', path: '/dues/reports/:kind', summary: `Due reports (${Object.keys(svc.DUE_REPORTS).join(', ')}). ?format=json, xlsx or pdf.`, tags: ['Dues'], permission: 'reports.view', params: z.object({ kind: z.string() }), query: range.extend({ format: z.enum(['json', 'xlsx', 'pdf']).default('json') }), response: loose, responseContentType: 'application/json', errors: [403, 404],
    handler: async ({ reply, user, params, query }) => {
      const def = svc.DUE_REPORTS[params.kind]; if (!def) throw notFound('Report');
      if (query.format !== 'json' && !user.isAdmin && !user.permissions.has('reports.export')) throw forbidden('Exporting reports needs export permission');
      const rep = await def.run(query);
      if (query.format === 'json') return { name: rep.name, title: rep.title, columns: rep.columns, rows: rep.rows, totals: rep.totals ?? null, total: rep.rows.length };
      const sheet = { name: rep.name, columns: rep.columns, rows: rep.rows, totals: rep.totals };
      if (query.format === 'xlsx') reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('content-disposition', `attachment; filename="dues-${rep.name}.xlsx"`).send(toXlsx([sheet]));
      else reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="dues-${rep.name}.pdf"`).send(await toPdf(rep.title, sheet, [query.from, query.to].filter(Boolean).join(' to ')));
      return undefined as any;
    },
  }),
];
