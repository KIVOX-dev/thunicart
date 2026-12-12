import { useState, type ReactNode } from 'react';
import { BarChart3, Copy, Eye, Pause, Pencil, Play, Plus, Power, Trash2, History, Download } from 'lucide-react';
import { formatPaise } from '@thunikart/shared';
import { Badge, Button, EmptyState, Input, ListSkeleton, Modal, Select, Table, TBody, Td, Th, THead, Tr, Tabs, useToast } from '@thunikart/ui';
import { ErrorBanner } from '../ErrorBanner';
import { StatCard } from '../reports/StatCard';
import { useCan } from '../../features/auth/permissions';
import { MOCK_MODE } from '../../features/api/http';
import { REPORT_LIST, downloadReport, msgOf, useAnalytics, useDashboard, useHistory, useOffer, useOffers, useOfferActions, useReport, type Offer, type OfferState, type Panel } from '../../features/bogo/use-bogo';
import { BogoEditor } from './BogoEditor';

const TONE: Record<OfferState, 'success' | 'warning' | 'danger' | 'neutral' | 'accent'> = { active: 'success', scheduled: 'accent', expired: 'danger', paused: 'warning', draft: 'neutral', inactive: 'neutral' };
const LABEL: Record<OfferState, string> = { active: 'Active', scheduled: 'Scheduled', expired: 'Expired', paused: 'Paused', draft: 'Draft', inactive: 'Inactive' };
export const StateBadge = ({ s }: { s: OfferState }) => <Badge tone={TONE[s]}>{LABEL[s]}</Badge>;
const money = (p: number) => formatPaise(p);
const cell = (v: unknown, type?: string) => (v === null || v === undefined || v === '' ? '—' : type === 'paise' ? money(Number(v)) : type === 'date' ? String(v).slice(0, 10) : type === 'pct' ? `${v}%` : String(v));
const today = () => new Date().toISOString().slice(0, 10);

