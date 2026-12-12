export type StockStatus = 'In Stock' | 'Low Stock' | 'Out of Stock';

/** Stock Status is derived, never typed. Available = on hand minus reserved. */
export function stockStatusOf(available: number, reorderLevel: number): StockStatus {
  if (available <= 0) return 'Out of Stock';
  if (available <= reorderLevel) return 'Low Stock';
  return 'In Stock';
}

/**
 * A temporary selling price copied onto the variant from its price schedule (see models/pricing.ts). It counts only while
 * startAt <= now < endAt, so an expired or not yet started price is ignored even if the background scheduler has not run.
 */
export type PriceWindow = { scheduleId?: unknown; price: number; startAt: Date | string; endAt: Date | string; priority?: number | null; seq?: number | null };
type Priced = { offerPrice?: number | null; sellingPrice?: number | null; mrp: number; salePrice?: number | null; saleUntil?: Date | string | null; priceWindows?: PriceWindow[] | null };
export type PriceSource = 'temporary' | 'sale_today' | 'offer' | 'permanent' | 'mrp';

/** The temporary price running at `now`: highest priority wins, then the most recently created. */
export function activeWindow(v: Pick<Priced, 'priceWindows'>, now: number = Date.now()): PriceWindow | null {
  let best: PriceWindow | null = null;
  for (const w of v.priceWindows ?? []) {
    if (!(w.price > 0)) continue;
    const s = new Date(w.startAt).getTime(), e = new Date(w.endAt).getTime();
    if (!(s <= now && now < e)) continue;
    if (!best || (w.priority ?? 0) > (best.priority ?? 0) || ((w.priority ?? 0) === (best.priority ?? 0) && (w.seq ?? 0) > (best.seq ?? 0))) best = w;
  }
  return best;
}

/**
 * Price rule, the same for the store, the cart, checkout, POS and invoices:
 *   1. a running temporary selling price (never above MRP),
 *   2. otherwise the permanent price: a running one day sale if lower, else the offer price, else the selling price,
 *   3. otherwise the MRP.
 * Nothing here writes to the product: MRP and the permanent price are never changed to get a price.
 */
export function effectivePrice(v: Priced, now: number = Date.now()): number {
  return priceBreakdown(v, now).price;
}

export function priceBreakdown(v: Priced, now: number = Date.now()): { price: number; source: PriceSource } {
  const w = activeWindow(v, now);
  if (w) return { price: v.mrp > 0 ? Math.min(w.price, v.mrp) : w.price, source: 'temporary' };
  const normal = regularPrice(v);
  if (v.salePrice != null && v.salePrice > 0 && v.saleUntil && new Date(v.saleUntil).getTime() >= now && v.salePrice < normal) return { price: v.salePrice, source: 'sale_today' };
  return { price: normal, source: v.offerPrice != null && v.offerPrice > 0 ? 'offer' : v.sellingPrice != null && v.sellingPrice > 0 ? 'permanent' : 'mrp' };
}

/** The permanent price, without any temporary price or one day sale: offer price, else selling price, else MRP. */
export function regularPrice(v: Priced): number {
  if (v.offerPrice != null && v.offerPrice > 0) return v.offerPrice;
  if (v.sellingPrice != null && v.sellingPrice > 0) return v.sellingPrice;
  return v.mrp;
}
