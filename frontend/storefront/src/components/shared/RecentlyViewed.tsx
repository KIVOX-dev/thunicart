'use client';
import { useEffect, useState } from 'react';
import { capi } from '@/lib/client-api';
import type { Product, ProductList } from '@/lib/types';
import { ProductCard } from './ProductCard';
import { useWish } from './wish-context';

/** Home page: "Continue browsing", the products looked at lately as one sideways row. Hidden until there are some. */
export function RecentRow() {
  const { recent } = useWish();
  const [items, setItems] = useState<Product[]>([]);
  const key = recent.slice(0, 10).join(',');
  useEffect(() => {
    if (!key) { setItems([]); return; }
    capi<ProductList>('GET', `/catalog/products?ids=${key}&pageSize=12`).then((r) => setItems(key.split(',').map((id) => r.items.find((p) => p.id === id)).filter(Boolean) as Product[])).catch(() => setItems([]));
  }, [key]);
  if (!items.length) return null;
  return (
    <section aria-label="Continue browsing" className="mx-auto max-w-7xl px-4 pt-10 md:px-6 md:pt-14">
      <h2 className="mb-4 text-xl md:text-3xl">Continue browsing</h2>
      <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-4 [scrollbar-width:none] md:mx-0 md:gap-6 md:px-0">
        {items.map((p) => <li key={p.id} className="w-[44vw] shrink-0 snap-start md:w-[calc(20%-20px)]"><ProductCard p={p} /></li>)}
      </ul>
    </section>
  );
}

/** Products this visitor looked at lately, kept on this device. */
export function RecentlyViewed({ excludeId }: { excludeId?: string }) {
  const { recent } = useWish();
  const [items, setItems] = useState<Product[]>([]);
  const ids = recent.filter((x) => x !== excludeId).slice(0, 4);
  const key = ids.join(',');
  useEffect(() => {
    if (!key) { setItems([]); return; }
    capi<ProductList>('GET', `/catalog/products?ids=${key}&pageSize=8`).then((r) => setItems(key.split(',').map((id) => r.items.find((p) => p.id === id)).filter(Boolean) as Product[])).catch(() => setItems([]));
  }, [key]);
  if (!items.length) return null;
  return (
    <section aria-label="Recently viewed" className="mt-12">
      <h2 className="mb-4 text-xl md:text-2xl">Recently viewed</h2>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-6">{items.map((p) => <li key={p.id}><ProductCard p={p} /></li>)}</ul>
    </section>
  );
}
