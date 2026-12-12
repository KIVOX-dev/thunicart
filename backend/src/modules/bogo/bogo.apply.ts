import mongoose from 'mongoose';
import type { ClientSession } from 'mongoose';
import { BogoFreeMovement, BogoOffer, BogoUsage, Customer, Item, LoyaltyLedger, Order, SalesBill, Variant } from '../../models';
import { AppError } from '../../lib/errors';
import { effectivePrice } from '../../lib/stockStatus';
import { evaluateOffers, type Application, type Pending, type RuleLine, type RuleOffer, type Skipped } from '../../lib/bogoRules';

export type Channel = 'POS' | 'ONLINE';
const s = (v: any) => (v === null || v === undefined ? '' : String(v));

export const toRuleOffer = (o: any): RuleOffer => ({
  id: s(o._id), offerId: o.offerId, name: o.name, title: o.title,
  buy: { scope: o.buy?.scope ?? 'variants', variantIds: (o.buy?.variantIds ?? []).map(s), categoryIds: (o.buy?.categoryIds ?? []).map(s), brandIds: (o.buy?.brandIds ?? []).map(s), qty: o.buy?.qty ?? 1, combo: (o.buy?.combo ?? []).map((c: any) => ({ variantId: s(c.variantId), qty: c.qty })) },
  free: { mode: o.free?.mode ?? 'same', items: (o.free?.items ?? []).map((f: any) => ({ variantId: s(f.variantId), qty: f.qty ?? 1 })), qty: o.free?.qty ?? 1, grant: o.free?.grant ?? 'one_of', selection: o.free?.selection ?? 'auto' },
  minPurchaseAmount: o.minPurchaseAmount ?? 0, maxSetsPerOrder: o.maxSetsPerOrder ?? 0, maxUsage: o.maxUsage ?? 0, maxUsagePerCustomer: o.maxUsagePerCustomer ?? 0, totalOfferStock: o.totalOfferStock ?? 0,
  usedCount: o.usedCount ?? 0, freeIssued: o.freeIssued ?? 0, allowCoupon: o.allowCoupon !== false, allowLoyalty: o.allowLoyalty !== false, stackWithDiscounts: !!o.stackWithDiscounts, priority: o.priority ?? 0,
  createdAt: o.createdAt ? new Date(o.createdAt).getTime() : 0,
});

/** The offers that are live right now on a channel: active, inside their dates, not deleted. The database does the date test, so there is no cron to forget. */
export async function liveOffers(channel: Channel, now: Date, session?: ClientSession | null): Promise<any[]> {
  return BogoOffer.find({
    deletedAt: null, status: 'active', channels: channel,
    $and: [{ $or: [{ startAt: null }, { startAt: { $lte: now } }] }, { $or: [{ endAt: null }, { endAt: { $gte: now } }] }],
  }).session(session ?? null).lean();
}

async function customerFacts(customerId: string, session?: ClientSession | null) {
  const c: any = await Customer.findById(customerId, { accountGroup: 1 }).session(session ?? null).lean();
  const bills = await SalesBill.countDocuments({ customerId, status: 'finalized' }).session(session ?? null);
  const orders = await Order.countDocuments({ customerId, status: { $nin: ['created', 'payment_pending', 'cancelled'] } }).session(session ?? null);
  const loyal = await LoyaltyLedger.countDocuments({ customerId }).session(session ?? null);
  return { group: c?.accountGroup ?? '', orderCount: bills + orders, loyal: loyal > 0 };
}

/** Customer eligibility: all, selected, new, existing, group, loyalty, first order. An anonymous buyer only sees "all" offers. */
export async function eligibleFor(offers: any[], customerId: string | null | undefined, session?: ClientSession | null) {
  const facts = customerId ? await customerFacts(customerId, session) : null;
  return offers.filter((o) => {
    switch (o.customerTarget ?? 'all') {
      case 'all': return true;
      case 'selected': return !!customerId && (o.customerIds ?? []).map(s).includes(customerId);
      case 'new': case 'first_order': return !!facts && facts.orderCount === 0;
      case 'existing': return !!facts && facts.orderCount > 0;
      case 'group': return !!facts && (o.customerGroups ?? []).includes(facts.group);
      case 'loyalty': return !!facts && facts.loyal;
      default: return false;
    }
  });
}

