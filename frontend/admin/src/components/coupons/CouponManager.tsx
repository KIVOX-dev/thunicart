import { useState, type ReactNode } from 'react';
import { Download, Eye, Pencil, Play, Plus, Power, Trash2 } from 'lucide-react';
import { formatPaise } from '@thunikart/shared';
import { Badge, Button, EmptyState, Input, ListSkeleton, Modal, Select, Table, TBody, Td, Th, THead, Tr, Tabs, useToast } from '@thunikart/ui';
import { ErrorBanner } from '../ErrorBanner';
import { StatCard } from '../reports/StatCard';
import { useCan } from '../../features/auth/permissions';
import { MOCK_MODE, api } from '../../features/api/http';
import {
  STATE_LABEL, USAGE_STATUS_LABEL, downloadUsage, msgOf, useCoupon, useCouponActions, useCouponDashboard, useCouponHistory, useCouponUsage, useCoupons, useCustomerSearch,
  type Coupon, type CouponState, type ListFilter, type UsageFilter, type UsageRow,
} from '../../features/coupons/use-coupons';
import { CouponEditor } from './CouponEditor';

const TONE: Record<CouponState, 'success' | 'warning' | 'danger' | 'neutral' | 'accent'> = { active: 'success', scheduled: 'accent', expired: 'danger', used_up: 'warning', inactive: 'neutral' };
export const CouponStateBadge = ({ s }: { s: CouponState }) => <Badge tone={TONE[s]}>{STATE_LABEL[s]}</Badge>;
const money = (p: number) => formatPaise(p);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const discountOf = (c: Coupon) => c.type === 'percent' ? `${c.value}%${c.maxDiscount ? ` up to ${money(c.maxDiscount)}` : ''}` : c.type === 'flat' ? money(c.value) : c.type === 'buy_x_get_y' ? `Buy ${c.buyQty} get ${c.getQty}` : `First order ${c.firstOrderKind === 'percent' ? `${c.value}%` : money(c.value)}`;
const channelOf = (c: Coupon) => (c.channels.length === 2 ? 'Online + Offline' : c.channels[0] === 'POS' ? 'Offline (POS)' : 'Online');
const usageOf = (c: Coupon) => `${c.usedCount}${c.usageLimitTotal ? ` / ${c.usageLimitTotal}` : ''}`;

function DateRange({ from, to, set }: { from: string; to: string; set: (f: string, t: string) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-semibold">From<Input type="date" value={from} max={to || undefined} onChange={(e) => set(e.target.value, to)} className="mt-1" /></label>
      <label className="text-xs font-semibold">To<Input type="date" value={to} min={from || undefined} onChange={(e) => set(from, e.target.value)} className="mt-1" /></label>
      {(from || to) && <Button size="sm" onClick={() => set('', '')}>Clear dates</Button>}
    </div>
  );
}

/* ---------------- dashboard ---------------- */
function Dashboard() {
  const [range, setRange] = useState({ from: '', to: '' }); const q = useCouponDashboard(range.from, range.to);
  if (q.isLoading) return <ListSkeleton label="Loading dashboard" />;
  if (q.isError || !q.data) return <ErrorBanner message={msgOf(q.error)} />;
  const d = q.data; const max = Math.max(1, ...d.top.map((t) => t.redemptions));
  return (
    <div className="flex flex-col gap-5">
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Total coupons" value={d.counts.total} /><StatCard label="Active coupons" value={d.counts.active} /><StatCard label="Expired coupons" value={d.counts.expired} />
        <StatCard label="Individual coupons" value={d.counts.individual} /><StatCard label="General coupons" value={d.counts.general} />
      </dl>
      <DateRange {...range} set={(from, to) => setRange({ from, to })} />
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Total coupon redemptions" value={d.totals.redemptions} /><StatCard label="Total discount given" value={money(d.totals.discount)} />
        <StatCard label="Online coupon usage" value={d.totals.online.redemptions} hint={`${money(d.totals.online.discount)} off`} /><StatCard label="Offline coupon usage" value={d.totals.offline.redemptions} hint={`${money(d.totals.offline.discount)} off`} />
        <StatCard label="Awaiting payment" value={d.totals.awaitingPayment} hint="Online orders holding a use" />
      </dl>
      <section className="rounded-xl border-2 border-navy-100 p-4">
        <h2 className="mb-3 text-lg">Most used coupons</h2>
        <ul aria-label="Most used coupons" className="flex flex-col gap-2">
          {d.top.length === 0 && <li className="text-sm text-muted">No coupon was redeemed in this period.</li>}
          {d.top.map((t) => <li key={t.couponId} className="grid grid-cols-[minmax(6rem,12rem)_1fr_auto] items-center gap-2 text-sm"><span className="truncate"><b>{t.code}</b> {t.name !== t.code ? t.name : ''}</span><span className="h-3 rounded-full bg-navy-50"><span className="block h-3 rounded-full bg-orange" style={{ width: `${(t.redemptions / max) * 100}%` }} /></span><span><b>{t.redemptions}</b> · {money(t.discount)}</span></li>)}
        </ul>
      </section>
    </div>
  );
}

