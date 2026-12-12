import { useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { formatPaise } from '@thunikart/shared';
import { Button, Input, Select } from '@thunikart/ui';
import { KeyImage } from '../KeyImage';
import { useLookups, useProductSearch, type PickSource, type PickedProduct } from '../../features/bogo/use-bogo';

export interface Chosen { variantId: string; qty: number; product?: PickedProduct }

/** Searchable product chooser: name, barcode or SKU, category and brand filters; shows photo, price and stock; each chosen product has its own quantity. */
export function ProductPicker({ label, chosen, onChange, withQty = true, single = false, hint, source = 'bogo' }: {
  source?: PickSource; label: string; chosen: Chosen[]; onChange: (next: Chosen[]) => void; withQty?: boolean; single?: boolean; hint?: string;
}) {
  const [q, setQ] = useState(''); const [categoryId, setCategoryId] = useState(''); const [brandId, setBrandId] = useState('');
  const lookups = useLookups(source); const res = useProductSearch({ q, categoryId, brandId }, source);
  const has = (id: string) => chosen.some((c) => c.variantId === id);
  const add = (p: PickedProduct) => { if (has(p.id)) return; const next = { variantId: p.id, qty: 1, product: p }; onChange(single ? [next] : [...chosen, next]); };
  const set = (id: string, qty: number) => onChange(chosen.map((c) => (c.variantId === id ? { ...c, qty: Math.max(1, qty || 1) } : c)));
  return (
    <fieldset className="rounded-xl border-2 border-navy-100 p-3">
      <legend className="px-1 text-sm font-bold">{label}</legend>
      {hint && <p className="mb-2 text-xs text-muted">{hint}</p>}
      <ul className="mb-3 flex flex-col gap-2" aria-label={`${label}: chosen`}>
        {chosen.length === 0 && <li className="text-sm text-muted">Nothing chosen yet.</li>}
        {chosen.map((c) => (
          <li key={c.variantId} className="flex items-center gap-3 rounded-lg bg-teal-50 p-2">
            <span className="h-12 w-12 shrink-0 overflow-hidden rounded bg-white"><KeyImage k={c.product?.image} alt={c.product?.name ?? 'Product'} /></span>
            <span className="min-w-0 flex-1 text-sm"><b className="block truncate">{c.product?.name ?? c.variantId}</b><span className="text-xs text-muted">{c.product ? `${c.product.itemCode}${c.product.size ? ` · ${c.product.size}` : ''} · ${formatPaise(c.product.price)} · ${c.product.available} in stock` : ''}</span></span>
            {withQty && <label className="text-xs font-semibold">Qty <Input type="number" min={1} value={c.qty} onChange={(e) => set(c.variantId, Number(e.target.value))} className="!min-h-9 w-16" aria-label={`Quantity of ${c.product?.name ?? 'product'}`} /></label>}
            <button type="button" onClick={() => onChange(chosen.filter((x) => x.variantId !== c.variantId))} className="tk-press grid h-9 w-9 place-items-center rounded-full hover:bg-white" aria-label={`Remove ${c.product?.name ?? 'product'}`}><X aria-hidden size={16} /></button>
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-[1fr_9rem_9rem]">
        <div className="relative"><Search aria-hidden size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, barcode or SKU" aria-label={`Search ${label}`} className="pl-9" /></div>
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label="Category"><option value="">All categories</option>{lookups.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
        <Select value={brandId} onChange={(e) => setBrandId(e.target.value)} aria-label="Brand"><option value="">All brands</option>{lookups.data?.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</Select>
      </div>
      <ul className="mt-2 grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2" aria-label="Search results" aria-busy={res.isFetching}>
        {res.isError && <li className="text-sm text-danger">Could not load products.</li>}
        {res.data?.items.length === 0 && <li className="text-sm text-muted">No product matches.</li>}
        {res.data?.items.map((p) => (
          <li key={p.id} className="flex items-center gap-2 rounded-lg border border-line p-2">
            <span className="h-12 w-12 shrink-0 overflow-hidden rounded bg-mist"><KeyImage k={p.image} alt={p.name} /></span>
            <span className="min-w-0 flex-1 text-xs"><b className="block truncate text-sm">{p.name}</b>{p.itemCode}{p.size ? ` · ${p.size}` : ''}<br />{formatPaise(p.price)} · <span className={p.available > 0 ? '' : 'font-bold text-danger'}>{p.available} in stock</span></span>
            <Button size="sm" disabled={has(p.id)} onClick={() => add(p)} aria-label={`Add ${p.name}`}><Plus aria-hidden size={14} />{has(p.id) ? 'Added' : 'Add'}</Button>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
