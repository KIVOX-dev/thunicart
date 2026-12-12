import { useEffect, useState } from 'react';
import { formatPaise } from '@thunikart/shared';
import { Button, Checkbox, Field, Input, Select } from '@thunikart/ui';
import { ErrorBanner } from '../ErrorBanner';
import { KeyImage } from '../KeyImage';
import { uploadFile } from '../../features/catalog/use-uploads';
import { OFFER_TYPES, useLookups, useOfferActions, type Offer, type OfferTypeKey, type Panel, type PickedProduct } from '../../features/bogo/use-bogo';
import { ProductPicker, type Chosen } from './ProductPicker';

const rupees = (p: number) => (p ? String(p / 100) : '');
const toPaise = (s: string) => Math.round(Number(s || 0) * 100);
const num = (s: string) => Math.max(0, Math.floor(Number(s || 0)));
const asChosen = (list: { variantId: string; qty: number }[] | undefined, products?: PickedProduct[]): Chosen[] => (list ?? []).map((l) => ({ variantId: l.variantId, qty: l.qty, product: products?.find((p) => p.id === l.variantId) }));

interface Form {
  name: string; title: string; description: string; bannerKey: string; thumbKey: string; offerType: OfferTypeKey; categoryId: string;
  scope: 'variants' | 'category' | 'brand'; buyQty: string; freeQty: string; buyList: Chosen[]; categoryIds: string[]; brandIds: string[];
  freeMode: 'same' | 'specific'; freeList: Chosen[]; grant: 'all' | 'one_of'; selection: 'auto' | 'customer';
  minAmount: string; maxUsage: string; maxPerCustomer: string; maxSets: string; offerStock: string; allowCoupon: boolean; allowLoyalty: boolean; stackDiscounts: boolean;
  pos: boolean; online: boolean; target: string; customerGroups: string; customerIds: string;
  startDate: string; startTime: string; endDate: string; endTime: string; status: 'draft' | 'active';
}
const blank = (panel: Panel): Form => ({
  name: '', title: '', description: '', bannerKey: '', thumbKey: '', offerType: 'bogo_1_1', categoryId: '', scope: 'variants', buyQty: '1', freeQty: '1', buyList: [], categoryIds: [], brandIds: [],
  freeMode: 'same', freeList: [], grant: 'one_of', selection: 'auto', minAmount: '', maxUsage: '', maxPerCustomer: '', maxSets: '', offerStock: '', allowCoupon: true, allowLoyalty: true, stackDiscounts: false,
  pos: panel === 'main', online: true, target: 'all', customerGroups: '', customerIds: '', startDate: '', startTime: '00:00', endDate: '', endTime: '23:59', status: 'draft',
});
const fromOffer = (o: Offer): Form => ({
  ...blank(o.panel), name: o.name, title: o.title, description: o.description, bannerKey: o.bannerKey, thumbKey: o.thumbKey, offerType: o.offerType, categoryId: o.categoryId ?? '',
  scope: o.buy.scope, buyQty: String(o.buy.combo.length ? 1 : o.buy.qty), freeQty: String(o.free.mode === 'same' ? o.free.qty : o.free.items[0]?.qty ?? 1),
  buyList: o.buy.combo.length ? asChosen(o.buy.combo, o.buyProducts) : asChosen(o.buy.variantIds.map((v) => ({ variantId: v, qty: o.buy.qty })), o.buyProducts), categoryIds: o.buy.categoryIds, brandIds: o.buy.brandIds,
  freeMode: o.free.mode, freeList: asChosen(o.free.items, o.freeProducts), grant: o.free.grant, selection: o.free.selection,
  minAmount: rupees(o.minPurchaseAmount), maxUsage: o.maxUsage ? String(o.maxUsage) : '', maxPerCustomer: o.maxUsagePerCustomer ? String(o.maxUsagePerCustomer) : '', maxSets: o.maxSetsPerOrder ? String(o.maxSetsPerOrder) : '', offerStock: o.totalOfferStock ? String(o.totalOfferStock) : '',
  allowCoupon: o.allowCoupon, allowLoyalty: o.allowLoyalty, stackDiscounts: o.stackWithDiscounts, pos: o.channels.includes('POS'), online: o.channels.includes('ONLINE'), target: o.customerTarget,
  customerGroups: o.customerGroups.join(', '), customerIds: o.customerIds.join(', '), startDate: o.startDate, startTime: o.startTime || '00:00', endDate: o.endDate, endTime: o.endTime || '23:59', status: o.status === 'active' ? 'active' : 'draft',
});
const isCombo = (t: OfferTypeKey) => t === 'multi_buy_get_one' || t === 'combination';

