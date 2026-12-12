import { useMemo, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import { Button, Checkbox, Input, Select } from '@thunikart/ui';
import { ErrorBanner } from '../ErrorBanner';
import { ProductPicker, type Chosen } from '../bogo/ProductPicker';
import { useLookups } from '../../features/bogo/use-bogo';
import { generateCode, msgOf, useCouponActions, useCustomerSearch, type Coupon, type CouponKind, type DiscountType } from '../../features/coupons/use-coupons';

const TZ = 'Asia/Kolkata';
const rupees = (p: number | null | undefined) => (p ? String(p / 100) : '');
const toPaise = (s: string) => Math.round(Number(s || 0) * 100);
const whole = (s: string) => Math.max(0, Math.floor(Number(s || 0)));
/** The shop works in Indian time: a date and time typed here is that moment in India. */
const toIso = (date: string, time: string) => (date ? new Date(`${date}T${/^\d{2}:\d{2}$/.test(time) ? time : '00:00'}:00+05:30`).toISOString() : null);
function istParts(iso: string | null) {
  if (!iso) return { date: '', time: '' };
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
}

interface CustomerRow { customerId: string; name: string; mobile: string; usageLimit: string }
interface Form {
  name: string; description: string; code: string; autoCode: boolean; codePrefix: string; kind: CouponKind; type: DiscountType; value: string; maxDiscount: string;
  buyQty: string; getQty: string; firstOrderKind: 'flat' | 'percent'; minCartValue: string; usageLimitTotal: string; usageLimitPerCustomer: string;
  startDate: string; startTime: string; endDate: string; endTime: string; channel: 'both' | 'POS' | 'ONLINE';
  includeProducts: Chosen[]; excludeProducts: Chosen[]; includeCategoryIds: string[]; excludeCategoryIds: string[];
  customers: CustomerRow[]; active: boolean; allowCombination: boolean; restoreOnCancel: boolean; restoreOnRefund: boolean;
}
const blank = (): Form => ({
  name: '', description: '', code: '', autoCode: false, codePrefix: '', kind: 'general', type: 'percent', value: '', maxDiscount: '', buyQty: '', getQty: '', firstOrderKind: 'percent',
  minCartValue: '', usageLimitTotal: '', usageLimitPerCustomer: '', startDate: '', startTime: '00:00', endDate: '', endTime: '23:59', channel: 'both',
  includeProducts: [], excludeProducts: [], includeCategoryIds: [], excludeCategoryIds: [], customers: [], active: true, allowCombination: false, restoreOnCancel: true, restoreOnRefund: false,
});
const percentish = (f: Pick<Form, 'type' | 'firstOrderKind'>) => f.type === 'percent' || (f.type === 'first_order' && f.firstOrderKind === 'percent');
function fromCoupon(c: Coupon): Form {
  const s = istParts(c.startsAt), e = istParts(c.endsAt);
  return {
    ...blank(), name: c.name, description: c.description, code: c.code, kind: c.kind, type: c.type, value: percentish(c) ? String(c.value) : rupees(c.value), maxDiscount: rupees(c.maxDiscount),
    buyQty: c.buyQty ? String(c.buyQty) : '', getQty: c.getQty ? String(c.getQty) : '', firstOrderKind: c.firstOrderKind, minCartValue: rupees(c.minCartValue),
    usageLimitTotal: c.usageLimitTotal ? String(c.usageLimitTotal) : '', usageLimitPerCustomer: c.usageLimitPerCustomer ? String(c.usageLimitPerCustomer) : '',
    startDate: s.date, startTime: s.time || '00:00', endDate: e.date, endTime: e.time || '23:59', channel: c.channels.length === 2 ? 'both' : c.channels[0]!,
    includeProducts: (c.includeProducts ?? []).map((p) => ({ variantId: p.id, qty: 1, product: p })), excludeProducts: (c.excludeProducts ?? []).map((p) => ({ variantId: p.id, qty: 1, product: p })),
    includeCategoryIds: c.includeCategoryIds, excludeCategoryIds: c.excludeCategoryIds,
    customers: (c.customers ?? []).map((x) => ({ customerId: x.customerId, name: x.name, mobile: x.mobile, usageLimit: x.usageLimit ? String(x.usageLimit) : '' })),
    active: c.active, allowCombination: c.allowCombination, restoreOnCancel: c.restoreOnCancel, restoreOnRefund: c.restoreOnRefund,
  };
}
function toBody(f: Form, existing?: Coupon) {
  const value = percentish(f) ? Number(f.value || 0) : toPaise(f.value);
  return {
    name: f.name.trim(), description: f.description.trim(), ...(f.code.trim() ? { code: f.code.trim().toUpperCase() } : {}), ...(existing ? {} : { autoCode: f.autoCode || !f.code.trim(), codePrefix: f.codePrefix }),
    kind: f.kind, type: f.type, value, maxDiscount: f.maxDiscount ? toPaise(f.maxDiscount) : null, buyQty: whole(f.buyQty), getQty: whole(f.getQty), firstOrderKind: f.firstOrderKind,
    minCartValue: toPaise(f.minCartValue), usageLimitTotal: whole(f.usageLimitTotal), usageLimitPerCustomer: whole(f.usageLimitPerCustomer),
    startsAt: toIso(f.startDate, f.startTime), endsAt: toIso(f.endDate, f.endTime), channels: f.channel === 'both' ? ['POS', 'ONLINE'] : [f.channel],
    includeVariantIds: f.includeProducts.map((p) => p.variantId), excludeVariantIds: f.excludeProducts.map((p) => p.variantId), includeCategoryIds: f.includeCategoryIds, excludeCategoryIds: f.excludeCategoryIds,
    customers: f.kind === 'individual' ? f.customers.map((c) => ({ customerId: c.customerId, usageLimit: whole(c.usageLimit) })) : [],
    active: f.active, allowCombination: f.allowCombination, restoreOnCancel: f.restoreOnCancel, restoreOnRefund: f.restoreOnRefund, ...(existing ? { version: existing.version } : {}),
  };
}

const lbl = 'text-xs font-semibold';
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <fieldset className="rounded-xl border-2 border-navy-100 p-4"><legend className="px-1 text-sm font-bold">{title}</legend><div className="grid gap-3 md:grid-cols-2">{children}</div></fieldset>;
}

