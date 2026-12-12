import { useMemo, useState } from 'react';
import { Plus, Trash2, Pencil, History } from 'lucide-react';
import { formatPaise } from '@thunikart/shared';
import { Badge, Button, Checkbox, EmptyState, Field, Input, ListSkeleton, Modal, Select, Table, TBody, Td, Th, THead, Tr, Tabs, useToast } from '@thunikart/ui';
import { ErrorBanner } from '../ErrorBanner';
import { StatCard } from '../reports/StatCard';
import { ProductPicker, type Chosen } from '../bogo/ProductPicker';
import { useCan } from '../../features/auth/permissions';
import { msgOf } from '../../features/bogo/use-bogo';
import { CHARGE_KINDS, GST_RATES, toPaise, useCostActions, useEntries, useEntry, useGstReport, usePreview, useStoreList, type Charge, type ChargeKind, type CostEntry, type EntryBody } from '../../features/inventory/use-costing';

const money = (p: number) => formatPaise(p);
const rupees = (p: number) => (p ? String(p / 100) : '');

/** Rows of miscellaneous charges: several entries, each with a kind and an amount. */
function Charges({ value, onChange, label }: { value: Charge[]; onChange: (c: Charge[]) => void; label: string }) {
  return (
    <fieldset className="rounded-lg border-2 border-navy-100 p-3"><legend className="px-1 text-sm font-bold">{label}</legend>
      {value.length === 0 && <p className="mb-2 text-xs text-muted">No charges.</p>}
      {value.map((c, i) => (
        <div key={i} className="mb-2 flex items-center gap-2">
          <Select value={c.kind} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, kind: e.target.value as ChargeKind } : x)))} aria-label="Charge type">{CHARGE_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <Input type="number" min={0} step="0.01" value={rupees(c.amount)} onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, amount: toPaise(e.target.value) } : x)))} placeholder="Amount (₹)" aria-label="Charge amount" />
          <button type="button" className="tk-press grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-mist" aria-label="Remove charge" onClick={() => onChange(value.filter((_, j) => j !== i))}><Trash2 size={16} /></button>
        </div>
      ))}
      <Button size="sm" onClick={() => onChange([...value, { kind: 'transport', amount: 0 }])}><Plus size={14} /> Add charge</Button>
    </fieldset>
  );
}

interface LineState { chosen: Chosen; price: string; discType: 'pct' | 'amt'; discount: string; gst: number; recoverable: boolean }