function toBody(f: Form, version?: number) {
  const combo = isCombo(f.offerType);
  const free = f.freeMode === 'same' ? { mode: 'same', qty: num(f.freeQty) || 1, items: [], grant: 'one_of', selection: 'auto' } : { mode: 'specific', qty: 1, items: f.freeList.map((c) => ({ variantId: c.variantId, qty: c.qty })), grant: f.grant, selection: f.selection };
  return {
    name: f.name, title: f.title, description: f.description, bannerKey: f.bannerKey, thumbKey: f.thumbKey, offerType: f.offerType, categoryId: f.categoryId || null,
    buy: { scope: combo ? 'variants' : f.scope, qty: num(f.buyQty) || 1, variantIds: combo || f.scope !== 'variants' ? [] : f.buyList.map((c) => c.variantId), categoryIds: f.scope === 'category' ? f.categoryIds : [], brandIds: f.scope === 'brand' ? f.brandIds : [], combo: combo ? f.buyList.map((c) => ({ variantId: c.variantId, qty: c.qty })) : [] },
    free, minPurchaseAmount: toPaise(f.minAmount), maxUsage: num(f.maxUsage), maxUsagePerCustomer: num(f.maxPerCustomer), maxSetsPerOrder: num(f.maxSets), totalOfferStock: num(f.offerStock),
    allowCoupon: f.allowCoupon, allowLoyalty: f.allowLoyalty, stackWithDiscounts: f.stackDiscounts, channels: [f.pos && 'POS', f.online && 'ONLINE'].filter(Boolean),
    customerTarget: f.target, customerGroups: f.customerGroups.split(',').map((s) => s.trim()).filter(Boolean), customerIds: f.customerIds.split(',').map((s) => s.trim()).filter(Boolean),
    startDate: f.startDate || null, startTime: f.startDate ? f.startTime : null, endDate: f.endDate || null, endTime: f.endDate ? f.endTime : null, status: f.status, ...(version !== undefined ? { version } : {}),
  };
}

function ImageUpload({ label, k, onKey }: { label: string; k: string; onKey: (k: string) => void }) {
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  return (
    <div>
      <span className="mb-1 block text-sm font-semibold">{label}</span>
      <div className="flex items-center gap-3">
        <span className="h-16 w-24 overflow-hidden rounded-lg bg-mist">{k ? <KeyImage k={k} alt={label} /> : null}</span>
        <label className="tk-press inline-flex min-h-10 cursor-pointer items-center rounded-full border-2 border-navy px-4 text-sm font-semibold hover:bg-navy hover:text-white">
          {busy ? 'Uploading…' : k ? 'Change' : 'Upload'}
          <input type="file" accept="image/*" className="sr-only" onChange={async (e) => { const file = e.target.files?.[0]; if (!file) return; setBusy(true); setErr(''); try { onKey(await uploadFile(file, 'image', () => undefined)); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } }} />
        </label>
        {k && <button type="button" className="text-sm underline" onClick={() => onKey('')}>Remove</button>}
      </div>
      {err && <p role="alert" className="mt-1 text-xs text-danger">{err}</p>}
    </div>
  );
}

/** The live card, as the customer will see it. */
function Preview({ f }: { f: Form }) {
  const type = OFFER_TYPES.find((t) => t.key === f.offerType)!;
  const bq = isCombo(f.offerType) ? f.buyList.reduce((a, c) => a + c.qty, 0) || 1 : num(f.buyQty) || 1; const fq = num(f.freeQty) || 1;
  const main = f.buyList[0]?.product; const free = f.freeMode === 'same' ? main : f.freeList[0]?.product;
  return (
    <aside aria-label="Offer card preview" className="overflow-hidden rounded-2xl border-2 border-orange bg-white shadow-soft">
      <div className="bg-orange px-4 py-2 text-center text-sm font-extrabold tracking-wide text-navy">BUY {bq} GET {f.freeMode === 'same' ? fq : f.freeList[0]?.qty ?? 1} FREE</div>
      <div className="grid grid-cols-2 gap-2 p-3">
        <div><span className="block aspect-square overflow-hidden rounded-lg bg-mist"><KeyImage k={main?.image} alt="Main product" /></span><p className="mt-1 truncate text-xs font-semibold">{main?.name ?? 'Main product'}</p><p className="text-xs">{main ? formatPaise(main.price) : '—'}</p></div>
        <div className="relative"><span className="absolute left-1 top-1 z-10 rounded bg-teal px-1.5 text-[10px] font-extrabold text-navy">FREE</span><span className="block aspect-square overflow-hidden rounded-lg bg-mist"><KeyImage k={free?.image} alt="Free product" /></span><p className="mt-1 truncate text-xs font-semibold">{free?.name ?? 'Free product'}</p><p className="text-xs"><s className="text-muted">{free ? formatPaise(free.price) : ''}</s> <b>₹0</b></p></div>
      </div>
      <div className="px-3 pb-3"><h3 className="text-base font-bold">{f.title || f.name || 'Offer title'}</h3><p className="text-xs text-muted">{f.description || 'Offer description appears here.'}</p><p className="mt-1 text-[11px] text-muted">{type.label}{f.endDate ? ` · until ${f.endDate}` : ''}</p></div>
    </aside>
  );
}

