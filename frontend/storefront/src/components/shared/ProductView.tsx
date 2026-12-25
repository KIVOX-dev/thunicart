'use client';
import { useState } from 'react';
import type { Product } from '@/lib/types';
import { Gallery } from './Gallery';
import { ProductBuy } from './ProductBuy';

/**
 * Pictures and the buying panel share the picked colour, so touching a colour swatch shows only that colour's photos.
 * A colour without photos of its own never borrows another colour's: it gets the general photos that belong to no colour,
 * and if there are none, a plain "no photos for this colour yet" tile.
 */
export function ProductView({ p }: { p: Product }) {
  const [color, setColor] = useState(p.colors[0]?.name ?? '');
  const byColor = p.colorImages ?? {};
  const own = byColor[color] ?? [];
  const taken = new Set(Object.values(byColor).flat());
  const general = p.images.filter((src) => !taken.has(src));
  const images = own.length ? own : general;
  return (
    <>
      <div className="-mx-4 md:mx-0">
      {images.length ? (
        // key: a new colour starts again at its first photo
        <Gallery key={own.length ? color : 'general'} images={images} name={own.length ? `${p.name}, ${color}` : p.name} />
      ) : (
        <div role="img" aria-label={`No photos for ${color} yet`} className="flex aspect-[3/4] items-center justify-center rounded-lg bg-navy-50 p-6 text-center text-sm text-muted" data-testid="no-colour-photos">
          No photos for {color} yet
        </div>
      )}
      </div>
      <ProductBuy p={p} color={color} onColor={setColor} />
    </>
  );
}