/* ---------------- detail ---------------- */
function Detail({ id, onClose }: { id: string; onClose: () => void }) {
  const c = useCoupon(id); const h = useCouponHistory(id); const [tab, setTab] = useState('summary'); const d = c.data;
  return (
    <Modal open onClose={onClose} title={d ? `${d.code} · ${d.name}` : 'Coupon'} className="!w-[min(96vw,56rem)]">
      {!d ? <ListSkeleton label="Loading coupon" /> : (
        <Tabs value={tab} onChange={setTab} items={[
          { key: 'summary', label: 'Summary', panel: (
            <div className="grid gap-3 text-sm md:grid-cols-2">
              <p><CouponStateBadge s={d.state} /> <b>{d.kind === 'individual' ? 'Individual' : 'General'}</b> · {discountOf(d)}</p>
              <p>Channel: {channelOf(d)} · Combination: {d.allowCombination ? 'allowed' : 'not allowed'}</p>
              <p>Valid {d.startsAt ? `from ${when(d.startsAt)}` : 'from now'} {d.endsAt ? `to ${when(d.endsAt)}` : 'with no end'} (India time)</p>
              <p>Minimum order {d.minCartValue ? money(d.minCartValue) : 'none'} · Used {usageOf(d)} · Per customer {d.usageLimitPerCustomer || 'no limit'}</p>
              <p>Redeemed {d.redemptions} times · Discount given {money(d.discountGiven)}</p>
              <p>On cancel: {d.restoreOnCancel ? 'use given back' : 'use kept'} · On full refund: {d.restoreOnRefund ? 'use given back' : 'use kept'}</p>
              {(d.includeProducts?.length || d.includeCategories?.length || d.excludeProducts?.length || d.excludeCategories?.length) ? (
                <div className="md:col-span-2"><b>Products</b>
                  <ul className="list-disc pl-5">
                    {d.includeCategories?.length ? <li>Only categories: {d.includeCategories.map((x) => x.name).join(', ')}</li> : null}
                    {d.includeProducts?.length ? <li>Only products: {d.includeProducts.map((x) => x.name).join(', ')}</li> : null}
                    {d.excludeCategories?.length ? <li>Not categories: {d.excludeCategories.map((x) => x.name).join(', ')}</li> : null}
                    {d.excludeProducts?.length ? <li>Not products: {d.excludeProducts.map((x) => x.name).join(', ')}</li> : null}
                  </ul></div>) : <p className="md:col-span-2">Covers every product.</p>}
              {d.kind === 'individual' && <div className="md:col-span-2"><b>Customers</b><ul className="list-disc pl-5">{d.customers?.map((x) => <li key={x.customerId}>{x.name} ({x.mobile}) · used {x.usedCount}{x.usageLimit ? ` of ${x.usageLimit}` : d.usageLimitPerCustomer ? ` of ${d.usageLimitPerCustomer}` : ''}</li>)}</ul></div>}
            </div>) },
          { key: 'usage', label: 'Usage', panel: h.data ? (h.data.usage.length === 0 ? <p className="text-sm text-muted">Not used yet.</p> : <UsageTable rows={h.data.usage} />) : <ListSkeleton label="Loading" /> },
          { key: 'audit', label: 'Audit trail', panel: h.data ? (
            <ul className="text-sm">{h.data.audit.map((a) => <li key={a.id} className="border-b border-line py-1"><b>{a.action.replace(/_/g, ' ')}</b>{a.by ? ` by ${a.by}` : ''}{a.channel ? ` · ${a.channel === 'POS' ? 'counter' : 'online'}` : ''}{a.docNumber ? ` · ${a.docNumber}` : ''} · {when(a.at)}{a.note ? ` · ${a.note}` : ''}</li>)}</ul>) : <ListSkeleton label="Loading" /> },
        ]} />
      )}
    </Modal>
  );
}

