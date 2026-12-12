/**
 * THE BOGO calculation engine. Pure: no database, no clock. POS billing, the online cart, checkout and the storefront preview all call this one
 * function, so every channel applies an offer the same way. Callers load the offers, stock and customer facts and pass them in.
 * Money is whole paise.
 */
export interface RuleOffer {
  id: string; offerId: string; name: string; title?: string;
  buy: { scope: 'variants' | 'category' | 'brand'; variantIds: string[]; categoryIds: string[]; brandIds: string[]; qty: number; combo: { variantId: string; qty: number }[] };
  free: { mode: 'same' | 'specific'; items: { variantId: string; qty: number }[]; qty: number; grant: 'all' | 'one_of'; selection: 'auto' | 'customer' };
  minPurchaseAmount: number; maxSetsPerOrder: number; maxUsage: number; maxUsagePerCustomer: number; totalOfferStock: number; usedCount: number; freeIssued: number;
  allowCoupon: boolean; allowLoyalty: boolean; stackWithDiscounts: boolean; priority: number; createdAt?: number;
}
export interface RuleLine { variantId: string; qty: number; unitPrice: number; lineDiscount: number; categoryId?: string | null; brandId?: string | null }
export interface RuleCtx {
  customerId?: string | null;
  /** Sets this customer already used, per offer id. */
  customerUsage: Record<string, number>;
  /** Stock that can be given away, per variant, BEFORE the cart's own paid quantities are taken off. */
  available: Record<string, number>;
  /** Selling price (paise) per variant, for the value of the free goods. */
  priceOf: (variantId: string) => number;
  hasCoupon?: boolean; hasLoyaltyRedeem?: boolean;
  /** Customer or cashier choices: offer id -> free variant id. */
  choices?: Record<string, string>;
  /** Offers the cashier removed by hand. */
  excluded?: string[];
}
export interface Application {
  offerId: string; offerCode: string; name: string; title: string; sets: number;
  consumed: { variantId: string; qty: number }[]; paidValue: number;
  freeLines: { variantId: string; qty: number; unitValue: number }[]; freeQty: number; freeValue: number;
}
export interface Pending { offerId: string; offerCode: string; name: string; sets: number; options: { variantId: string; qty: number }[] }
export interface Skipped { offerId: string; offerCode: string; reason: string }
export interface RuleResult { applications: Application[]; pending: Pending[]; skipped: Skipped[]; totalFreeValue: number }

const matches = (o: RuleOffer, l: RuleLine) =>
  o.buy.combo.length ? o.buy.combo.some((c) => c.variantId === l.variantId)
    : o.buy.scope === 'category' ? !!l.categoryId && o.buy.categoryIds.includes(l.categoryId)
      : o.buy.scope === 'brand' ? !!l.brandId && o.buy.brandIds.includes(l.brandId)
        : o.buy.variantIds.includes(l.variantId);