async function customerUsage(customerId: string | null | undefined, offerIds: string[], session?: ClientSession | null) {
  if (!customerId || !offerIds.length) return {} as Record<string, number>;
  const rows = await BogoUsage.aggregate([{ $match: { customerId: new mongoose.Types.ObjectId(customerId), status: 'applied', offerId: { $in: offerIds.map((i) => new mongoose.Types.ObjectId(i)) } } }, { $group: { _id: '$offerId', sets: { $sum: '$sets' } } }]).session(session ?? null);
  return Object.fromEntries(rows.map((r) => [String(r._id), r.sets as number]));
}

export interface ApplyInput {
  channel: Channel; customerId?: string | null; lines: RuleLine[]; hasCoupon?: boolean; hasLoyaltyRedeem?: boolean; choices?: Record<string, string>; excluded?: string[];
  /** Available stock per variant where the goods will be given from (the POS store, or the online stores). */
  stock: (variantIds: string[]) => Promise<Record<string, number>>;
  session?: ClientSession | null; now?: Date;
}
export interface ApplyOutput {
  applications: Application[]; pending: Pending[]; skipped: Skipped[]; totalFreeValue: number;
  /** Variant and item documents of every free product, for building the lines. */
  variants: Map<string, { variant: any; item: any }>;
}

export async function applyBogo(inp: ApplyInput): Promise<ApplyOutput> {
  const empty: ApplyOutput = { applications: [], pending: [], skipped: [], totalFreeValue: 0, variants: new Map() };
  if (!inp.lines.length) return empty;
  const live = await eligibleFor(await liveOffers(inp.channel, inp.now ?? new Date(), inp.session), inp.customerId, inp.session);
  if (!live.length) return empty;
  const offers = live.map(toRuleOffer);
  const freeIds = new Set<string>(); for (const o of offers) { for (const f of o.free.items) freeIds.add(f.variantId); }
  for (const l of inp.lines) freeIds.add(l.variantId);
  const available = await inp.stock([...freeIds]);
  const vs: any[] = await Variant.find({ _id: { $in: [...freeIds] }, active: true }).session(inp.session ?? null).lean();
  const price = new Map(vs.map((v) => [s(v._id), effectivePrice(v)]));
  const r = evaluateOffers(offers, inp.lines, {
    customerId: inp.customerId, customerUsage: await customerUsage(inp.customerId, offers.map((o) => o.id), inp.session), available,
    priceOf: (id) => price.get(id) ?? 0, hasCoupon: inp.hasCoupon, hasLoyaltyRedeem: inp.hasLoyaltyRedeem, choices: inp.choices, excluded: inp.excluded,
  });
  const need = new Set(r.applications.flatMap((a) => a.freeLines.map((f) => f.variantId)).concat(r.pending.flatMap((p) => p.options.map((o) => o.variantId))));
  const fv = vs.filter((v) => need.has(s(v._id))); const items: any[] = await Item.find({ _id: { $in: fv.map((v) => v.itemId) } }).session(inp.session ?? null).lean(); const im = new Map(items.map((i) => [s(i._id), i]));
  return { ...r, variants: new Map(fv.map((v) => [s(v._id), { variant: v, item: im.get(s(v.itemId)) }])) };
}

/**
 * Write the usage rows and move the offer counters, inside the caller's transaction. The counters are changed with a guard, so two
 * concurrent bills cannot give away more than the limit; a bill that loses the race fails with 409 and the cashier sees the new state.
 */
