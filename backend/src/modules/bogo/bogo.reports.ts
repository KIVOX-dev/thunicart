import mongoose from 'mongoose';
import { BogoOffer, BogoUsage, Customer } from '../../models';
import type { Col } from '../../lib/excel/write';
import { istInstant, describeVariants } from './bogo.service';

export interface BogoReport { name: string; title: string; columns: Col[]; rows: Record<string, unknown>[]; totals?: Record<string, unknown> }
export interface BogoReportQuery { from?: string; to?: string; panel: 'main' | 'online' }
const TZ = 'Asia/Kolkata';
const oid = (s: any) => new mongoose.Types.ObjectId(String(s));
const sum = (rows: any[], k: string) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

async function match(q: BogoReportQuery, extra: Record<string, unknown> = {}) {
  const m: any = { status: 'applied', ...extra };
  if (q.from || q.to) m.createdAt = { ...(q.from ? { $gte: istInstant(q.from, '00:00') } : {}), ...(q.to ? { $lte: new Date(istInstant(q.to, '00:00')!.getTime() + 86400000 - 1) } : {}) };
  if (q.panel === 'online') { m.channel = 'ONLINE'; m.offerId = { $in: (await BogoOffer.find({ channels: 'ONLINE' }, { _id: 1 }).lean()).map((o: any) => o._id) }; }
  return m;
}
const byOffer = (m: any, channel?: string) => BogoUsage.aggregate([{ $match: channel ? { ...m, channel } : m }, { $group: { _id: '$offerId', code: { $first: '$offerCode' }, name: { $first: '$offerName' }, bills: { $sum: 1 }, sets: { $sum: '$sets' }, freeQty: { $sum: '$freeQty' }, paidValue: { $sum: '$paidValue' }, paidCost: { $sum: '$paidCost' }, freeValue: { $sum: '$freeValue' }, freeCost: { $sum: '$freeCost' } } }, { $sort: { paidValue: -1 } }]);
const T = (rows: any[], keys: string[]) => Object.fromEntries(keys.map((k) => [k, sum(rows, k)]));

const offerCols: Col[] = [{ key: 'code', label: 'Offer ID' }, { key: 'name', label: 'Offer' }, { key: 'bills', label: 'Bills / orders', type: 'int' }, { key: 'sets', label: 'Applications', type: 'int' }, { key: 'freeQty', label: 'Free units', type: 'int' }, { key: 'paidValue', label: 'Sales (paid)', type: 'paise' }, { key: 'freeValue', label: 'Free value (saving)', type: 'paise' }];