export function evaluateOffers(offers: RuleOffer[], lines: RuleLine[], ctx: RuleCtx): RuleResult {
  const remaining = lines.map((l) => l.qty);
  const avail: Record<string, number> = { ...ctx.available };
  for (const l of lines) avail[l.variantId] = (avail[l.variantId] ?? 0) - l.qty; // the goods being bought leave the shelf first
  const result: RuleResult = { applications: [], pending: [], skipped: [], totalFreeValue: 0 };
  const skip = (o: RuleOffer, reason: string) => result.skipped.push({ offerId: o.id, offerCode: o.offerId, reason });
  const ordered = [...offers].sort((a, b) => b.priority - a.priority || (a.createdAt ?? 0) - (b.createdAt ?? 0));

  for (const o of ordered) {
    if (ctx.excluded?.includes(o.id)) { skip(o, 'REMOVED_BY_CASHIER'); continue; }
    if (ctx.hasCoupon && !o.allowCoupon) { skip(o, 'COUPON_CONFLICT'); continue; }
    if (ctx.hasLoyaltyRedeem && !o.allowLoyalty) { skip(o, 'LOYALTY_CONFLICT'); continue; }
    if (o.maxUsagePerCustomer > 0 && !ctx.customerId) { skip(o, 'CUSTOMER_REQUIRED'); continue; }

    const idx = lines.map((_, i) => i).filter((i) => remaining[i]! > 0 && matches(o, lines[i]!) && (o.stackWithDiscounts || lines[i]!.lineDiscount === 0));
    idx.sort((a, b) => lines[a]!.unitPrice - lines[b]!.unitPrice); // the cheapest goods are the ones that earn and become free

    // 1. how many sets the purchase earns
    let maxSets: number;
    if (o.buy.combo.length) {
      maxSets = Math.min(...o.buy.combo.map((c) => Math.floor(idx.filter((i) => lines[i]!.variantId === c.variantId).reduce((a, i) => a + remaining[i]!, 0) / Math.max(1, c.qty))));
    } else maxSets = Math.floor(idx.reduce((a, i) => a + remaining[i]!, 0) / Math.max(1, o.buy.qty));
    if (!Number.isFinite(maxSets) || maxSets < 1) { skip(o, 'NOT_ENOUGH_QTY'); continue; }

    // 2. caps: per order, total usage, per customer
    if (o.maxSetsPerOrder > 0) maxSets = Math.min(maxSets, o.maxSetsPerOrder);
    if (o.maxUsage > 0) maxSets = Math.min(maxSets, o.maxUsage - o.usedCount);
    if (o.maxUsagePerCustomer > 0) maxSets = Math.min(maxSets, o.maxUsagePerCustomer - (ctx.customerUsage[o.id] ?? 0));
    if (maxSets < 1) { skip(o, 'USAGE_LIMIT'); continue; }
    let stockLeft = o.totalOfferStock > 0 ? o.totalOfferStock - o.freeIssued : Infinity;
    if (stockLeft <= 0) { skip(o, 'OFFER_STOCK_FINISHED'); continue; }

    // 3. grant the free goods set by set, only while they are in stock
    const trial = { ...avail };
    const free = new Map<string, number>(); let sets = 0; let waiting: Pending | null = null;
    const candidates = [...new Set(idx.map((i) => lines[i]!.variantId))];
    for (let s = 0; s < maxSets; s++) {
      let pick: { variantId: string; qty: number }[] | null = null;
      if (o.free.mode === 'same') {
        const v = candidates.find((c) => (trial[c] ?? 0) >= o.free.qty);
        if (v) pick = [{ variantId: v, qty: o.free.qty }];
      } else if (o.free.grant === 'all') {
        if (o.free.items.length && o.free.items.every((f) => (trial[f.variantId] ?? 0) >= f.qty)) pick = o.free.items.map((f) => ({ ...f }));
      } else {
        const options = o.free.items.filter((f) => (trial[f.variantId] ?? 0) >= f.qty);
        const chosen = ctx.choices?.[o.id] ? options.find((f) => f.variantId === ctx.choices![o.id]) : undefined;
        if (o.free.selection === 'customer') {
          if (chosen) pick = [{ ...chosen }];
          else if (options.length) { waiting = { offerId: o.id, offerCode: o.offerId, name: o.name, sets: maxSets, options }; break; }
        } else if (options[0]) pick = [{ ...options[0] }];
      }
      const units = pick?.reduce((a, p) => a + p.qty, 0) ?? 0;
      if (!pick || units > stockLeft) break;
      for (const p of pick) { trial[p.variantId] = (trial[p.variantId] ?? 0) - p.qty; free.set(p.variantId, (free.get(p.variantId) ?? 0) + p.qty); }
      stockLeft -= units; sets++;
    }
    if (waiting && sets === 0) { result.pending.push(waiting); continue; }
    if (sets === 0) { skip(o, 'FREE_PRODUCT_OUT_OF_STOCK'); continue; }

    // 4. the minimum purchase amount, on the goods that earn the offer; fewer sets until it is met
    const take = (n: number) => { // units to consume for n sets, cheapest first
      const out: { i: number; qty: number }[] = [];
      if (o.buy.combo.length) {
        for (const c of o.buy.combo) { let need = c.qty * n; for (const i of idx.filter((k) => lines[k]!.variantId === c.variantId)) { const t = Math.min(need, remaining[i]!); if (t > 0) out.push({ i, qty: t }); need -= t; } }
      } else { let need = o.buy.qty * n; for (const i of idx) { const t = Math.min(need, remaining[i]!); if (t > 0) out.push({ i, qty: t }); need -= t; } }
      return out;
    };
    let granted = sets;
    if (o.minPurchaseAmount > 0) {
      while (granted > 0 && take(granted).reduce((a, t) => a + t.qty * lines[t.i]!.unitPrice, 0) < o.minPurchaseAmount) granted--;
      if (granted < 1) { skip(o, 'BELOW_MIN_PURCHASE'); continue; }
    }
    if (granted < sets) { // recompute the free goods for the smaller number of sets
      sets = granted; free.clear(); const t2 = { ...avail };
      for (let s = 0; s < sets; s++) {
        let pick: { variantId: string; qty: number }[] = [];
        if (o.free.mode === 'same') pick = [{ variantId: candidates.find((c) => (t2[c] ?? 0) >= o.free.qty)!, qty: o.free.qty }];
        else if (o.free.grant === 'all') pick = o.free.items.map((f) => ({ ...f }));
        else { const opts = o.free.items.filter((f) => (t2[f.variantId] ?? 0) >= f.qty); const ch = ctx.choices?.[o.id] ? opts.find((f) => f.variantId === ctx.choices![o.id]) : undefined; pick = [ch ?? opts[0]!]; }
        for (const p of pick) { t2[p.variantId] = (t2[p.variantId] ?? 0) - p.qty; free.set(p.variantId, (free.get(p.variantId) ?? 0) + p.qty); }
      }
    }

    // 5. commit: the earning goods cannot earn a second offer; the free goods leave the shelf for later offers too
    const used = take(sets); const consumed = new Map<string, number>(); let paidValue = 0;
    for (const t of used) { remaining[t.i] = remaining[t.i]! - t.qty; paidValue += t.qty * lines[t.i]!.unitPrice; consumed.set(lines[t.i]!.variantId, (consumed.get(lines[t.i]!.variantId) ?? 0) + t.qty); }
    for (const [v, q] of free) avail[v] = (avail[v] ?? 0) - q;
    const freeLines = [...free].map(([variantId, qty]) => ({ variantId, qty, unitValue: ctx.priceOf(variantId) }));
    const freeQty = freeLines.reduce((a, f) => a + f.qty, 0); const freeValue = freeLines.reduce((a, f) => a + f.qty * f.unitValue, 0);
    result.applications.push({ offerId: o.id, offerCode: o.offerId, name: o.name, title: o.title || o.name, sets, consumed: [...consumed].map(([variantId, qty]) => ({ variantId, qty })), paidValue, freeLines, freeQty, freeValue });
    result.totalFreeValue += freeValue;
  }
  return result;
}

