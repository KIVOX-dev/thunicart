'use client';
import { useState } from 'react';
import type { Product } from '@/lib/types';
import { Gallery } from './Gallery';
import { ProductBuy } from './ProductBuy';

/** Pictures and the buying panel share the picked colour, so touching a colour swatch shows that colour's photos. A colour without its own photos shows all of them. */
export function ProductView({ p }: { p: Product }) {
  const [color, setColor] = useState(p.colors[0]?.name ?? '');
  const own = p.colorImages?.[color];
  const images = own?.length ? own : p.images;
  return (
    <>
      {/* key: a new colour starts again at its first photo */}
      <Gallery key={own?.length ? color : 'all'} images={images} name={own?.length ? `${p.name}, ${color}` : p.name} />
      <ProductBuy p={p} color={color} onColor={setColor} />
    </>
  );
}
