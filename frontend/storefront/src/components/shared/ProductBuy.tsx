'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal, useToast } from '@thunikart/ui';
import { capi } from '@/lib/client-api';
import { formatPaise, nameWithoutBrand } from '@/lib/format';
import type { DeliveryCheck, Product } from '@/lib/types';
import { Icon } from './Icon';
import { Photo, isDrawnArt } from './Photo';
import { usePincode } from './DeliverTo';
import { useCart } from './cart-context';
import { useWish } from './wish-context';

/**
 * The buying panel: share / wishlist / compare, the name, the price line (MRP struck, price, saving), colour tiles with that colour's photo,
 * sizes (sold out sizes are crossed out, never hidden), Add to bag, a delivery check that remembers the pincode, and the store's promises.
 * On a phone, Add to bag and the wishlist stay in a bar at the bottom.
 */
export function ProductBuy({ p, color: picked, onColor }: { p: Product; color?: string; onColor?: (c: string) => void }) {
  const cart = useCart();
  const wish = useWish();
  const router = useRouter();
  const { toast } = useToast();
  const savedPin = usePincode();
  // The colour can be held by the page (so the photos follow it) or kept here.
  const [own, setOwn] = useState(p.colors[0]!.name);
  const color = picked ?? own;
  const setColor = (c: string) => { setOwn(c); onColor?.(c); };
  const [size, setSize] = useState<string>('');
  const [pin, setPin] = useState('');
  const [dc, setDc] = useState<DeliveryCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [chart, setChart] = useState(false);
  const [notify, setNotify] = useState('');
  const [notified, setNotified] = useState(false);
  const [warn, setWarn] = useState<string | null>(null);
  useEffect(() => { wish.seen(p.id); }, [p.id]);
  const sizes = useMemo(() => [...new Set(p.variants.map((v) => v.size))], [p]);
  const variantFor = (s: string, c = color) => p.variants.find((v) => v.size === s && v.color === c);
  const only = sizes.length === 1 ? sizes[0]! : '';
  const chosen = size || only ? variantFor(size || only) : undefined;
  // The size and colour picked, else the first size of the picked colour (in stock if any). The item code and price follow it.
  const shown = chosen ?? p.variants.find((v) => v.color === color && v.stock > 0) ?? p.variants.find((v) => v.color === color) ?? p.variants[0]!;
  const colorSoldOut = !p.variants.some((v) => v.color === color && v.stock > 0);
  const liked = wish.has(p.id);
  const compared = wish.compare.includes(p.id);
  const price = shown.offer ?? shown.price;
  const pct = shown.mrp > price ? Math.round(((shown.mrp - price) / shown.mrp) * 100) : 0;

  const check = async (code = pin) => { setChecking(true); try { const d = await capi<DeliveryCheck>('GET', `/delivery/check?pincode=${code}`); setDc(d); if (d.ok) savedPin.save(code, d.city); } finally { setChecking(false); } };
  // The pincode set in the header (or on another product) is checked straight away.
  useEffect(() => { if (savedPin.pin && !pin) { setPin(savedPin.pin); void check(savedPin.pin); } }, [savedPin.pin]);
  const requireSize = () => { if (!chosen) { setWarn('Choose a size first.'); toast('Choose a size first', 'error'); document.getElementById('size-picker')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return null; } if (chosen.stock < 1) { setWarn('This size is sold out.'); return null; } setWarn(null); return chosen; };
  const add = () => { const v = requireSize(); if (v) { cart.add(v.id); toast(`Added ${p.name} to your bag`, 'success'); } };
  const buy = () => { const v = requireSize(); if (v) { cart.add(v.id); cart.setDrawerOpen(false); router.push('/checkout'); } };
  const share = async () => {
    const data = { title: p.name, text: `${p.name} on Thunikart`, url: window.location.href };
    try { if (navigator.share) await navigator.share(data); else { await navigator.clipboard.writeText(data.url); toast('Link copied', 'success'); } } catch { /* cancelled */ }
  };
  const stockMsg = chosen ? (chosen.stock < 1 ? 'Out of stock' : chosen.stock <= 3 ? `Only ${chosen.stock} left` : 'In stock') : colorSoldOut ? 'Out of stock in this colour' : p.lowStock ? 'Selling fast' : 'In stock';
  const stockTone = stockMsg.startsWith('Out') ? 'text-danger' : stockMsg.startsWith('Only') || stockMsg === 'Selling fast' ? 'text-warning' : 'text-teal-700';
  const tool = 'tk-press flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-navy-50 text-sm font-semibold text-navy hover:bg-navy-100';

  return (
    <div className="flex flex-col gap-5 md:sticky md:top-36 md:h-fit">
      <div className="flex gap-2">
        <button type="button" onClick={share} className={tool} aria-label="Share"><Icon name="share" size={18} /><span className="hidden sm:inline">Share</span></button>
        <button type="button" onClick={() => wish.toggle(p.id)} aria-pressed={liked} className={tool}><Icon name="heart" size={18} className={liked ? 'fill-orange text-orange' : ''} />{liked ? 'In your wishlist' : 'Add to wishlist'}</button>
        <button type="button" onClick={() => wish.toggleCompare(p.id)} aria-pressed={compared} className={`${tool} max-w-[7.5rem]`}><Icon name="compare" size={18} />{compared ? 'Added' : 'Compare'}</button>
      </div>

      <div>
        <h1 className="text-xl leading-snug md:text-3xl"><span className="font-extrabold">{p.brand || 'Thunikart'}</span> <span className="font-normal text-navy/90">{p.brand ? nameWithoutBrand(p.name, p.brand) : p.name}</span></h1>
        <p className="mt-1 text-[11px] font-medium uppercase tracking-wider text-muted" data-testid="item-code" aria-live="polite">{shown.barcode || p.code}</p>
      </div>

      <div>
        <p className="flex flex-wrap items-baseline gap-x-2 text-2xl md:text-3xl">
          {pct > 0 && <span className="text-base text-muted">MRP <s aria-label={`MRP ${formatPaise(shown.mrp)}`}>{formatPaise(shown.mrp)}</s></span>}
          <span className="font-extrabold" data-testid="price">{formatPaise(price)}</span>
          {pct > 0 && <span className="text-base font-bold text-orange-600">({pct}% OFF)</span>}
        </p>
        <p className="mt-0.5 text-xs text-muted">Inclusive of all taxes</p>
        <p role="status" className={`mt-2 flex items-center gap-1 text-sm font-semibold ${stockTone}`} data-testid="stock-message"><Icon name={stockMsg.startsWith('Out') ? 'close' : 'check'} size={16} />{stockMsg}</p>
      </div>

      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm">Colour: <span className="font-bold normal-case tracking-normal">{color}</span></legend>
        <ul className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1 pt-1 [scrollbar-width:none]">
          {p.colors.map((c) => {
            const pic = p.colorImages?.[c.name]?.[0];
            const on = color === c.name;
            return (
              <li key={c.name} className="w-[72px] shrink-0">
                <button type="button" aria-pressed={on} aria-label={`Colour ${c.name}`} onClick={() => { setColor(c.name); setSize(''); }} className="tk-press flex w-full flex-col items-center gap-1">
                  <span className={`relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl border-2 ${on ? 'border-navy ring-2 ring-navy/20' : 'border-navy-100'}`} style={pic && !isDrawnArt(pic) ? undefined : { background: c.hex }}>
                    {pic && !isDrawnArt(pic) && <Photo src={pic} alt="" width={72} height={72} className="h-full w-full object-cover" />}
                    {on && <span className="absolute inset-0 flex items-center justify-center bg-navy/30 text-white"><Icon name="check" size={24} /></span>}
                  </span>
                  <span className={`line-clamp-2 text-center text-[12px] leading-tight ${on ? 'font-bold' : 'text-navy/80'}`}>{c.name}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </fieldset>

      <fieldset id="size-picker" className="min-w-0">
        <div className="mb-2 flex items-center justify-between">
          <legend className="text-sm">Size{(size || only) && <>: <span className="font-bold">{size || only}</span></>}{chosen && chosen.stock > 0 && chosen.stock <= 3 && <span className="ml-1 text-xs font-semibold text-orange-600">({chosen.stock} left)</span>}</legend>
          <button type="button" onClick={() => setChart(true)} className="flex min-h-11 items-center gap-1 text-xs font-bold text-orange-600"><Icon name="ruler" size={16} />Size chart</button>
        </div>
        <ul className="flex flex-wrap gap-2">{sizes.map((s) => { const v = variantFor(s); const out = !v || v.stock < 1; return (
          <li key={s}><button type="button" aria-pressed={(size || only) === s} aria-disabled={out} aria-label={out ? `Size ${s}, sold out` : `Size ${s}`} onClick={() => { if (!out) { setSize(s); setWarn(null); } }} className={`tk-press relative flex h-12 min-w-12 items-center justify-center rounded-full border-2 px-4 text-sm ${size === s ? 'border-navy bg-navy font-bold text-white' : 'border-navy-100 bg-white'} ${out ? 'cursor-not-allowed text-muted line-through decoration-2' : 'hover:border-navy'}`}>{s}</button></li>
        ); })}</ul>
        {warn && <p role="alert" className="mt-2 text-sm text-danger">{warn}</p>}
      </fieldset>

      {stockMsg.startsWith('Out') && (
        <form onSubmit={(e) => { e.preventDefault(); if (/^\S+@\S+\.\S+$/.test(notify)) setNotified(true); }} className="rounded-2xl border-2 border-navy-100 bg-navy-50 p-3" aria-label="Notify me">
          <label htmlFor="notify" className="text-xs font-medium">Tell me when it is back</label>
          <div className="mt-2 flex gap-2"><input id="notify" type="email" value={notify} onChange={(e) => setNotify(e.target.value)} className="min-h-11 w-full rounded-xl border-2 border-navy-100 px-4 text-base focus:border-teal focus:outline-none" placeholder="Your email" /><button type="submit" className="tk-press min-h-11 rounded-xl border-2 border-navy px-4 text-sm font-semibold">Notify me</button></div>
          {notified && <p role="status" className="mt-1 text-xs">Thank you. We will email you when it is back.</p>}
        </form>
      )}

      <div className="hidden gap-3 md:flex">
        <button type="button" onClick={add} className="tk-press flex min-h-14 flex-[2] items-center justify-center gap-2 rounded-xl bg-orange text-base font-extrabold text-navy shadow-soft hover:bg-navy hover:text-white" aria-label="Add to cart"><Icon name="bag" size={20} />Add to bag</button>
        <button type="button" onClick={buy} className="tk-press min-h-14 flex-1 rounded-xl border-2 border-navy text-base font-bold hover:bg-navy hover:text-white">Buy now</button>
      </div>

      <section aria-label="Delivery" className="flex flex-col gap-3">
        <h2 className="text-base">Check delivery</h2>
        <form onSubmit={(e) => { e.preventDefault(); void check(); }} aria-label="Delivery check" className="flex min-h-12 items-center gap-2 rounded-xl border-2 border-navy-100 pl-3 pr-1 focus-within:border-teal">
          <Icon name="pin" size={18} className="shrink-0 text-muted" />
          <label htmlFor="pin" className="sr-only">Check delivery</label>
          <input id="pin" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder="Enter pincode" className="min-w-0 flex-1 bg-transparent text-base focus:outline-none" />
          <button type="submit" disabled={checking || pin.length !== 6} className="min-h-10 rounded-lg px-3 text-sm font-bold text-orange-600 disabled:text-muted">{checking ? 'Checking…' : 'Check'}</button>
        </form>
        {dc && <p role="status" className={`text-sm ${dc.ok ? 'text-navy' : 'text-danger'}`} data-testid="delivery-message">{dc.ok ? `${dc.city}: ${dc.message}` : dc.message}</p>}
        <ul className="flex flex-col gap-2 text-sm">
          <li className="flex items-center gap-3 rounded-xl border-2 border-navy-50 p-3"><Icon name="truck" size={20} className="text-teal-700" /><span><b>{dc?.ok ? `Delivery in about ${dc.days} days` : 'Fast delivery'}</b>{dc?.ok ? (dc.fee ? ` · ${formatPaise(dc.fee)} shipping` : ' · Free shipping') : ' across India'}</span></li>
          <li className="flex items-center gap-3 px-3"><Icon name="cash" size={20} className="text-teal-700" /><span><b>Pay on delivery</b> {dc ? (dc.cod ? 'is available' : 'is not available here') : 'might be available'}</span></li>
        </ul>
      </section>

      <section aria-label="Our promise" className="grid grid-cols-3 gap-2 rounded-2xl bg-gradient-to-r from-teal-50 to-orange-50 p-3 text-center text-[12px] font-semibold">
        <p className="flex flex-col items-center gap-1"><Icon name="shield" size={24} className="text-teal-700" />Genuine product</p>
        <p className="flex flex-col items-center gap-1"><Icon name="check" size={24} className="text-teal-700" />Quality checked</p>
        <p className="flex flex-col items-center gap-1"><Icon name="returns" size={24} className="text-teal-700" />7 day exchange</p>
      </section>

      {/* Phones: the wishlist and Add to bag stay at the bottom of the screen (the main tabs are hidden here). */}
      <div aria-hidden className="h-16 md:hidden" />
      <div className="fixed inset-x-0 bottom-0 z-50 flex items-center gap-2 border-t-2 border-navy-50 bg-white px-3 pb-[max(0.6rem,env(safe-area-inset-bottom))] pt-2.5 shadow-overlay md:hidden" data-testid="buy-bar">
        <button type="button" onClick={() => wish.toggle(p.id)} aria-pressed={liked} aria-label={liked ? 'Remove from wishlist' : 'Save to wishlist'} className="tk-press flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-navy-100"><Icon name="heart" size={22} className={liked ? 'fill-orange text-orange' : ''} /></button>
        <p className="min-w-0 shrink-0 leading-tight"><span className="block text-lg font-extrabold">{formatPaise(price)}</span><span className="block text-[11px] text-muted">{chosen ? `Size ${chosen.size}` : 'Pick a size'}</span></p>
        <button type="button" onClick={add} className="tk-press flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-orange px-3 text-base font-extrabold text-navy shadow-soft" aria-label="Add to cart"><Icon name="bag" size={20} />Add to bag</button>
      </div>

      <Modal open={chart} onClose={() => setChart(false)} title="Size chart">
        {p.sizeChartImage ? (
          /\.pdf(\?|$)/i.test(p.sizeChartImage)
            ? <a href={p.sizeChartImage} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold underline">Open the size chart (PDF)</a>
            : <a href={p.sizeChartImage} target="_blank" rel="noreferrer" aria-label="Open the size chart full size" className="block"><img src={p.sizeChartImage} alt={`Size chart for ${p.name}`} className="max-h-[70vh] w-full rounded-lg bg-white object-contain" data-testid="size-chart-image" /></a>
        ) : p.sizeChart.length === 0 ? <p className="text-sm">This item is one size.</p> : (
          <table className="w-full text-sm"><caption className="sr-only">Size chart</caption><thead><tr className="border-b-2 border-navy-100 text-left"><th className="py-2">Size</th><th>Chest</th><th>Length</th></tr></thead><tbody>{p.sizeChart.map((r) => <tr key={r.size} className="border-b-2 border-navy-100"><td className="py-2 font-medium">{r.size}</td><td>{r.chest}</td><td>{r.length}</td></tr>)}</tbody></table>
        )}
      </Modal>
    </div>
  );
}