/** The offer's schedule state at an instant. Draft, paused and inactive offers are never live; an active one is scheduled, live or expired by its dates. */
export function scheduleState(o: { status: string; startAt?: Date | string | null; endAt?: Date | string | null; deletedAt?: Date | null }, now = new Date()): 'draft' | 'paused' | 'inactive' | 'scheduled' | 'active' | 'expired' | 'deleted' {
  if (o.deletedAt) return 'deleted';
  if (o.status !== 'active') return o.status as 'draft' | 'paused' | 'inactive';
  if (o.startAt && now < new Date(o.startAt)) return 'scheduled';
  if (o.endAt && now > new Date(o.endAt)) return 'expired';
  return 'active';
}

/** The fixed shapes of the named offer types. Returns what is wrong with the offer, or an empty list. */
export function validateOfferShape(o: { offerType: string; buy: RuleOffer['buy']; free: RuleOffer['free'] }): string[] {
  const e: string[] = []; const fixed: Record<string, [number, number]> = { bogo_1_1: [1, 1], buy_2_get_1: [2, 1], buy_3_get_1: [3, 1], buy_2_get_2: [2, 2] };
  const f = fixed[o.offerType];
  const freeQty = o.free.mode === 'same' ? o.free.qty : o.free.items[0]?.qty ?? 0;
  if (f) {
    if (o.buy.qty !== f[0]) e.push(`${o.offerType.replace(/_/g, ' ')} needs a purchase quantity of ${f[0]}`);
    if (freeQty !== f[1]) e.push(`${o.offerType.replace(/_/g, ' ')} needs a free quantity of ${f[1]}`);
  }
  if (o.offerType === 'bogo_1_1' && o.free.mode !== 'same') e.push('Buy 1 Get 1 Free gives the same product; use "Buy one get another product free" for a different product');
  if (o.offerType === 'another_product' && o.free.mode !== 'specific') e.push('Choose the free product');
  if (['multi_buy_get_one', 'combination'].includes(o.offerType) && o.buy.combo.length < 2) e.push('Choose at least two products that must be bought together');
  if (o.free.mode === 'specific' && !o.free.items.length) e.push('Choose at least one free product');
  if (!o.buy.combo.length) {
    if (o.buy.scope === 'variants' && !o.buy.variantIds.length) e.push('Choose the main product');
    if (o.buy.scope === 'category' && !o.buy.categoryIds.length) e.push('Choose the category');
    if (o.buy.scope === 'brand' && !o.buy.brandIds.length) e.push('Choose the brand');
    if (o.buy.qty < 1) e.push('Purchase quantity must be at least 1');
  }
  if (o.free.mode === 'same' && o.free.qty < 1) e.push('Free quantity must be at least 1');
  return e;
}