/* ---------------- dashboard ---------------- */
function Bars({ rows, label }: { rows: { name: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {rows.length === 0 && <li className="text-sm text-muted">No data in this period.</li>}
      {rows.map((r) => (<li key={r.name} className="grid grid-cols-[minmax(6rem,12rem)_1fr_auto] items-center gap-2 text-sm"><span className="truncate">{r.name}</span><span className="h-3 rounded-full bg-navy-50"><span className="block h-3 rounded-full bg-orange" style={{ width: `${(r.value / max) * 100}%` }} /></span><b>{money(r.value)}</b></li>))}
    </ul>
  );
}
function DateRange({ from, to, set }: { from: string; to: string; set: (f: string, t: string) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-semibold">From<Input type="date" value={from} max={to || undefined} onChange={(e) => set(e.target.value, to)} className="mt-1" /></label>
      <label className="text-xs font-semibold">To<Input type="date" value={to} min={from || undefined} onChange={(e) => set(from, e.target.value)} className="mt-1" /></label>
      {(from || to) && <Button size="sm" onClick={() => set('', '')}>Clear dates</Button>}
    </div>
  );
}
function Dashboard({ panel }: { panel: Panel }) {
  const [range, setRange] = useState({ from: '', to: '' }); const q = useDashboard(panel, range.from, range.to);
  if (q.isLoading) return <ListSkeleton label="Loading dashboard" />;
  if (q.isError || !q.data) return <ErrorBanner message={msgOf(q.error)} />;
  const d = q.data;
  return (
    <div className="flex flex-col gap-5">
      <DateRange {...range} set={(from, to) => setRange({ from, to })} />
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <StatCard label="Total offers" value={d.counts.total} /><StatCard label="Active offers" value={d.counts.active} /><StatCard label="Scheduled offers" value={d.counts.scheduled} /><StatCard label="Expired offers" value={d.counts.expired} /><StatCard label="Paused offers" value={d.counts.paused} />
        <StatCard label="Offer applications" value={d.totals.applications} /><StatCard label="Free products given" value={d.totals.freeProducts} /><StatCard label="Promotional savings" value={money(d.totals.savings)} hint="Customers saved" /><StatCard label="Offer sales" value={money(d.totals.sales)} /><StatCard label="Cost of free goods" value={money(d.totals.promoCost)} />
      </dl>
      <section className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-xl border-2 border-navy-100 p-4"><h2 className="mb-3 text-lg">Offer-wise sales</h2><Bars label="Offer-wise sales" rows={d.offerWise.map((o) => ({ name: o.name, value: o.sales }))} /></div>
        <div className="rounded-xl border-2 border-navy-100 p-4"><h2 className="mb-3 text-lg">Monthly savings given</h2><Bars label="Monthly savings" rows={d.monthly.map((m) => ({ name: m.month, value: m.savings }))} /></div>
      </section>
      <section className="rounded-xl border-2 border-navy-100 p-4">
        <h2 className="mb-3 text-lg">Monthly summary</h2>
        <div className="overflow-x-auto"><Table caption="Monthly offer summary"><THead><Tr><Th>Month</Th><Th>Applications</Th><Th>Free units</Th><Th>Sales</Th><Th>Savings</Th></Tr></THead><TBody>{d.monthly.length === 0 ? <Tr><Td colSpan={5} className="text-muted">No offers were applied in this period.</Td></Tr> : d.monthly.map((m) => <Tr key={m.month}><Td>{m.month}</Td><Td>{m.applications}</Td><Td>{m.freeQty}</Td><Td>{money(m.sales)}</Td><Td>{money(m.savings)}</Td></Tr>)}</TBody></Table></div>
      </section>
    </div>
  );
}

/* ---------------- offer detail ---------------- */
function Detail({ panel, id, onClose }: { panel: Panel; id: string; onClose: () => void }) {
  const o = useOffer(panel, id); const an = useAnalytics(panel, id); const hist = useHistory(panel, id); const [tab, setTab] = useState('summary');
  const d = o.data;
  return (
    <Modal open onClose={onClose} title={d ? `${d.offerId} · ${d.name}` : 'Offer'} className="!w-[min(96vw,56rem)]">
      {!d ? <ListSkeleton label="Loading offer" /> : (
        <Tabs value={tab} onChange={setTab} items={[
          { key: 'summary', label: 'Summary', panel: (
            <div className="grid gap-3 text-sm md:grid-cols-2">
              <p><StateBadge s={d.state} /> <b>{d.badge}</b> · {d.offerType.replace(/_/g, ' ')}</p><p>Channels: {d.channels.join(' + ')} · Customers: {d.customerTarget.replace('_', ' ')}</p>
              <p>From {d.startDate ? `${d.startDate} ${d.startTime}` : 'activation'} to {d.endDate ? `${d.endDate} ${d.endTime}` : 'no end'} (India time)</p><p>Used {d.usedCount}{d.maxUsage ? ` of ${d.maxUsage}` : ''} · Free units given {d.freeIssued}{d.totalOfferStock ? ` of ${d.totalOfferStock}` : ''}</p>
              <div><b>Buy</b><ul className="list-disc pl-5">{d.buyProducts?.map((p) => <li key={p.id}>{p.name} ({p.itemCode}) {formatPaise(p.price)}{d.buy.combo.find((c) => c.variantId === p.id) ? ` × ${d.buy.combo.find((c) => c.variantId === p.id)!.qty}` : ''}</li>)}{d.buy.scope !== 'variants' && <li>{d.buy.scope === 'category' ? d.buy.categoryNames.join(', ') : d.buy.brandNames.join(', ')}</li>}<li>Quantity {d.buy.qty}</li></ul></div>
              <div><b>Free</b><ul className="list-disc pl-5">{d.free.mode === 'same' ? <li>Same product × {d.free.qty}</li> : d.freeProducts?.map((p) => <li key={p.id}>{p.name} ({p.itemCode}) × {d.free.items.find((i) => i.variantId === p.id)?.qty} — {p.available} in stock</li>)}</ul></div>
            </div>) },
          { key: 'analytics', label: 'Analytics', panel: an.data ? (
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4"><StatCard label="Applications" value={an.data.totals.applications} /><StatCard label="Free units" value={an.data.totals.freeQty} /><StatCard label="Sales" value={money(an.data.totals.sales)} /><StatCard label="Customer savings" value={money(an.data.totals.savings)} /><StatCard label="Cost of free goods" value={money(an.data.totals.promoCost)} /><StatCard label="Customers" value={an.data.totals.customers} /><StatCard label="Uses left" value={an.data.totals.remainingUsage ?? 'No limit'} /><StatCard label="Free stock left" value={an.data.totals.remainingStock ?? 'No limit'} /></dl>) : <ListSkeleton label="Loading" /> },
          { key: 'history', label: 'History', panel: hist.data ? (
            <div className="flex flex-col gap-4">
              <div><h3 className="mb-1 font-bold">Audit log</h3><ul className="text-sm">{hist.data.audit.map((a) => <li key={a.id} className="border-b border-line py-1"><b>{a.action}</b> by {a.by ?? '—'} ({a.panel}) · {new Date(a.at).toLocaleString()}</li>)}</ul></div>
              <div><h3 className="mb-1 font-bold">Applications</h3>{hist.data.usage.length === 0 ? <p className="text-sm text-muted">Not used yet.</p> : <ul className="text-sm">{hist.data.usage.map((u) => <li key={u.id} className="border-b border-line py-1">{new Date(u.at).toLocaleString()} · {u.channel} · {u.invoiceNumber ?? u.orderNumber} · {u.freeQty} free · saved {money(u.freeValue)}{u.status === 'reversed' ? ' · reversed' : ''}</li>)}</ul>}</div>
            </div>) : <ListSkeleton label="Loading" /> },
        ]} />
      )}
    </Modal>
  );
}

/* ---------------- offers ---------------- */
type Confirm = { kind: 'activate' | 'deactivate' | 'pause' | 'resume' | 'duplicate' | 'delete'; offer: Offer } | null;
const CONFIRM_TEXT: Record<string, string> = {
  activate: 'It goes live at its start time and stops at its end time.', deactivate: 'It stops applying everywhere. You can activate it again later.', pause: 'It stops applying until you resume it.',
  resume: 'It starts applying again, within its dates.', duplicate: 'A copy is made as a draft.', delete: 'It disappears from the lists and stops applying. Its history and reports are kept.',
};
function Offers({ panel }: { panel: Panel }) {
  const can = useCan(); const { toast } = useToast();
  const [f, setF] = useState({ q: '', state: '', page: 1 }); const list = useOffers(panel, f); const actions = useOfferActions(panel);
  const [edit, setEdit] = useState<{ offer?: Offer } | null>(null); const [view, setView] = useState<string | null>(null); const [confirm, setConfirm] = useState<Confirm>(null);
  const openEdit = async (o: Offer) => { try { const { api } = await import('../../features/api/http'); setEdit({ offer: await api.get<Offer>(`/bogo/offers/${o.id}`, { panel }) }); } catch (e) { toast(msgOf(e), 'error'); } };
  if (edit) return <BogoEditor panel={panel} offer={edit.offer} onClose={(saved) => { setEdit(null); if (saved) toast(`Offer ${saved.offerId} saved (${LABEL[saved.state]}).`, 'success'); }} />;
  const go = async () => { if (!confirm) return; try { await actions.run({ kind: confirm.kind, id: confirm.offer.id }); toast(`${confirm.offer.offerId}: ${confirm.kind} done.`, 'success'); setConfirm(null); } catch (e) { toast(msgOf(e), 'error'); setConfirm(null); } };
  const act = 'tk-press grid h-9 w-9 place-items-center rounded-full hover:bg-navy-50 disabled:opacity-40';
  const items = list.data?.items ?? [];
  const editable = (o: Offer) => panel === 'main' || (o.channels.length === 1 && o.channels[0] === 'ONLINE');
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-48 flex-1 text-xs font-semibold">Search<Input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} placeholder="Offer name, title or ID" className="mt-1" /></label>
        <label className="text-xs font-semibold">Status<Select value={f.state} onChange={(e) => setF({ ...f, state: e.target.value, page: 1 })} className="mt-1"><option value="">All</option>{Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></label>
        {can('bogo.create') && <Button variant="primary" onClick={() => setEdit({})}><Plus aria-hidden size={16} />Create offer</Button>}
      </div>
      {list.isError && <ErrorBanner message={msgOf(list.error)} />}
      {list.isLoading ? <ListSkeleton label="Loading offers" /> : items.length === 0 ? <EmptyState title="No offers yet" body="Create a Buy One Get One offer to reward customers at the counter and online." action={can('bogo.create') ? <Button variant="primary" onClick={() => setEdit({})}>Create offer</Button> : undefined} /> : (
        <>
          <div className="hidden overflow-x-auto md:block">
            <Table caption="BOGO offers"><THead><Tr><Th>Offer</Th><Th>Deal</Th><Th>Channels</Th><Th>Validity</Th><Th>Used</Th><Th>Status</Th><Th className="text-right">Actions</Th></Tr></THead>
              <TBody>{items.map((o) => (
                <Tr key={o.id}><Td><b>{o.name}</b><br /><span className="text-xs text-muted">{o.offerId}</span></Td><Td>{o.badge}</Td><Td>{o.channels.map((c) => (c === 'POS' ? 'Counter' : 'Online')).join(' + ')}</Td>
                  <Td className="text-xs">{o.startDate ? `${o.startDate} ${o.startTime}` : 'On activation'}<br />→ {o.endDate ? `${o.endDate} ${o.endTime}` : 'No end'}</Td><Td>{o.usedCount}{o.maxUsage ? ` / ${o.maxUsage}` : ''}</Td><Td><StateBadge s={o.state} /></Td>
                  <Td><div className="flex justify-end gap-0.5"><RowActions o={o} can={can} act={act} editable={editable(o)} setView={setView} openEdit={openEdit} setConfirm={setConfirm} /></div></Td></Tr>))}</TBody></Table>
          </div>
          <ul className="grid gap-3 md:hidden" aria-label="BOGO offers">{items.map((o) => (
            <li key={o.id} className="rounded-xl border-2 border-navy-100 p-3"><div className="flex items-start justify-between gap-2"><div><b>{o.name}</b><p className="text-xs text-muted">{o.offerId} · {o.badge}</p></div><StateBadge s={o.state} /></div>
              <p className="mt-1 text-xs">{o.channels.map((c) => (c === 'POS' ? 'Counter' : 'Online')).join(' + ')} · {o.endDate ? `until ${o.endDate}` : 'no end'} · used {o.usedCount}</p><div className="mt-2 flex flex-wrap gap-1"><RowActions o={o} can={can} act={act} editable={editable(o)} setView={setView} openEdit={openEdit} setConfirm={setConfirm} /></div></li>))}</ul>
          <div className="flex items-center justify-between text-sm"><span>{list.data?.total} offers</span><div className="flex gap-2"><Button size="sm" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button><Button size="sm" disabled={!list.data?.nextPage} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button></div></div>
        </>
      )}
      {view && <Detail panel={panel} id={view} onClose={() => setView(null)} />}
      <Modal open={!!confirm} onClose={() => setConfirm(null)} title={confirm ? `${confirm.kind[0]!.toUpperCase()}${confirm.kind.slice(1)} “${confirm.offer.name}”?` : ''} footer={<><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant={confirm?.kind === 'delete' ? 'danger' : 'primary'} loading={actions.busy} onClick={go}>Yes, {confirm?.kind}</Button></>}>
        <p className="text-sm">{confirm ? CONFIRM_TEXT[confirm.kind] : ''}</p>
      </Modal>
    </div>
  );
}
function RowActions({ o, can, act, editable, setView, openEdit, setConfirm }: { o: Offer; can: (p?: string) => boolean; act: string; editable: boolean; setView: (id: string) => void; openEdit: (o: Offer) => void; setConfirm: (c: Confirm) => void }) {
  const b = (label: string, icon: ReactNode, onClick: () => void, show = true) => show && <button key={label} type="button" className={act} onClick={onClick} aria-label={`${label} ${o.name}`} title={label}>{icon}</button>;
  const canEdit = can('bogo.edit') && editable;
  return (
    <>
      {b('View', <Eye aria-hidden size={16} />, () => setView(o.id))}
      {b('Edit', <Pencil aria-hidden size={16} />, () => openEdit(o), canEdit)}
      {b('Activate', <Play aria-hidden size={16} />, () => setConfirm({ kind: 'activate', offer: o }), can('bogo.approve') && editable && ['draft', 'inactive'].includes(o.state))}
      {b('Pause', <Pause aria-hidden size={16} />, () => setConfirm({ kind: 'pause', offer: o }), canEdit && ['active', 'scheduled'].includes(o.state))}
      {b('Resume', <Play aria-hidden size={16} />, () => setConfirm({ kind: 'resume', offer: o }), canEdit && o.state === 'paused')}
      {b('Deactivate', <Power aria-hidden size={16} />, () => setConfirm({ kind: 'deactivate', offer: o }), canEdit && ['active', 'scheduled', 'paused'].includes(o.state))}
      {b('Duplicate', <Copy aria-hidden size={16} />, () => setConfirm({ kind: 'duplicate', offer: o }), can('bogo.create'))}
      {b('History and analytics', <History aria-hidden size={16} />, () => setView(o.id))}
      {b('Delete', <Trash2 aria-hidden size={16} />, () => setConfirm({ kind: 'delete', offer: o }), can('bogo.delete') && editable)}
    </>
  );
}

/* ---------------- reports ---------------- */
function Reports({ panel }: { panel: Panel }) {
  const can = useCan(); const { toast } = useToast();
  const [kind, setKind] = useState<string>(REPORT_LIST[0][0]); const [range, setRange] = useState({ from: '', to: '' }); const q = useReport(panel, kind, range.from, range.to); const [busy, setBusy] = useState(false);
  const dl = async (fmt: 'xlsx' | 'pdf') => { setBusy(true); try { await downloadReport(panel, kind, fmt, range.from, range.to); toast(`Downloaded bogo-${kind}.${fmt}`, 'success'); } catch (e) { toast(msgOf(e), 'error'); } finally { setBusy(false); } };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold">Report<Select value={kind} onChange={(e) => setKind(e.target.value)} className="mt-1">{REPORT_LIST.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></label>
        <DateRange {...range} set={(from, to) => setRange({ from, to })} />
        {can('bogo.export') && <div className="flex gap-2"><Button disabled={busy} onClick={() => dl('xlsx')}><Download aria-hidden size={14} />Excel</Button><Button disabled={busy} onClick={() => dl('pdf')}><Download aria-hidden size={14} />PDF</Button></div>}
      </div>
      {q.isLoading ? <ListSkeleton label="Loading report" /> : q.isError || !q.data ? <ErrorBanner message={msgOf(q.error)} /> : (
        <div className="overflow-x-auto"><Table caption={q.data.title}>
          <THead><Tr>{q.data.columns.map((c) => <Th key={c.key}>{c.label}</Th>)}</Tr></THead>
          <TBody>{q.data.rows.length === 0 ? <Tr><Td colSpan={q.data.columns.length} className="text-muted">No data for this period.</Td></Tr> : q.data.rows.map((r, i) => <Tr key={i}>{q.data!.columns.map((c) => <Td key={c.key}>{cell(r[c.key], c.type)}</Td>)}</Tr>)}
            {q.data.totals && q.data.rows.length > 0 && <Tr className="bg-navy-50 font-bold">{q.data.columns.map((c, i) => <Td key={c.key}>{i === 0 ? 'Total' : q.data!.totals![c.key] === undefined ? '' : cell(q.data!.totals![c.key], c.type)}</Td>)}</Tr>}</TBody></Table></div>
      )}
    </div>
  );
}

export function BogoManager({ panel }: { panel: Panel }) {
  const [tab, setTab] = useState('offers'); void today; void BarChart3;
  if (MOCK_MODE) return <EmptyState title="BOGO offers need the live server" body="This screen talks to the real API. Start the backend and set VITE_API_URL." />;
  return <Tabs value={tab} onChange={setTab} items={[{ key: 'offers', label: 'Offers', panel: <Offers panel={panel} /> }, { key: 'dashboard', label: 'Dashboard', panel: <Dashboard panel={panel} /> }, { key: 'reports', label: 'Reports', panel: <Reports panel={panel} /> }]} />;
}