export const BOGO_REPORTS: Record<string, { title: string; run: (q: BogoReportQuery) => Promise<BogoReport> }> = {
  'offer-wise': { title: 'BOGO offer-wise report', run: async (q) => { const r = await byOffer(await match(q)); return { name: 'offer-wise', title: 'BOGO offer-wise report', columns: offerCols, rows: r, totals: T(r, ['bills', 'sets', 'freeQty', 'paidValue', 'freeValue']) }; } },
  'online': { title: 'Online BOGO report', run: async (q) => { const r = await byOffer(await match(q), 'ONLINE'); return { name: 'online', title: 'Online BOGO report', columns: offerCols, rows: r, totals: T(r, ['bills', 'sets', 'freeQty', 'paidValue', 'freeValue']) }; } },
  'pos': { title: 'POS BOGO report', run: async (q) => { if (q.panel === 'online') return { name: 'pos', title: 'POS BOGO report', columns: offerCols, rows: [] }; const r = await byOffer(await match(q), 'POS'); return { name: 'pos', title: 'POS BOGO report', columns: offerCols, rows: r, totals: T(r, ['bills', 'sets', 'freeQty', 'paidValue', 'freeValue']) }; } },
  'product-wise': {
    title: 'Product-wise BOGO report', run: async (q) => {
      const rows: any[] = await BogoUsage.aggregate([{ $match: await match(q) }, { $unwind: '$freeLines' }, { $group: { _id: '$freeLines.variantId', code: { $first: '$freeLines.itemCode' }, name: { $first: '$freeLines.name' }, offers: { $addToSet: '$offerCode' }, freeQty: { $sum: '$freeLines.qty' }, freeValue: { $sum: { $multiply: ['$freeLines.qty', '$freeLines.unitValue'] } }, freeCost: { $sum: { $multiply: ['$freeLines.qty', '$freeLines.unitCost'] } } } }, { $sort: { freeQty: -1 } }]);
      const out = rows.map((r) => ({ ...r, offers: r.offers.join(', ') }));
      return { name: 'product-wise', title: 'Product-wise BOGO report', columns: [{ key: 'code', label: 'Item code' }, { key: 'name', label: 'Product given free' }, { key: 'offers', label: 'Offers' }, { key: 'freeQty', label: 'Free units', type: 'int' }, { key: 'freeValue', label: 'Free value', type: 'paise' }, { key: 'freeCost', label: 'Cost of goods', type: 'paise' }], rows: out, totals: T(out, ['freeQty', 'freeValue', 'freeCost']) };
    },
  },
  'free-distribution': {
    title: 'Free product distribution report', run: async (q) => {
      const rows: any[] = await BogoUsage.aggregate([{ $match: await match(q) }, { $unwind: '$freeLines' }, { $project: { at: '$createdAt', offerCode: 1, offerName: 1, channel: 1, doc: { $ifNull: ['$invoiceNumber', '$orderNumber'] }, code: '$freeLines.itemCode', name: '$freeLines.name', qty: '$freeLines.qty', value: { $multiply: ['$freeLines.qty', '$freeLines.unitValue'] } } }, { $sort: { at: -1 } }, { $limit: 5000 }]);
      return { name: 'free-distribution', title: 'Free product distribution report', columns: [{ key: 'at', label: 'Date', type: 'date' }, { key: 'doc', label: 'Invoice / order' }, { key: 'channel', label: 'Channel' }, { key: 'offerCode', label: 'Offer ID' }, { key: 'code', label: 'Item code' }, { key: 'name', label: 'Free product' }, { key: 'qty', label: 'Qty', type: 'int' }, { key: 'value', label: 'Value', type: 'paise' }], rows, totals: T(rows, ['qty', 'value']) };
    },
  },
  'customer-wise': {
    title: 'Customer-wise offer report', run: async (q) => {
      const rows: any[] = await BogoUsage.aggregate([{ $match: await match(q, { customerId: { $ne: null } }) }, { $group: { _id: '$customerId', offers: { $addToSet: '$offerCode' }, sets: { $sum: '$sets' }, freeQty: { $sum: '$freeQty' }, paidValue: { $sum: '$paidValue' }, freeValue: { $sum: '$freeValue' }, last: { $max: '$createdAt' } } }, { $sort: { freeValue: -1 } }, { $limit: 2000 }]);
      const cs: any[] = await Customer.find({ _id: { $in: rows.map((r) => r._id) } }, { name: 1, mobile: 1, customerId: 1 }).lean(); const cm = new Map(cs.map((c) => [String(c._id), c]));
      const out = rows.map((r) => { const c = cm.get(String(r._id)); return { customer: c?.name ?? '', mobile: c?.mobile ?? '', code: c?.customerId ?? '', offers: r.offers.join(', '), sets: r.sets, freeQty: r.freeQty, paidValue: r.paidValue, freeValue: r.freeValue, last: r.last }; });
      return { name: 'customer-wise', title: 'Customer-wise offer report', columns: [{ key: 'code', label: 'Customer ID' }, { key: 'customer', label: 'Customer' }, { key: 'mobile', label: 'Mobile' }, { key: 'offers', label: 'Offers used' }, { key: 'sets', label: 'Applications', type: 'int' }, { key: 'freeQty', label: 'Free units', type: 'int' }, { key: 'paidValue', label: 'Sales (paid)', type: 'paise' }, { key: 'freeValue', label: 'Saved', type: 'paise' }, { key: 'last', label: 'Last used', type: 'date' }], rows: out, totals: T(out, ['sets', 'freeQty', 'paidValue', 'freeValue']) };
    },
  },
  'daily': { title: 'Daily offer report', run: async (q) => period('daily', 'Daily offer report', '%Y-%m-%d', 'Date', q) },
  'monthly': { title: 'Monthly offer report', run: async (q) => period('monthly', 'Monthly offer report', '%Y-%m', 'Month', q) },
  'stock-consumption': {
    title: 'Offer stock consumption report', run: async (q) => {
      const offers: any[] = await BogoOffer.find({ deletedAt: null, ...(q.panel === 'online' ? { channels: 'ONLINE' } : {}) }).sort({ createdAt: -1 }).lean();
      const ids = offers.flatMap((o) => (o.free?.items ?? []).map((f: any) => String(f.variantId))); const vm = await describeVariants(ids);
      const rows = offers.map((o) => ({ code: o.offerId, name: o.name, status: o.status, freeProducts: o.free.mode === 'same' ? 'Same as purchased' : (o.free.items ?? []).map((f: any) => vm.get(String(f.variantId))?.name ?? '').join(', '), totalStock: o.totalOfferStock || null, issued: o.freeIssued ?? 0, remaining: o.totalOfferStock ? Math.max(0, o.totalOfferStock - (o.freeIssued ?? 0)) : null, maxUsage: o.maxUsage || null, used: o.usedCount ?? 0, onShelf: o.free.mode === 'same' ? null : (o.free.items ?? []).reduce((a: number, f: any) => a + (vm.get(String(f.variantId))?.available ?? 0), 0) }));
      return { name: 'stock-consumption', title: 'Offer stock consumption report', columns: [{ key: 'code', label: 'Offer ID' }, { key: 'name', label: 'Offer' }, { key: 'status', label: 'Status' }, { key: 'freeProducts', label: 'Free product' }, { key: 'totalStock', label: 'Offer stock', type: 'int' }, { key: 'issued', label: 'Issued free', type: 'int' }, { key: 'remaining', label: 'Remaining', type: 'int' }, { key: 'maxUsage', label: 'Max uses', type: 'int' }, { key: 'used', label: 'Used', type: 'int' }, { key: 'onShelf', label: 'Free product on shelf', type: 'int' }], rows, totals: T(rows, ['issued', 'used']) };
    },
  },
  'profitability': {
    title: 'Promotional profitability report', run: async (q) => {
      const r = (await byOffer(await match(q))).map((x: any) => { const profit = x.paidValue - x.paidCost - x.freeCost; return { ...x, profit, promoPct: x.paidValue + x.freeValue ? Math.round((x.freeValue / (x.paidValue + x.freeValue)) * 10000) / 100 : 0, profitNoPromo: x.paidValue - x.paidCost + x.freeValue }; });
      return { name: 'profitability', title: 'Promotional profitability report', columns: [{ key: 'code', label: 'Offer ID' }, { key: 'name', label: 'Offer' }, { key: 'sets', label: 'Applications', type: 'int' }, { key: 'paidValue', label: 'Sales (paid)', type: 'paise' }, { key: 'paidCost', label: 'Cost of paid goods', type: 'paise' }, { key: 'freeValue', label: 'Free value (at price)', type: 'paise' }, { key: 'freeCost', label: 'Cost of free goods', type: 'paise' }, { key: 'profit', label: 'Profit after promo cost', type: 'paise' }, { key: 'promoPct', label: 'Promo % of list value', type: 'pct' }], rows: r, totals: T(r, ['sets', 'paidValue', 'paidCost', 'freeValue', 'freeCost', 'profit']) };
    },
  },
};