function NewEntry() {
  const { toast } = useToast(); const actions = useCostActions(); const stores = useStoreList();
  const [storeId, setStoreId] = useState(''); const [lines, setLines] = useState<LineState[]>([]); const [charges, setCharges] = useState<Charge[]>([]);
  const [method, setMethod] = useState<'quantity' | 'value'>('value'); const [pdType, setPdType] = useState<'pct' | 'amt'>('pct'); const [pd, setPd] = useState(''); const [notes, setNotes] = useState('');
  const setChosen = (next: Chosen[]) => setLines((cur) => next.map((c) => { const old = cur.find((l) => l.chosen.variantId === c.variantId); return old ? { ...old, chosen: c } : { chosen: c, price: '', discType: 'pct', discount: '', gst: 0, recoverable: true }; }));
  const up = (i: number, p: Partial<LineState>) => setLines((cur) => cur.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const body: Omit<EntryBody, 'storeId'> = useMemo(() => ({
    allocationMethod: method, charges: charges.filter((c) => c.amount > 0), notes,
    ...(pdType === 'pct' ? { purchaseDiscountPercent: Number(pd) || 0 } : { purchaseDiscountAmount: toPaise(pd) }),
    lines: lines.map((l) => ({ variantId: l.chosen.variantId, qty: l.chosen.qty, unitPrice: toPaise(l.price), gstRate: l.gst, gstRecoverable: l.recoverable, ...(l.discType === 'pct' ? { discountPercent: Number(l.discount) || 0 } : { discountAmount: toPaise(l.discount) }) })),
  }), [lines, charges, method, pdType, pd, notes]);
  const ready = lines.length > 0 && lines.every((l) => toPaise(l.price) > 0);
  const prev = usePreview(body, ready);
  const save = () => actions.create.mutate({ ...body, storeId }, { onSuccess: () => { toast('Stock added and costed', 'success'); setLines([]); setCharges([]); setPd(''); setNotes(''); }, onError: (e) => toast(msgOf(e), 'error') });
  return (
    <div className="flex flex-col gap-4">
      <Field label="Store" required>{(p) => <Select {...p} value={storeId} onChange={(e) => setStoreId(e.target.value)}><option value="">Choose a store</option>{stores.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select>}</Field>
      <ProductPicker source="stock" label="Products" chosen={lines.map((l) => l.chosen)} onChange={setChosen} hint="Search by name, barcode or SKU. Enter the price WITHOUT GST." />
      {lines.map((l, i) => (
        <div key={l.chosen.variantId} className="grid gap-2 rounded-lg border-2 border-navy-100 p-3 md:grid-cols-6">
          <p className="col-span-full text-sm font-bold">{l.chosen.product?.name} <span className="text-xs font-normal text-muted">{l.chosen.product?.itemCode} · qty {l.chosen.qty}</span></p>
          <Field label="Price (₹, ex GST)" required>{(p) => <Input {...p} type="number" min={0} step="0.01" value={l.price} onChange={(e) => up(i, { price: e.target.value })} />}</Field>
          <Field label="Discount type">{(p) => <Select {...p} value={l.discType} onChange={(e) => up(i, { discType: e.target.value as 'pct' | 'amt' })}><option value="pct">Percent</option><option value="amt">Amount (₹)</option></Select>}</Field>
          <Field label="Discount">{(p) => <Input {...p} type="number" min={0} step="0.01" value={l.discount} onChange={(e) => up(i, { discount: e.target.value })} />}</Field>
          <Field label="GST %">{(p) => <Select {...p} value={l.gst} onChange={(e) => up(i, { gst: Number(e.target.value) })}>{GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}</Select>}</Field>
          <label className="flex items-end gap-2 pb-2 text-sm"><Checkbox checked={l.recoverable} onChange={(e) => up(i, { recoverable: e.target.checked })} /> GST recoverable</label>
          {prev.data?.lines[i] && <p className="self-end pb-2 text-xs text-muted">Cost per unit <b>{money(prev.data.lines[i]!.landedUnitCost)}</b><br />with GST {money(prev.data.lines[i]!.gstInclusiveUnitCost)}</p>}
        </div>
      ))}
      <div className="grid gap-3 md:grid-cols-2">
        <Charges label="Miscellaneous expenses (whole purchase)" value={charges} onChange={setCharges} />
        <div className="rounded-lg border-2 border-navy-100 p-3"><p className="mb-2 text-sm font-bold">Purchase discount and sharing</p>
          <div className="grid grid-cols-2 gap-2">
            <Select value={pdType} onChange={(e) => setPdType(e.target.value as 'pct' | 'amt')} aria-label="Purchase discount type"><option value="pct">Discount %</option><option value="amt">Discount ₹</option></Select>
            <Input type="number" min={0} step="0.01" value={pd} onChange={(e) => setPd(e.target.value)} aria-label="Purchase discount" />
          </div>
          <Field label="Share charges across items by">{(p) => <Select {...p} value={method} onChange={(e) => setMethod(e.target.value as 'quantity' | 'value')}><option value="value">Value</option><option value="quantity">Quantity</option></Select>}</Field>
          <Field label="Notes">{(p) => <Input {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />}</Field>
        </div>
      </div>
      {prev.isError && <ErrorBanner message={msgOf(prev.error)} />}
      {prev.data && (
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8" aria-label="Purchase totals">
          <StatCard label="Gross" value={money(prev.data.totals.gross)} /><StatCard label="Discount" value={money(prev.data.totals.discount)} /><StatCard label="Taxable" value={money(prev.data.totals.net)} /><StatCard label="GST" value={money(prev.data.totals.gst)} />
          <StatCard label="Recoverable GST" value={money(prev.data.totals.recoverableGst)} /><StatCard label="Charges" value={money(prev.data.totals.charges)} /><StatCard label="Total purchase" value={money(prev.data.totals.totalPurchase)} /><StatCard label="Stock cost" value={money(prev.data.totals.inventoryCost)} />
        </dl>
      )}
      <div><Button variant="primary" disabled={!ready || !storeId || actions.create.isPending} onClick={save}>{actions.create.isPending ? 'Saving…' : 'Add stock'}</Button></div>
    </div>
  );
}

function EditModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { toast } = useToast(); const e = useEntry(id); const actions = useCostActions();
  const [price, setPrice] = useState<string | null>(null); const [dType, setDType] = useState<'pct' | 'amt' | null>(null); const [disc, setDisc] = useState<string | null>(null);
  const [gst, setGst] = useState<number | null>(null); const [rec, setRec] = useState<boolean | null>(null); const [charges, setCharges] = useState<Charge[] | null>(null); const [reason, setReason] = useState('');
  const d = e.data;
  if (!d) return <Modal open title="Stock entry" onClose={onClose}>{e.isError ? <ErrorBanner message={msgOf(e.error)} /> : <ListSkeleton label="Loading" />}</Modal>;
  const type = dType ?? (d.discountAmount ? 'amt' : 'pct');
  const touchedDisc = disc !== null || dType !== null;
  const save = () => actions.edit.mutate({
    id, reason, version: d.version,
    ...(price !== null ? { unitPrice: toPaise(price) } : {}),
    ...(touchedDisc ? (type === 'pct' ? { discountPercent: Number(disc ?? d.discountPercent) || 0 } : { discountAmount: toPaise(disc ?? rupees(d.discountAmount)) }) : {}),
    ...(gst !== null ? { gstRate: gst } : {}), ...(rec !== null ? { gstRecoverable: rec } : {}), ...(charges ? { charges: charges.filter((c) => c.amount > 0) } : {}),
  }, { onSuccess: () => { toast('Entry updated and cost recalculated', 'success'); onClose(); }, onError: (er) => toast(msgOf(er), 'error') });
  return (
    <Modal open title={`${d.entryNumber} · ${d.itemCode}`} onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Price (₹, ex GST)">{(p) => <Input {...p} type="number" min={0} step="0.01" value={price ?? rupees(d.unitPrice)} onChange={(x) => setPrice(x.target.value)} />}</Field>
          <Field label="GST %">{(p) => <Select {...p} value={gst ?? d.gstRate} onChange={(x) => setGst(Number(x.target.value))}>{GST_RATES.map((r) => <option key={r} value={r}>{r}%</option>)}</Select>}</Field>
          <Field label="Discount type">{(p) => <Select {...p} value={type} onChange={(x) => { setDType(x.target.value as 'pct' | 'amt'); setDisc(''); }}><option value="pct">Percent</option><option value="amt">Amount (₹)</option></Select>}</Field>
          <Field label="Discount">{(p) => <Input {...p} type="number" min={0} step="0.01" value={disc ?? (type === 'pct' ? String(d.discountPercent || '') : rupees(d.discountAmount))} onChange={(x) => setDisc(x.target.value)} />}</Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={rec ?? d.gstRecoverable} onChange={(x) => setRec(x.target.checked)} /> GST is recoverable (kept out of stock cost)</label>
        <Charges label="Miscellaneous expenses" value={charges ?? d.charges} onChange={setCharges} />
        <p className="text-sm">Now: taxable <b>{money(d.cost.net)}</b> · GST <b>{money(d.cost.gst)}</b> · charges <b>{money(d.cost.charges)}</b> · stock cost <b>{money(d.cost.inventoryCost)}</b> ({money(d.cost.landedUnitCost)} each)</p>
        <Field label="Reason for the change" required>{(p) => <Input {...p} value={reason} onChange={(x) => setReason(x.target.value)} maxLength={300} />}</Field>
        <Button variant="primary" disabled={reason.trim().length < 3 || actions.edit.isPending} onClick={save}>Save and recalculate</Button>
        {(d.history?.length ?? 0) > 0 && (
          <section aria-label="Edit history"><h3 className="mb-1 flex items-center gap-1 text-sm font-bold"><History size={14} /> History</h3>
            <ul className="flex flex-col gap-1 text-xs">{d.history!.map((h, i) => <li key={i} className="rounded bg-mist p-2">{new Date(h.at).toLocaleString('en-IN')} · {h.reason}<br />Cost {money(h.before?.cost?.inventoryCost ?? 0)} → {money(h.after?.cost?.inventoryCost ?? 0)}</li>)}</ul></section>
        )}
      </div>
    </Modal>
  );
}

function Entries() {
  const can = useCan(); const [page, setPage] = useState(1); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [source, setSource] = useState(''); const [edit, setEdit] = useState<string | null>(null);
  const q = useEntries({ from, to, source }, page);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold">From<Input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="mt-1" /></label>
        <label className="text-xs font-semibold">To<Input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="mt-1" /></label>
        <Select value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} aria-label="Source"><option value="">Manual and import</option><option value="MANUAL">Manual</option><option value="IMPORT">Excel import</option></Select>
      </div>
      {q.isLoading ? <ListSkeleton label="Loading entries" /> : q.isError ? <ErrorBanner message={msgOf(q.error)} /> : !q.data?.items.length ? <EmptyState title="No costed stock entries yet" body="Add stock here, or import a sheet with GST, discount and charge columns." /> : (
        <div className="overflow-x-auto"><Table caption="Costed stock entries"><THead><Tr><Th>Date</Th><Th>Entry</Th><Th>Item</Th><Th>Qty</Th><Th>Taxable</Th><Th>GST</Th><Th>Charges</Th><Th>Stock cost</Th><Th>Each</Th><Th><span className="sr-only">Actions</span></Th></Tr></THead>
          <TBody>{q.data.items.map((e: CostEntry) => <Tr key={e.id}><Td>{e.date.slice(0, 10)}</Td><Td>{e.entryNumber} <Badge tone={e.source === 'IMPORT' ? 'accent' : 'neutral'}>{e.source === 'IMPORT' ? 'Import' : 'Manual'}</Badge>{e.edited && <Badge tone="warning">Edited</Badge>}</Td><Td>{e.itemCode}<br /><span className="text-xs text-muted">{e.name}</span></Td><Td>{e.qty}</Td><Td>{money(e.cost.net)}</Td><Td>{e.gstRate}% · {money(e.cost.gst)}{!e.gstRecoverable && <span className="block text-xs text-muted">not recoverable</span>}</Td><Td>{money(e.cost.charges)}</Td><Td>{money(e.cost.inventoryCost)}</Td><Td>{money(e.cost.landedUnitCost)}</Td>
            <Td>{can('stock.edit') && <Button size="sm" onClick={() => setEdit(e.id)} aria-label={`Edit ${e.entryNumber}`}><Pencil size={14} /> Edit</Button>}</Td></Tr>)}</TBody></Table></div>
      )}
      {q.data && q.data.total > q.data.pageSize && <div className="flex items-center gap-2 text-sm"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span><Button size="sm" disabled={page * q.data.pageSize >= q.data.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
      {edit && <EditModal id={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function GstReport() {
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [groupBy, setGroupBy] = useState<'gst' | 'item'>('gst');
  const q = useGstReport({ from, to, groupBy });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold">From<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1" /></label>
        <label className="text-xs font-semibold">To<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1" /></label>
        <Select value={groupBy} onChange={(e) => setGroupBy(e.target.value as 'gst' | 'item')} aria-label="Group by"><option value="gst">GST-wise</option><option value="item">Item-wise</option></Select>
      </div>
      {q.isLoading ? <ListSkeleton label="Loading report" /> : q.isError || !q.data ? <ErrorBanner message={msgOf(q.error)} /> : (
        <>
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4"><StatCard label="Taxable value" value={money(q.data.totals.taxable)} /><StatCard label="Total GST" value={money(q.data.totals.gst)} /><StatCard label="Recoverable input GST" value={money(q.data.totals.recoverableGst)} /><StatCard label="Stock cost" value={money(q.data.totals.inventoryCost)} /></dl>
          <div className="overflow-x-auto"><Table caption="GST cost analysis"><THead><Tr><Th>{groupBy === 'gst' ? 'GST rate' : 'Item'}</Th><Th>Qty</Th><Th>Purchase price</Th><Th>Discount</Th><Th>Taxable</Th><Th>GST</Th><Th>Recoverable</Th><Th>Not recoverable</Th><Th>Charges</Th><Th>Total purchase</Th><Th>Stock cost</Th></Tr></THead>
            <TBody>{q.data.items.map((r) => <Tr key={r.key}><Td>{r.key}</Td><Td>{r.qty}</Td><Td>{money(r.gross)}</Td><Td>{money(r.discount)}</Td><Td>{money(r.taxable)}</Td><Td>{money(r.gst)}</Td><Td>{money(r.recoverableGst)}</Td><Td>{money(r.nonRecoverableGst)}</Td><Td>{money(r.charges)}</Td><Td>{money(r.totalPurchase)}</Td><Td>{money(r.inventoryCost)}</Td></Tr>)}</TBody></Table></div>
        </>
      )}
    </div>
  );
}

/** Stock costing: add stock with GST, discount and miscellaneous charges, review and edit costed entries, and the GST cost analysis. */
export function StockCosting() {
  const can = useCan(); const [tab, setTab] = useState(can('stock.create') ? 'new' : 'entries');
  return <Tabs value={tab} onChange={setTab} items={[...(can('stock.create') ? [{ key: 'new', label: 'Add stock', panel: <NewEntry /> }] : []), { key: 'entries', label: 'Entries', panel: <Entries /> }, { key: 'gst', label: 'GST cost analysis', panel: <GstReport /> }]} />;
}