export function BogoEditor({ panel, offer, onClose }: { panel: Panel; offer?: Offer; onClose: (saved?: Offer) => void }) {
  const [f, setF] = useState<Form>(() => (offer ? fromOffer(offer) : blank(panel)));
  const [error, setError] = useState<string | null>(null); const actions = useOfferActions(panel); const lookups = useLookups();
  useEffect(() => { if (offer) setF(fromOffer(offer)); }, [offer]);
  const up = (p: Partial<Form>) => setF((s) => ({ ...s, ...p }));
  const type = OFFER_TYPES.find((t) => t.key === f.offerType)!;
  const pickType = (k: OfferTypeKey) => { const t = OFFER_TYPES.find((x) => x.key === k)!; up({ offerType: k, buyQty: String(t.buy), freeQty: String(t.free), freeMode: t.same ? 'same' : 'specific', scope: isCombo(k) ? 'variants' : f.scope }); };
  const fixedQty = ['bogo_1_1', 'buy_2_get_1', 'buy_3_get_1', 'buy_2_get_2'].includes(f.offerType);
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const save = async (activate: boolean) => {
    setError(null);
    if (!f.name.trim()) return setError('Enter an offer name.');
    if (!f.pos && !f.online) return setError('Choose where the offer applies: counter, online or both.');
    try {
      const body = toBody({ ...f, status: activate ? 'active' : f.status === 'active' && offer?.status === 'active' ? 'active' : 'draft' }, offer?.version);
      const saved = offer ? await actions.run({ kind: 'update', id: offer.id, body }) : await actions.run({ kind: 'create', body });
      onClose(saved as Offer);
    } catch (e) { setError((e as Error).message); }
  };
  const err = error ?? actions.error;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save(false); }} className="grid gap-6 lg:grid-cols-[1fr_20rem]" aria-label={offer ? `Edit offer ${offer.offerId}` : 'Create BOGO offer'}>
      <div className="flex min-w-0 flex-col gap-5">
        {err && <ErrorBanner message={err} />}
        <section className="grid gap-3 rounded-xl border-2 border-navy-100 p-4 md:grid-cols-2" aria-label="Offer details">
          <h2 className="text-lg md:col-span-2">Offer details</h2>
          <Field label="Offer ID" hint="Made automatically">{(p) => <Input {...p} value={offer?.offerId ?? 'Generated on save'} readOnly />}</Field>
          <Field label="Offer name" required>{(p) => <Input {...p} value={f.name} onChange={(e) => up({ name: e.target.value })} maxLength={120} />}</Field>
          <Field label="Offer title" hint="Shown to customers">{(p) => <Input {...p} value={f.title} onChange={(e) => up({ title: e.target.value })} maxLength={160} />}</Field>
          <Field label="Display category">{(p) => <Select {...p} value={f.categoryId} onChange={(e) => up({ categoryId: e.target.value })}><option value="">None</option>{lookups.data?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field>
          <div className="md:col-span-2"><Field label="Offer description">{(p) => <textarea {...p} value={f.description} onChange={(e) => up({ description: e.target.value })} rows={2} maxLength={1000} className="min-h-20 w-full rounded border-2 border-navy-100 p-2 text-sm" />}</Field></div>
          <ImageUpload label="Offer banner image" k={f.bannerKey} onKey={(k) => up({ bannerKey: k })} />
          <ImageUpload label="Offer thumbnail image" k={f.thumbKey} onKey={(k) => up({ thumbKey: k })} />
        </section>

        <section className="flex flex-col gap-3 rounded-xl border-2 border-navy-100 p-4" aria-label="Offer type and products">
          <h2 className="text-lg">Offer type and products</h2>
          <Field label="Offer type" required>{(p) => <Select {...p} value={f.offerType} onChange={(e) => pickType(e.target.value as OfferTypeKey)}>{OFFER_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Select>}</Field>
          {!isCombo(f.offerType) && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Main products by">{(p) => <Select {...p} value={f.scope} onChange={(e) => up({ scope: e.target.value as Form['scope'] })}><option value="variants">Specific products</option><option value="category">Category</option><option value="brand">Brand</option></Select>}</Field>
              <Field label="Purchase quantity" hint={fixedQty ? 'Fixed by the offer type' : 'Units that earn the free goods'}>{(p) => <Input {...p} type="number" min={1} value={f.buyQty} readOnly={fixedQty} onChange={(e) => up({ buyQty: e.target.value })} />}</Field>
              <Field label="Free quantity" hint={fixedQty ? 'Fixed by the offer type' : undefined}>{(p) => <Input {...p} type="number" min={1} value={f.freeMode === 'same' ? f.freeQty : String(f.freeList[0]?.qty ?? 1)} readOnly={fixedQty || f.freeMode === 'specific'} onChange={(e) => up({ freeQty: e.target.value })} />}</Field>
            </div>
          )}
          {(isCombo(f.offerType) || f.scope === 'variants') && <ProductPicker label={isCombo(f.offerType) ? 'Products that must be bought together' : 'Main product(s)'} chosen={f.buyList} onChange={(buyList) => up({ buyList })} withQty={isCombo(f.offerType)} hint={isCombo(f.offerType) ? 'Every product listed must be bought, in its quantity.' : 'Buying any of these earns the free goods.'} />}
          {!isCombo(f.offerType) && f.scope === 'category' && <fieldset className="rounded-xl border-2 border-navy-100 p-3"><legend className="px-1 text-sm font-bold">Categories</legend><div className="flex flex-wrap gap-3">{lookups.data?.categories.map((c) => <Checkbox key={c.id} label={c.name} checked={f.categoryIds.includes(c.id)} onChange={() => up({ categoryIds: toggle(f.categoryIds, c.id) })} />)}</div></fieldset>}
          {!isCombo(f.offerType) && f.scope === 'brand' && <fieldset className="rounded-xl border-2 border-navy-100 p-3"><legend className="px-1 text-sm font-bold">Brands</legend><div className="flex flex-wrap gap-3">{lookups.data?.brands.map((b) => <Checkbox key={b.id} label={b.name} checked={f.brandIds.includes(b.id)} onChange={() => up({ brandIds: toggle(f.brandIds, b.id) })} />)}</div></fieldset>}
          <Field label="Free product">{(p) => <Select {...p} value={f.freeMode} disabled={['bogo_1_1', 'buy_2_get_1', 'buy_3_get_1', 'buy_2_get_2', 'buy_x_get_y'].includes(f.offerType) ? false : false} onChange={(e) => up({ freeMode: e.target.value as Form['freeMode'] })}><option value="same">Same as the product bought</option><option value="specific">Choose specific free product(s)</option></Select>}</Field>
          {f.freeMode === 'specific' && (
            <>
              <ProductPicker label="Free product(s)" chosen={f.freeList} onChange={(freeList) => up({ freeList })} hint="Each has its own free quantity. The free product's price becomes ₹0 on the bill." />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="When several free products are listed">{(p) => <Select {...p} value={f.grant} onChange={(e) => up({ grant: e.target.value as Form['grant'] })}><option value="one_of">Give one of them</option><option value="all">Give all of them</option></Select>}</Field>
                {f.grant === 'one_of' && <Field label="Who picks the free product">{(p) => <Select {...p} value={f.selection} onChange={(e) => up({ selection: e.target.value as Form['selection'] })}><option value="auto">System picks (first in stock)</option><option value="customer">Customer or cashier picks</option></Select>}</Field>}
              </div>
            </>
          )}
        </section>

        <section className="grid gap-3 rounded-xl border-2 border-navy-100 p-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Rules and limits">
          <h2 className="text-lg sm:col-span-2 lg:col-span-3">Rules and limits</h2>
          <Field label="Minimum purchase amount (₹)" hint="On the qualifying products">{(p) => <Input {...p} type="number" min={0} value={f.minAmount} onChange={(e) => up({ minAmount: e.target.value })} />}</Field>
          <Field label="Maximum offer usage" hint="0 or empty = unlimited">{(p) => <Input {...p} type="number" min={0} value={f.maxUsage} onChange={(e) => up({ maxUsage: e.target.value })} />}</Field>
          <Field label="Maximum usage per customer">{(p) => <Input {...p} type="number" min={0} value={f.maxPerCustomer} onChange={(e) => up({ maxPerCustomer: e.target.value })} />}</Field>
          <Field label="Total offer stock" hint="Free units this offer may give away">{(p) => <Input {...p} type="number" min={0} value={f.offerStock} onChange={(e) => up({ offerStock: e.target.value })} />}</Field>
          <Field label="Maximum per bill or order">{(p) => <Input {...p} type="number" min={0} value={f.maxSets} onChange={(e) => up({ maxSets: e.target.value })} />}</Field>
          <div className="flex flex-col justify-end gap-2"><Checkbox label="Can be used with a coupon" checked={f.allowCoupon} onChange={(e) => up({ allowCoupon: e.target.checked })} /><Checkbox label="Can be used with loyalty points" checked={f.allowLoyalty} onChange={(e) => up({ allowLoyalty: e.target.checked })} /><Checkbox label="Allow on already discounted items" checked={f.stackDiscounts} onChange={(e) => up({ stackDiscounts: e.target.checked })} /></div>
        </section>

        <section className="grid gap-3 rounded-xl border-2 border-navy-100 p-4 md:grid-cols-2" aria-label="Where and who">
          <h2 className="text-lg md:col-span-2">Sales channel and customers</h2>
          <fieldset><legend className="mb-1 text-sm font-semibold">Applicable sales channel</legend>
            <div className="flex flex-wrap gap-4">{panel === 'main' && <Checkbox label="Counter (POS billing)" checked={f.pos} onChange={(e) => up({ pos: e.target.checked })} />}<Checkbox label="Online store" checked={f.online} onChange={(e) => up({ online: e.target.checked })} /></div>
            {panel === 'online' && <p className="mt-1 text-xs text-muted">The online admin makes online-only offers. Use the main admin for counter or combined offers.</p>}
          </fieldset>
          <Field label="Customers">{(p) => <Select {...p} value={f.target} onChange={(e) => up({ target: e.target.value })}><option value="all">All customers</option><option value="selected">Selected customers</option><option value="new">New customers</option><option value="existing">Existing customers</option><option value="group">Customer groups</option><option value="loyalty">Loyalty members</option><option value="first_order">First purchase customers</option></Select>}</Field>
          {f.target === 'group' && <Field label="Customer groups" hint="Separate with commas, e.g. Retail Walk-in, B2B Trade">{(p) => <Input {...p} value={f.customerGroups} onChange={(e) => up({ customerGroups: e.target.value })} />}</Field>}
          {f.target === 'selected' && <Field label="Customer ids" hint="Separate with commas">{(p) => <Input {...p} value={f.customerIds} onChange={(e) => up({ customerIds: e.target.value })} />}</Field>}
        </section>

        <section className="grid gap-3 rounded-xl border-2 border-navy-100 p-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Schedule">
          <h2 className="text-lg sm:col-span-2 lg:col-span-4">Offer validity (India time)</h2>
          <Field label="Start date">{(p) => <Input {...p} type="date" value={f.startDate} onChange={(e) => up({ startDate: e.target.value })} />}</Field>
          <Field label="Start time">{(p) => <Input {...p} type="time" value={f.startTime} onChange={(e) => up({ startTime: e.target.value })} disabled={!f.startDate} />}</Field>
          <Field label="End date">{(p) => <Input {...p} type="date" value={f.endDate} min={f.startDate || undefined} onChange={(e) => up({ endDate: e.target.value })} />}</Field>
          <Field label="End time">{(p) => <Input {...p} type="time" value={f.endTime} onChange={(e) => up({ endTime: e.target.value })} disabled={!f.endDate} />}</Field>
          <p className="text-xs text-muted sm:col-span-2 lg:col-span-4">An active offer switches on at its start time and off at its end time by itself. Leave the start empty to begin as soon as it is activated.</p>
        </section>

        <div className="sticky bottom-0 z-10 flex flex-wrap justify-end gap-2 border-t border-line bg-white/95 py-3 backdrop-blur">
          <Button onClick={() => onClose()}>Cancel</Button>
          <Button type="submit" loading={actions.busy}>{offer ? 'Save changes' : 'Save as draft'}</Button>
          <Button variant="primary" loading={actions.busy} onClick={() => save(true)}>{offer ? 'Save and activate' : 'Create and activate'}</Button>
        </div>
      </div>
      <div className="lg:sticky lg:top-4 lg:self-start"><h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-muted">Customer card preview</h2><Preview f={f} /><p className="mt-2 text-xs text-muted">{type.label}</p></div>
    </form>
  );
}
export type { PickedProduct };