async function period(name: string, title: string, fmt: string, label: string, q: BogoReportQuery): Promise<BogoReport> {
  const rows: any[] = await BogoUsage.aggregate([{ $match: await match(q) }, { $group: { _id: { $dateToString: { format: fmt, date: '$createdAt', timezone: TZ } }, bills: { $sum: 1 }, sets: { $sum: '$sets' }, freeQty: { $sum: '$freeQty' }, paidValue: { $sum: '$paidValue' }, freeValue: { $sum: '$freeValue' }, freeCost: { $sum: '$freeCost' } } }, { $sort: { _id: -1 } }, { $limit: 400 }]);
  const out = rows.map((r) => ({ period: r._id, ...r }));
  return { name, title, columns: [{ key: 'period', label }, { key: 'bills', label: 'Bills / orders', type: 'int' }, { key: 'sets', label: 'Applications', type: 'int' }, { key: 'freeQty', label: 'Free units', type: 'int' }, { key: 'paidValue', label: 'Sales (paid)', type: 'paise' }, { key: 'freeValue', label: 'Free value', type: 'paise' }, { key: 'freeCost', label: 'Cost of free goods', type: 'paise' }], rows: out, totals: T(out, ['bills', 'sets', 'freeQty', 'paidValue', 'freeValue', 'freeCost']) };
}
void oid;