export async function recordUsage(p: {
  session: ClientSession; channel: Channel; applications: Application[]; variants: ApplyOutput['variants']; customerId?: string | null; storeId?: string;
  billId?: string; invoiceNumber?: string; orderNumber?: string; costOf: (variantId: string) => number;
}) {
  const out: any[] = [];
  for (const a of p.applications) {
    const guard = await BogoOffer.findOneAndUpdate({
      _id: a.offerId, status: 'active', deletedAt: null,
      $expr: { $and: [
        { $or: [{ $eq: ['$maxUsage', 0] }, { $lte: [{ $add: ['$usedCount', a.sets] }, '$maxUsage'] }] },
        { $or: [{ $eq: ['$totalOfferStock', 0] }, { $lte: [{ $add: ['$freeIssued', a.freeQty] }, '$totalOfferStock'] }] },
      ] },
    }, { $inc: { usedCount: a.sets, freeIssued: a.freeQty } }, { session: p.session, new: true }).lean();
    if (!guard) throw new AppError(409, 'BOGO_LIMIT_REACHED', `The offer "${a.name}" has just reached its limit. Review the bill again.`, [{ path: 'offer', message: a.offerCode }]);
    const freeLines = a.freeLines.map((f) => { const v = p.variants.get(f.variantId); return { variantId: f.variantId, itemCode: v?.variant?.itemCode, name: v?.item?.name, qty: f.qty, unitValue: f.unitValue, unitCost: p.costOf(f.variantId) }; });
    const [u] = await BogoUsage.create([{
      offerId: a.offerId, offerCode: a.offerCode, offerName: a.name, channel: p.channel, source: p.channel === 'POS' ? 'pos' : 'online', customerId: p.customerId || undefined, storeId: p.storeId,
      billId: p.billId, invoiceNumber: p.invoiceNumber, orderNumber: p.orderNumber, sets: a.sets, freeQty: a.freeQty, paidValue: a.paidValue, paidCost: a.consumed.reduce((x, c) => x + c.qty * p.costOf(c.variantId), 0), freeValue: a.freeValue,
      freeCost: freeLines.reduce((x, f) => x + f.qty * f.unitCost, 0), freeLines,
    }], { session: p.session });
    out.push(u!.toObject());
  }
  return out;
}

/** Stock issued for free goods, tied to the offer. The stock ledger itself moves through the normal sale path (type PROMO_ISSUE). */
export async function recordFreeMovements(usages: any[], p: { session: ClientSession; storeId: string; docType: string; docNumber: string }) {
  const rows = usages.flatMap((u) => (u.freeLines ?? []).map((f: any) => ({ offerId: u.offerId, usageId: u._id, variantId: f.variantId, storeId: p.storeId, qty: f.qty, unitCost: f.unitCost ?? 0, docType: p.docType, docNumber: p.docNumber, kind: 'issue' })));
  if (rows.length) await BogoFreeMovement.create(rows, { session: p.session, ordered: true });
}

/** An online order's usage was recorded at checkout; when the invoice is made, attach it and record the stock issue. */
export async function attachInvoice(orderNumber: string, billId: string, invoiceNumber: string, storeId: string, session: ClientSession) {
  const usages: any[] = await BogoUsage.find({ orderNumber, status: 'applied' }).session(session).lean();
  if (!usages.length) return;
  await BogoUsage.updateMany({ orderNumber, status: 'applied' }, { $set: { billId, invoiceNumber } }, { session });
  await recordFreeMovements(usages, { session, storeId, docType: 'ECM', docNumber: invoiceNumber });
}

/** Undo an order or bill: usage reversed, counters given back, and the issue movements restored (the stock itself is put back by the return). Safe to call twice. */
export async function reverseUsage(match: { billId?: string; orderNumber?: string }, reason: string, session: ClientSession) {
  const or: any[] = []; if (match.billId) or.push({ billId: match.billId }); if (match.orderNumber) or.push({ orderNumber: match.orderNumber });
  if (!or.length) return 0;
  const usages: any[] = await BogoUsage.find({ $or: or, status: 'applied' }).session(session).lean();
  for (const u of usages) {
    const flip = await BogoUsage.findOneAndUpdate({ _id: u._id, status: 'applied' }, { $set: { status: 'reversed', reversedAt: new Date(), reverseReason: reason } }, { session });
    if (!flip) continue;
    await BogoOffer.updateOne({ _id: u.offerId }, { $inc: { usedCount: -u.sets, freeIssued: -u.freeQty } }, { session });
    const issued: any[] = await BogoFreeMovement.find({ usageId: u._id, kind: 'issue' }).session(session).lean();
    if (issued.length) await BogoFreeMovement.create(issued.map((m) => ({ offerId: m.offerId, usageId: m.usageId, variantId: m.variantId, storeId: m.storeId, qty: -m.qty, unitCost: m.unitCost, docType: m.docType, docNumber: m.docNumber, kind: 'restore' })), { session, ordered: true });
  }
  return usages.length;
}
