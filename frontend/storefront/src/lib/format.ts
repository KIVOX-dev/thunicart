export { formatPaise } from '@thunikart/shared';

/** The product name without the brand in front ("Prithivi Prency Bra" by Prithivi → "Prency Bra"), for places that show the brand in bold beside it. */
export const nameWithoutBrand = (name: string, brand?: string | null) => {
  const b = (brand ?? '').trim();
  if (!b || !name.toLowerCase().startsWith(b.toLowerCase() + ' ')) return name;
  return name.slice(b.length).trim() || name;
};