/* ---------------- list ---------------- */
type Confirm = { kind: 'activate' | 'deactivate' | 'delete'; coupon: Coupon } | null;
const CONFIRM_TEXT = {
  activate: 'It starts working online and at the counter, within its dates.',
  deactivate: 'It stops working online and at the counter at once. Its history is kept and you can activate it again.',
  delete: 'It is removed for good. A coupon that was ever used cannot be deleted; deactivate it instead.',
};
function Coupons() {
  const can = useCan(); const { toast } = useToast();
  const [f, setF] = useState<ListFilter>({ q: '', kind: '', state: '', channel: '', page: 1 }); const list = useCoupons(f); const actions = useCouponActions();
  const [edit, setEdit] = useState<{ coupon?: Coupon } | null>(null); const [view, setView] = useState<string | null>(null); const [confirm, setConfirm] = useState<Confirm>(null);
  const openEdit = async (c: Coupon) => { try { setEdit({ coupon: await api.get<Coupon>(`/coupons/${c.id}`) }); } catch (e) { toast(msgOf(e), 'error'); } };
  if (edit) return <CouponEditor coupon={edit.coupon} onClose={(saved) => { setEdit(null); actions.reset(); if (saved) toast(`Coupon ${saved.code} saved.`, 'success'); }} />;
  const go = async () => {
    if (!confirm) return;
    try { await actions.run({ kind: confirm.kind, id: confirm.coupon.id }); toast(`${confirm.coupon.code}: ${confirm.kind === 'delete' ? 'deleted' : `${confirm.kind}d`}.`, 'success'); }
    catch (e) { toast(msgOf(e), 'error'); }
    setConfirm(null);
  };
  const items = list.data?.items ?? [];
  const setFilter = (k: keyof ListFilter, v: string) => setF({ ...f, [k]: v, page: 1 });
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 flex-1 text-xs font-semibold">Search<Input value={f.q} onChange={(e) => setFilter('q', e.target.value)} placeholder="Code, name, or customer name or mobile" className="mt-1" /></label>
        <label className="text-xs font-semibold">Type<Select value={f.kind} onChange={(e) => setFilter('kind', e.target.value)} className="mt-1"><option value="">All</option><option value="general">General</option><option value="individual">Individual</option></Select></label>
        <label className="text-xs font-semibold">Status<Select value={f.state} onChange={(e) => setFilter('state', e.target.value)} className="mt-1"><option value="">All</option>{Object.entries(STATE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></label>
        <label className="text-xs font-semibold">Channel<Select value={f.channel} onChange={(e) => setFilter('channel', e.target.value)} className="mt-1"><option value="">All</option><option value="ONLINE">Online</option><option value="POS">Offline (POS)</option></Select></label>
        {can('coupons.create') && <Button variant="primary" onClick={() => setEdit({})}><Plus aria-hidden size={16} />Create coupon</Button>}
      </div>
      {list.isError && <ErrorBanner message={msgOf(list.error)} />}
      {list.isLoading ? <ListSkeleton label="Loading coupons" /> : items.length === 0 ? (
        <EmptyState title={f.q || f.kind || f.state || f.channel ? 'No coupon matches' : 'No coupons yet'} body="Create general coupons for everyone or personal coupons for chosen customers. They work online and at the counter." action={can('coupons.create') ? <Button variant="primary" onClick={() => setEdit({})}>Create coupon</Button> : undefined} />
      ) : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <Table caption="Coupons"><THead><Tr><Th>Coupon</Th><Th>Type</Th><Th>Discount</Th><Th>Channel</Th><Th>Validity</Th><Th>Used</Th><Th>Status</Th><Th className="text-right">Actions</Th></Tr></THead>
              <TBody>{items.map((c) => (
                <Tr key={c.id}><Td><b className="font-mono">{c.code}</b><br /><span className="text-xs text-muted">{c.name}</span></Td><Td>{c.kind === 'individual' ? `Individual (${c.assignedCount})` : 'General'}</Td><Td>{discountOf(c)}{c.minCartValue ? <span className="block text-xs text-muted">min {money(c.minCartValue)}</span> : null}</Td>
                  <Td>{channelOf(c)}</Td><Td className="text-xs">{c.startsAt ? when(c.startsAt) : 'Now'}<br />→ {c.endsAt ? when(c.endsAt) : 'No end'}</Td><Td>{usageOf(c)}</Td><Td><CouponStateBadge s={c.state} /></Td>
                  <Td><div className="flex justify-end gap-0.5"><RowActions c={c} can={can} setView={setView} openEdit={openEdit} setConfirm={setConfirm} /></div></Td></Tr>))}</TBody></Table>
          </div>
          <ul className="grid gap-3 md:hidden" aria-label="Coupons">{items.map((c) => (
            <li key={c.id} className="rounded-xl border-2 border-navy-100 p-3"><div className="flex items-start justify-between gap-2"><div><b className="font-mono">{c.code}</b><p className="text-xs text-muted">{c.name} · {c.kind === 'individual' ? 'Individual' : 'General'}</p></div><CouponStateBadge s={c.state} /></div>
              <p className="mt-1 text-xs">{discountOf(c)} · {channelOf(c)} · used {usageOf(c)}{c.endsAt ? ` · until ${when(c.endsAt)}` : ''}</p><div className="mt-2 flex flex-wrap gap-1"><RowActions c={c} can={can} setView={setView} openEdit={openEdit} setConfirm={setConfirm} /></div></li>))}</ul>
          <div className="flex items-center justify-between text-sm"><span>{list.data?.total} coupons</span><div className="flex gap-2"><Button size="sm" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button><Button size="sm" disabled={!list.data?.nextPage} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button></div></div>
        </>
      )}
      {view && <Detail id={view} onClose={() => setView(null)} />}
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? `${confirm.kind[0]!.toUpperCase()}${confirm.kind.slice(1)} coupon ${confirm.coupon.code}?` : ''} footer={<><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant={confirm?.kind === 'delete' ? 'danger' : 'primary'} loading={actions.busy} onClick={go}>Yes, {confirm?.kind}</Button></>}>
        <p className="text-sm">{confirm ? CONFIRM_TEXT[confirm.kind] : ''}</p>
      </Modal>
    </div>
  );
}
function RowActions({ c, can, setView, openEdit, setConfirm }: { c: Coupon; can: (p?: string) => boolean; setView: (id: string) => void; openEdit: (c: Coupon) => void; setConfirm: (x: Confirm) => void }) {
  const cls = 'tk-press grid h-9 w-9 place-items-center rounded-full hover:bg-navy-50';
  const b = (label: string, icon: ReactNode, onClick: () => void, show = true) => show && <button key={label} type="button" className={cls} onClick={onClick} aria-label={`${label} ${c.code}`} title={label}>{icon}</button>;
  const used = c.usedCount > 0 || c.redemptions > 0;
  return (
    <>
      {b('View', <Eye aria-hidden size={16} />, () => setView(c.id))}
      {b('Edit', <Pencil aria-hidden size={16} />, () => openEdit(c), can('coupons.edit'))}
      {b('Activate', <Play aria-hidden size={16} />, () => setConfirm({ kind: 'activate', coupon: c }), can('coupons.edit') && !c.active && c.state !== 'expired')}
      {b('Deactivate', <Power aria-hidden size={16} />, () => setConfirm({ kind: 'deactivate', coupon: c }), can('coupons.edit') && c.active)}
      {b(used ? 'Delete (used coupons cannot be deleted)' : 'Delete', <Trash2 aria-hidden size={16} />, () => setConfirm({ kind: 'delete', coupon: c }), can('coupons.delete') && !used)}
    </>
  );
}

