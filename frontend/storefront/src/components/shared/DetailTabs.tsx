import type { Product } from '@/lib/types';
import { Icon } from './Icon';

/**
 * Product details as one card: the key facts in two columns (brand, category, fabric, occasion and the item's own details), then the
 * description and the delivery and returns promise. Everything shows at once, so nothing hides behind a tab on a phone.
 */
export function DetailTabs({ p }: { p: Product }) {
  // "Brand: Prithivi" style lines from the API become label and value pairs; plain lines stay as bullet points.
  const pairs = p.details.map((d) => { const i = d.indexOf(':'); return i > 0 ? { k: d.slice(0, i).trim(), v: d.slice(i + 1).trim() } : null; }).filter(Boolean) as Array<{ k: string; v: string }>;
  const bullets = p.details.filter((d) => d.indexOf(':') <= 0);
  const facts = [
    { k: 'Brand', v: p.brand }, { k: 'Category', v: p.category }, { k: 'Fabric', v: p.fabric }, { k: 'Occasion', v: p.occasion },
    ...pairs.filter((x) => !['brand', 'fabric', 'item code'].includes(x.k.toLowerCase())),
    { k: 'Item code', v: p.code },
  ].filter((x) => x.v);
  return (
    <section aria-label="Product details" className="rounded-3xl border-2 border-navy-100 p-5 md:p-8">
      <h2 className="mb-4 text-xl md:text-2xl">Product details</h2>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-3">
        {facts.map((f) => <div key={f.k}><dt className="text-sm font-bold">{f.k}</dt><dd className="text-sm text-muted">{f.v}</dd></div>)}
      </dl>
      {(p.description || bullets.length > 0) && (
        <div className="mt-6">
          <h3 className="text-sm font-bold">About this product</h3>
          {p.description && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">{p.description}</p>}
          {bullets.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">{bullets.map((d) => <li key={d}>{d}</li>)}</ul>}
        </div>
      )}
      <div className="mt-6 flex gap-3 rounded-2xl bg-navy-50 p-4">
        <Icon name="returns" size={22} className="mt-0.5 shrink-0 text-teal-700" />
        <div><h3 className="text-sm font-bold">Hassle free 7 day exchange</h3><p className="mt-0.5 text-sm text-muted">Orders above ₹999 ship free. Delivery takes 2 to 6 days. Exchange or return unused items with tags within 7 days of delivery. Innerwear can be returned only if sealed.</p></div>
      </div>
    </section>
  );
}