function CategoryChooser({ label, ids, onChange, options }: { label: string; ids: string[]; onChange: (v: string[]) => void; options: { id: string; name: string }[] }) {
  const [q, setQ] = useState(''); const shown = options.filter((o) => o.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="md:col-span-1">
      <span className={lbl}>{label}</span>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter categories" aria-label={`${label}: filter`} className="mt-1" />
      <ul className="mt-1 max-h-40 overflow-y-auto rounded border border-line p-2" aria-label={label}>
        {shown.length === 0 && <li className="text-xs text-muted">No category.</li>}
        {shown.map((o) => <li key={o.id}><Checkbox label={o.name} checked={ids.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...ids, o.id] : ids.filter((x) => x !== o.id))} /></li>)}
      </ul>
      {ids.length > 0 && <p className="mt-1 text-xs">{ids.length} chosen · <button type="button" className="underline" onClick={() => onChange([])}>clear</button></p>}
    </div>
  );
}

function CustomerChooser({ rows, onChange, error }: { rows: CustomerRow[]; onChange: (r: CustomerRow[]) => void; error?: string }) {
  const [q, setQ] = useState(''); const res = useCustomerSearch(q);
  const has = (id: string) => rows.some((r) => r.customerId === id);
  return (
    <div className="md:col-span-2">
      <span className={lbl}>Customers who may use this coupon</span>
      <div className="relative mt-1"><Search aria-hidden size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, mobile number or customer ID" aria-label="Search customers" className="pl-9" /></div>
      {q.trim().length >= 2 && (
        <ul className="mt-1 max-h-48 overflow-y-auto rounded border border-line" aria-label="Matching customers" aria-busy={res.isFetching}>
          {res.data?.items.length === 0 && <li className="p-2 text-sm text-muted">No customer matches.</li>}
          {res.data?.items.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-2 border-b border-line p-2 text-sm last:border-0">
              <span><b>{c.name}</b> · {c.mobile}{c.code ? ` · ${c.code}` : ''}</span>
              <Button size="sm" disabled={has(c.id)} onClick={() => onChange([...rows, { customerId: c.id, name: c.name, mobile: c.mobile, usageLimit: '' }])}>{has(c.id) ? 'Added' : 'Add'}</Button>
            </li>
          ))}
        </ul>
      )}
      <ul className="mt-2 flex flex-col gap-1" aria-label="Chosen customers">
        {rows.length === 0 && <li className={`text-sm ${error ? 'font-semibold text-danger' : 'text-muted'}`}>{error ?? 'No customer chosen yet.'}</li>}
        {rows.map((r) => (
          <li key={r.customerId} className="flex flex-wrap items-center gap-2 rounded bg-teal-50 p-2 text-sm">
            <span className="flex-1"><b>{r.name}</b> · {r.mobile}</span>
            <label className="text-xs font-semibold">Uses allowed <Input type="number" min={0} value={r.usageLimit} placeholder="Default" onChange={(e) => onChange(rows.map((x) => (x.customerId === r.customerId ? { ...x, usageLimit: e.target.value } : x)))} className="!min-h-9 w-24" aria-label={`Uses allowed for ${r.name}`} /></label>
            <button type="button" className="tk-press grid h-9 w-9 place-items-center rounded-full hover:bg-white" onClick={() => onChange(rows.filter((x) => x.customerId !== r.customerId))} aria-label={`Remove ${r.name}`}><X aria-hidden size={16} /></button>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted">Leave “Uses allowed” empty to use the per-customer limit below (empty there too means no limit).</p>
    </div>
  );
}

/** Create or edit a coupon. Every rule is checked again on the server; this form only guides. */
export function CouponEditor({ coupon, onClose }: { coupon?: Coupon; onClose: (saved?: Coupon) => void }) {
  const [f, setF] = useState<Form>(() => (coupon ? fromCoupon(coupon) : blank()));
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const actions = useCouponActions(); const lookups = useLookups('coupons'); const [genBusy, setGenBusy] = useState(false); const [genErr, setGenErr] = useState('');
  const fieldErr = useMemo(() => Object.fromEntries(actions.fieldErrors.map((e) => [e.path.split('.')[0], e.message])), [actions.fieldErrors]);
  const used = !!coupon && (coupon.usedCount > 0 || coupon.redemptions > 0);
  const legacy = f.type === 'buy_x_get_y' || f.type === 'first_order';
  const pct = percentish(f);
  const gen = async () => { setGenBusy(true); setGenErr(''); try { set('code', (await generateCode(f.codePrefix)).code); set('autoCode', false); } catch (e) { setGenErr(msgOf(e)); } finally { setGenBusy(false); } };
  const save = async () => {
    try { const saved = (await actions.run(coupon ? { kind: 'update', id: coupon.id, body: toBody(f, coupon) } : { kind: 'create', body: toBody(f) })) as Coupon; onClose(saved); }
    catch { /* shown by the banner */ }
  };
  const err = (k: string) => (fieldErr[k] ? <span className="mt-1 block text-xs font-semibold text-danger" role="alert">{fieldErr[k]}</span> : null);
  const cats = lookups.data?.categories ?? [];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl">{coupon ? `Edit coupon ${coupon.code}` : 'New coupon'}</h2>
        <div className="flex gap-2"><Button onClick={() => onClose()}>Cancel</Button><Button variant="primary" loading={actions.busy} onClick={save}>{coupon ? 'Save changes' : 'Create coupon'}</Button></div>
      </div>
      {actions.error && <ErrorBanner message={actions.error} />}

      <Section title="Coupon">
        <label className={lbl}>Coupon name<Input value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="For example Diwali 10% off" maxLength={120} className="mt-1" />{err('name')}</label>
        <div>
          <label className={lbl} htmlFor="coupon-code">Coupon code</label>
          <div className="mt-1 flex gap-2">
            <Input id="coupon-code" value={f.code} onChange={(e) => set('code', e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''))} placeholder={f.autoCode ? 'Generated when you save' : 'For example DIWALI10'} maxLength={30} disabled={used || f.autoCode} className="uppercase" aria-describedby="code-help" />
            {!used && <Button onClick={gen} loading={genBusy} disabled={f.autoCode}><RefreshCw aria-hidden size={14} />Generate</Button>}
          </div>
          <span id="code-help" className="mt-1 block text-xs text-muted">{used ? 'This coupon has been used, so its code is fixed.' : '3 to 30 letters, digits, - or _. Codes are not case sensitive.'}</span>
          {err('code')}{genErr && <span className="block text-xs text-danger">{genErr}</span>}
          {!coupon && <div className="mt-2 flex flex-wrap items-center gap-3"><Checkbox label="Generate a unique code automatically" checked={f.autoCode} onChange={(e) => setF((x) => ({ ...x, autoCode: e.target.checked, code: e.target.checked ? '' : x.code }))} /><label className="text-xs font-semibold">Prefix <Input value={f.codePrefix} onChange={(e) => set('codePrefix', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))} className="!min-h-9 w-28" aria-label="Code prefix" /></label></div>}
        </div>
        <div>
          <span className={lbl}>Coupon type</span>
          <div className="mt-1 flex gap-2" role="radiogroup" aria-label="Coupon type">
            {(['general', 'individual'] as const).map((k) => (
              <label key={k} className={`flex flex-1 cursor-pointer items-start gap-2 rounded-lg border-2 p-2 text-sm ${f.kind === k ? 'border-navy bg-navy-50' : 'border-line'} ${used ? 'opacity-60' : ''}`}>
                <input type="radio" name="kind" checked={f.kind === k} disabled={used} onChange={() => set('kind', k)} className="mt-1" />
                <span><b>{k === 'general' ? 'General' : 'Individual customer'}</b><span className="block text-xs text-muted">{k === 'general' ? 'Any eligible customer can use it.' : 'Only the customers you choose can use it.'}</span></span>
              </label>
            ))}
          </div>
        </div>
        <label className={lbl}>Status<Select value={f.active ? 'active' : 'inactive'} onChange={(e) => set('active', e.target.value === 'active')} className="mt-1"><option value="active">Active</option><option value="inactive">Inactive</option></Select></label>
        <label className={`${lbl} md:col-span-2`}>Description (optional, for staff)<Input value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={500} className="mt-1" /></label>
        {f.kind === 'individual' && <CustomerChooser rows={f.customers} onChange={(r) => set('customers', r)} error={fieldErr.customers} />}
      </Section>

      <Section title="Discount">
        <label className={lbl}>Discount type
          <Select value={f.type} onChange={(e) => set('type', e.target.value as DiscountType)} className="mt-1">
            <option value="percent">Percentage</option><option value="flat">Fixed amount</option>
            {legacy && <><option value="buy_x_get_y">Buy X get Y (older coupon)</option><option value="first_order">First order (older coupon)</option></>}
          </Select>
        </label>
        {f.type === 'first_order' && <label className={lbl}>First order discount as<Select value={f.firstOrderKind} onChange={(e) => set('firstOrderKind', e.target.value as 'flat' | 'percent')} className="mt-1"><option value="percent">Percentage</option><option value="flat">Fixed amount</option></Select></label>}
        {f.type === 'buy_x_get_y' ? (
          <><label className={lbl}>Buy quantity<Input type="number" min={1} value={f.buyQty} onChange={(e) => set('buyQty', e.target.value)} className="mt-1" />{err('buyQty')}</label><label className={lbl}>Get free quantity<Input type="number" min={1} value={f.getQty} onChange={(e) => set('getQty', e.target.value)} className="mt-1" /></label></>
        ) : (
          <label className={lbl}>Discount value {pct ? '(%)' : '(₹)'}<Input inputMode="decimal" value={f.value} onChange={(e) => set('value', e.target.value)} placeholder={pct ? 'For example 10' : 'For example 100'} className="mt-1 text-right" />{err('value')}</label>
        )}
        <label className={lbl}>Minimum order value (₹)<Input inputMode="decimal" value={f.minCartValue} onChange={(e) => set('minCartValue', e.target.value)} placeholder="No minimum" className="mt-1 text-right" />{err('minCartValue')}</label>
        <label className={lbl}>Maximum discount limit (₹)<Input inputMode="decimal" value={f.maxDiscount} onChange={(e) => set('maxDiscount', e.target.value)} placeholder="No cap" className="mt-1 text-right" disabled={f.type === 'flat'} /><span className="mt-1 block text-xs text-muted">{f.type === 'flat' ? 'A fixed amount is its own cap.' : 'The most one bill can get off.'}</span></label>
        <div className="md:col-span-2 flex flex-wrap gap-4">
          <Checkbox label="Allow coupon combination (with another coupon or a manual discount)" checked={f.allowCombination} onChange={(e) => set('allowCombination', e.target.checked)} />
        </div>
      </Section>

      <Section title="Usage limits">
        <label className={lbl}>Total usage limit<Input type="number" min={0} value={f.usageLimitTotal} onChange={(e) => set('usageLimitTotal', e.target.value)} placeholder="Unlimited" className="mt-1" />{err('usageLimitTotal')}<span className="mt-1 block text-xs text-muted">Counted across the online store and the counter together.</span></label>
        <label className={lbl}>Usage limit per customer<Input type="number" min={0} value={f.usageLimitPerCustomer} onChange={(e) => set('usageLimitPerCustomer', e.target.value)} placeholder="Unlimited" className="mt-1" />{err('usageLimitPerCustomer')}<span className="mt-1 block text-xs text-muted">1 = one-time use. A limit needs the customer to be known.</span></label>
        <div className="md:col-span-2 flex flex-col gap-1">
          <span className={lbl}>When an order or bill is undone</span>
          <Checkbox label="Give the use back when the order or invoice is cancelled" checked={f.restoreOnCancel} onChange={(e) => set('restoreOnCancel', e.target.checked)} />
          <Checkbox label="Give the use back when the bill is fully returned and refunded" checked={f.restoreOnRefund} onChange={(e) => set('restoreOnRefund', e.target.checked)} />
          <span className="text-xs text-muted">An online order that is never paid always gives its use back.</span>
        </div>
      </Section>

      <Section title="Validity and channel">
        <div className="flex gap-2"><label className={`${lbl} flex-1`}>Start date<Input type="date" value={f.startDate} max={f.endDate || undefined} onChange={(e) => set('startDate', e.target.value)} className="mt-1" /></label><label className={lbl}>Time<Input type="time" value={f.startTime} onChange={(e) => set('startTime', e.target.value)} className="mt-1" disabled={!f.startDate} /></label></div>
        <div className="flex gap-2"><label className={`${lbl} flex-1`}>Expiry date<Input type="date" value={f.endDate} min={f.startDate || undefined} onChange={(e) => set('endDate', e.target.value)} className="mt-1" /></label><label className={lbl}>Time<Input type="time" value={f.endTime} onChange={(e) => set('endTime', e.target.value)} className="mt-1" disabled={!f.endDate} /></label></div>
        {err('endsAt')}
        <p className="text-xs text-muted md:col-span-2">Times are India time. Leave the start empty to start now and the expiry empty for no end.</p>
        <label className={lbl}>Applicable sales channel<Select value={f.channel} onChange={(e) => set('channel', e.target.value as Form['channel'])} className="mt-1"><option value="both">Both (online and offline)</option><option value="ONLINE">Online store only</option><option value="POS">Offline store / POS only</option></Select></label>
      </Section>

      <Section title="Products and categories (optional)">
        <p className="text-xs text-muted md:col-span-2">With nothing chosen the coupon covers every product. Included lists limit it; excluded lists always win.</p>
        <CategoryChooser label="Applicable categories" ids={f.includeCategoryIds} onChange={(v) => set('includeCategoryIds', v)} options={cats} />
        <CategoryChooser label="Excluded categories" ids={f.excludeCategoryIds} onChange={(v) => set('excludeCategoryIds', v)} options={cats} />
        <div className="md:col-span-2">{err('includeVariantIds')}{err('excludeVariantIds')}{err('excludeCategoryIds')}</div>
        <div className="md:col-span-2"><ProductPicker source="coupons" label="Applicable products" chosen={f.includeProducts} onChange={(v) => set('includeProducts', v)} withQty={false} /></div>
        <div className="md:col-span-2"><ProductPicker source="coupons" label="Excluded products" chosen={f.excludeProducts} onChange={(v) => set('excludeProducts', v)} withQty={false} /></div>
      </Section>

      <div className="flex justify-end gap-2"><Button onClick={() => onClose()}>Cancel</Button><Button variant="primary" loading={actions.busy} onClick={save}>{coupon ? 'Save changes' : 'Create coupon'}</Button></div>
    </div>
  );
}