/* ---------------- usage report ---------------- */
function UsageTable({ rows }: { rows: UsageRow[] }) {
  return (
    <div className="overflow-x-auto"><Table caption="Coupon usage">
      <THead><Tr><Th>Coupon code</Th><Th>Coupon type</Th><Th>Customer</Th><Th>Mobile</Th><Th>Order / invoice</Th><Th className="text-right">Discount</Th><Th className="text-right">Order amount</Th><Th>Channel</Th><Th>Redemption date</Th><Th>Status</Th></Tr></THead>
      <TBody>{rows.map((u) => (
        <Tr key={u.id}><Td className="font-mono">{u.code}</Td><Td>{u.kind === 'individual' ? 'Individual' : 'General'}</Td><Td>{u.customerName || 'Walk-in'}</Td><Td>{u.customerMobile}</Td><Td>{u.document}</Td>
          <Td className="text-right">{money(u.discount)}</Td><Td className="text-right">{money(u.orderAmount)}</Td><Td>{u.channel === 'POS' ? 'Offline' : 'Online'}</Td><Td className="text-xs">{when(u.redeemedAt)}</Td>
          <Td><Badge tone={u.status === 'redeemed' ? 'success' : u.status === 'reserved' ? 'warning' : 'neutral'}>{USAGE_STATUS_LABEL[u.status]}</Badge>{u.closeReason ? <span className="block text-xs text-muted">{u.closeReason}</span> : null}</Td></Tr>))}</TBody>
    </Table></div>
  );
}
function CustomerFilter({ value, onChange }: { value: { id: string; label: string }; onChange: (v: { id: string; label: string }) => void }) {
  const [q, setQ] = useState(''); const res = useCustomerSearch(q);
  if (value.id) return <div className="text-xs font-semibold">Customer<div className="mt-1 flex min-h-11 items-center gap-2 rounded border border-line px-2 text-sm">{value.label}<Button size="sm" onClick={() => onChange({ id: '', label: '' })}>Clear</Button></div></div>;
  return (
    <div className="relative text-xs font-semibold">
      <label>Customer<Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or mobile" className="mt-1" /></label>
      {q.trim().length >= 2 && !!res.data?.items.length && (
        <ul className="absolute z-10 mt-1 max-h-56 w-72 overflow-y-auto rounded border border-line bg-white shadow" aria-label="Matching customers">
          {res.data.items.map((c) => <li key={c.id}><button type="button" className="w-full px-2 py-2 text-left text-sm hover:bg-navy-50" onClick={() => { onChange({ id: c.id, label: `${c.name} (${c.mobile})` }); setQ(''); }}>{c.name} · {c.mobile}</button></li>)}
        </ul>
      )}
    </div>
  );
}
function Usage() {
  const can = useCan(); const { toast } = useToast();
  const [f, setF] = useState<UsageFilter>({ couponId: '', customerId: '', q: '', from: '', to: '', channel: '', status: '', page: 1 }); const [cust, setCust] = useState({ id: '', label: '' });
  const coupons = useCoupons({ q: '', kind: '', state: '', channel: '', page: 1 });
  const q = useCouponUsage(f); const [busy, setBusy] = useState(false);
  const set = (p: Partial<UsageFilter>) => setF({ ...f, ...p, page: 1 });
  const dl = async (fmt: 'xlsx' | 'pdf') => { setBusy(true); try { await downloadUsage(f, fmt); toast(`Downloaded coupon-usage.${fmt}`, 'success'); } catch (e) { toast(msgOf(e), 'error'); } finally { setBusy(false); } };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold">Search<Input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Code, customer, invoice or order" className="mt-1" /></label>
        <label className="text-xs font-semibold">Coupon<Select value={f.couponId} onChange={(e) => set({ couponId: e.target.value })} className="mt-1"><option value="">All coupons</option>{coupons.data?.items.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}</Select></label>
        <CustomerFilter value={cust} onChange={(v) => { setCust(v); set({ customerId: v.id }); }} />
        <label className="text-xs font-semibold">Channel<Select value={f.channel} onChange={(e) => set({ channel: e.target.value })} className="mt-1"><option value="">Both</option><option value="ONLINE">Online</option><option value="POS">Offline (POS)</option></Select></label>
        <label className="text-xs font-semibold">Status<Select value={f.status} onChange={(e) => set({ status: e.target.value })} className="mt-1"><option value="">All</option>{Object.entries(USAGE_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></label>
        <DateRange from={f.from} to={f.to} set={(from, to) => set({ from, to })} />
        {can('coupons.export') && <div className="flex gap-2"><Button disabled={busy} onClick={() => dl('xlsx')}><Download aria-hidden size={14} />Excel</Button><Button disabled={busy} onClick={() => dl('pdf')}><Download aria-hidden size={14} />PDF</Button></div>}
      </div>
      {q.isLoading ? <ListSkeleton label="Loading usage" /> : q.isError || !q.data ? <ErrorBanner message={msgOf(q.error)} /> : (
        <>
          <p className="text-sm">{q.data.totals.redemptions} redemptions · {money(q.data.totals.discount)} discount · {money(q.data.totals.orderAmount)} in orders (redeemed only)</p>
          {q.data.items.length === 0 ? <EmptyState title="No coupon usage" body="Nothing matches these filters." /> : <UsageTable rows={q.data.items} />}
          <div className="flex items-center justify-between text-sm"><span>{q.data.total} rows</span><div className="flex gap-2"><Button size="sm" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button><Button size="sm" disabled={!q.data.nextPage} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button></div></div>
        </>
      )}
    </div>
  );
}

export function CouponManager() {
  const [tab, setTab] = useState('coupons');
  if (MOCK_MODE) return <EmptyState title="Coupons need the live server" body="This screen talks to the real API. Start the backend and set VITE_API_URL." />;
  return <Tabs value={tab} onChange={setTab} items={[{ key: 'coupons', label: 'Coupons', panel: <Coupons /> }, { key: 'dashboard', label: 'Dashboard', panel: <Dashboard /> }, { key: 'usage', label: 'Usage report', panel: <Usage /> }]} />;
}
