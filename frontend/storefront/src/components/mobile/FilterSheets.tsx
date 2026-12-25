'use client';
import { useState } from 'react';
import { BottomSheet } from '@thunikart/ui';
import type { Facets } from '@/lib/types';
import { Icon } from '../shared/Icon';
import { SORTS, useFilters } from '../shared/use-filters';
import { sortSizes } from '@/lib/sizes';

type Sheet = null | 'sort' | 'size' | 'color' | 'all';
const chip = (on: boolean) => `flex min-h-11 items-center whitespace-nowrap rounded-full border-2 px-4 text-sm tk-press ${on ? 'border-navy bg-navy text-white font-bold' : 'border-navy-100'}`;

/**
 * Phone listing: a floating bar at the bottom with Sort, Size, Colour and Filters (the main tabs are hidden on this screen).
 * Size and Colour open a sheet with a search box, Select all and Clear, and a tick list; Filters has every filter. Choices are applied together
 * with "Show results", so the page reloads once, not on every tap.
 */
export function FilterSheets({ facets, total }: { facets: Facets; total: number }) {
  const f = useFilters();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [draft, setDraft] = useState<URLSearchParams>(new URLSearchParams());
  const [find, setFind] = useState('');
  const open = (s: Sheet) => { setDraft(new URLSearchParams(f.sp.toString())); setFind(''); setSheet(s); };
  const dList = (k: string) => (draft.get(k) ?? '').split(',').filter(Boolean);
  const dSetList = (k: string, vals: string[]) => setDraft((d) => { const n = new URLSearchParams(d.toString()); if (vals.length) n.set(k, vals.join(',')); else n.delete(k); return n; });
  const dToggle = (k: string, v: string) => dSetList(k, dList(k).includes(v) ? dList(k).filter((x) => x !== v) : [...dList(k), v]);
  const dSet = (k: string, v: string) => setDraft((d) => { const n = new URLSearchParams(d.toString()); if (n.get(k) === v) n.delete(k); else n.set(k, v); return n; });
  const apply = () => { f.apply(draft); setSheet(null); };
  const on = (k: string) => f.list(k).length > 0;
  const footer = (clear: () => void) => <><button type="button" onClick={clear} className="tk-press min-h-12 rounded-xl border-2 border-navy px-5 text-sm font-semibold">Clear</button><button type="button" onClick={apply} className="tk-press min-h-12 flex-1 rounded-xl bg-orange px-5 text-sm font-bold text-navy shadow-soft" data-testid="apply-filters">Show results</button></>;

  /** One facet as a searchable tick list, like a brand or size picker. */
  const tickList = ({ k, values, swatch }: { k: string; values: Array<{ v: string; hex?: string }>; swatch?: boolean }) => {
    const shown = values.filter((x) => x.v.toLowerCase().includes(find.trim().toLowerCase()));
    const picked = dList(k);
    const all = shown.length > 0 && shown.every((x) => picked.includes(x.v));
    return (
      <div className="flex flex-col">
        {values.length > 8 && (
          <label className="mb-3 flex min-h-12 items-center gap-2 rounded-xl border-2 border-navy-100 px-3 focus-within:border-teal"><Icon name="search" size={18} className="text-muted" />
            <input value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Search ${k === 'color' ? 'colour' : k}`} aria-label={`Search ${k}`} className="min-w-0 flex-1 bg-transparent text-base focus:outline-none" /></label>
        )}
        <div className="flex items-center justify-between border-b-2 border-navy-50 pb-2">
          <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={all} onChange={() => dSetList(k, all ? picked.filter((p) => !shown.some((x) => x.v === p)) : [...new Set([...picked, ...shown.map((x) => x.v)])])} className="h-5 w-5 accent-[var(--color-navy)]" />Select all ({shown.length})</label>
          <button type="button" onClick={() => dSetList(k, [])} className="min-h-11 text-xs font-semibold text-muted underline">Clear filters</button>
        </div>
        <ul className="flex flex-col">
          {shown.map((x) => (
            <li key={x.v}><label className="flex min-h-12 items-center gap-3 text-[15px]">
              <input type="checkbox" checked={picked.includes(x.v)} onChange={() => dToggle(k, x.v)} className="h-5 w-5 accent-[var(--color-navy)]" />
              {swatch && <span aria-hidden className="h-5 w-5 rounded-full border-2 border-navy-100" style={{ background: x.hex }} />}
              <span className={picked.includes(x.v) ? 'font-semibold' : ''}>{x.v}</span>
            </label></li>
          ))}
          {!shown.length && <li className="py-4 text-sm text-muted">Nothing matches.</li>}
        </ul>
      </div>
    );
  };

  const btn = (s: Sheet, label: string, icon: string, active: boolean) => (
    <button type="button" onClick={() => open(s)} aria-haspopup="dialog" className={`tk-press relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${sheet === s ? 'text-orange-600' : 'text-navy'}`}>
      <span className="relative"><Icon name={icon} size={20} />{active && <span aria-hidden className="absolute -right-1.5 -top-1 h-2.5 w-2.5 rounded-full bg-orange ring-2 ring-white" />}</span>{label}
    </button>
  );
  return (
    <>
      <nav aria-label="Sort and filter" className="fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 flex items-stretch rounded-full bg-white px-2 shadow-overlay ring-2 ring-navy-100 md:hidden" data-testid="filter-bar">
        {btn('sort', 'Sort', 'sort', f.sort !== 'popular')}
        {btn('size', 'Size', 'ruler', on('size'))}
        {btn('color', 'Colour', 'palette', on('color'))}
        <span aria-hidden className="my-3 w-px bg-navy-100" />
        {btn('all', f.count > 0 ? `Filters (${f.count})` : 'Filters', 'filter', f.count > 0)}
      </nav>
      <p className="sr-only" aria-live="polite">{total} products</p>

      <BottomSheet open={sheet === 'sort'} onClose={() => setSheet(null)} title="Sort by">
        <ul>{SORTS.map((s) => <li key={s.key}><button type="button" aria-pressed={f.sort === s.key} onClick={() => { f.set('sort', s.key === 'popular' ? '' : s.key); setSheet(null); }} className={`flex min-h-12 w-full items-center justify-between text-left text-[15px] ${f.sort === s.key ? 'font-bold text-orange-600' : 'text-navy'}`}>{s.label}{f.sort === s.key && <Icon name="check" size={18} />}</button></li>)}</ul>
      </BottomSheet>
      <BottomSheet open={sheet === 'size'} onClose={() => setSheet(null)} title="Size" footer={footer(() => dSetList('size', []))}>
        {tickList({ k: 'size', values: sortSizes(facets.sizes).map((v) => ({ v })) })}
      </BottomSheet>
      <BottomSheet open={sheet === 'color'} onClose={() => setSheet(null)} title="Colour" footer={footer(() => dSetList('color', []))}>
        {tickList({ k: 'color', swatch: true, values: facets.colors.map((c) => ({ v: c.name, hex: c.hex })) })}
      </BottomSheet>
      <BottomSheet open={sheet === 'all'} onClose={() => setSheet(null)} title="Filters" footer={footer(() => setDraft(new URLSearchParams(f.sp.get('q') ? { q: f.sp.get('q')! } : {})))}>
        <fieldset className="mb-6"><legend className="tk-eyebrow mb-2 text-teal-700">Price</legend><ul className="flex flex-wrap gap-2">{facets.priceRanges.map((r) => <li key={r.key}><button type="button" aria-pressed={draft.get('price') === r.key} onClick={() => dSet('price', r.key)} className={chip(draft.get('price') === r.key)}>{r.label}</button></li>)}</ul></fieldset>
        <fieldset className="mb-6"><legend className="tk-eyebrow mb-2 text-teal-700">Discount</legend><ul className="flex gap-2">{['10', '20', '30'].map((d) => <li key={d}><button type="button" aria-pressed={draft.get('discount') === d} onClick={() => dSet('discount', d)} className={chip(draft.get('discount') === d)}>{d}% or more</button></li>)}</ul></fieldset>
        {facets.brands.length > 0 && <fieldset className="mb-6"><legend className="tk-eyebrow mb-2 text-teal-700">Brand</legend>{tickList({ k: 'brand', values: facets.brands.map((v) => ({ v })) })}</fieldset>}
        {facets.fabrics.length > 0 && <fieldset className="mb-6"><legend className="tk-eyebrow mb-2 text-teal-700">Fabric</legend><ul className="flex flex-wrap gap-2">{facets.fabrics.map((v) => <li key={v}><button type="button" aria-pressed={dList('fabric').includes(v)} onClick={() => dToggle('fabric', v)} className={chip(dList('fabric').includes(v))}>{v}</button></li>)}</ul></fieldset>}
        {facets.occasions.length > 0 && <fieldset className="mb-6"><legend className="tk-eyebrow mb-2 text-teal-700">Occasion</legend><ul className="flex flex-wrap gap-2">{facets.occasions.map((v) => <li key={v}><button type="button" aria-pressed={dList('occasion').includes(v)} onClick={() => dToggle('occasion', v)} className={chip(dList('occasion').includes(v))}>{v}</button></li>)}</ul></fieldset>}
        <label className="flex min-h-12 items-center gap-3 text-[15px]"><input type="checkbox" checked={draft.get('availability') === 'in'} onChange={() => dSet('availability', 'in')} className="h-5 w-5 accent-[var(--color-navy)]" />In stock only</label>
      </BottomSheet>
    </>
  );
}
