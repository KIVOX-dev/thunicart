import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Clock, History, Pencil, Play, RotateCcw, Search, Timer, XCircle } from 'lucide-react';
import { formatPaise } from '@thunikart/shared';
import { Badge, Button, Checkbox, EmptyState, Field, Input, ListSkeleton, Modal, Select, Table, TBody, Td, Th, THead, Tr, Tabs, useToast } from '@thunikart/ui';
import { ErrorBanner } from '../ErrorBanner';
import { StatCard } from '../reports/StatCard';
import { ProductPicker, type Chosen } from '../bogo/ProductPicker';
import { useCan } from '../../features/auth/permissions';
import { rupeesToPaise } from '../../features/api/money';
import {
  DURATIONS, MODE_LABEL, SOURCE_LABEL, formatDuration, msgOf, useCounts, useHistory, usePricingActions, useSchedules, useSettings, useVariantPricing,
  type HistoryRow, type Schedule, type ScheduleStatus,
} from '../../features/pricing/use-pricing';

const money = (p: number | null | undefined) => (p == null ? '—' : formatPaise(p));
const TONE: Record<ScheduleStatus, 'success' | 'warning' | 'danger' | 'neutral' | 'accent'> = { active: 'success', scheduled: 'accent', expired: 'neutral', reset: 'warning', cancelled: 'neutral' };
const STATUS_LABEL: Record<ScheduleStatus, string> = { active: 'Running', scheduled: 'Scheduled', expired: 'Expired', reset: 'Reset early', cancelled: 'Cancelled' };
const when = (p: { date: string; time: string }) => `${p.date} ${p.time}`;
const local = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** Ticks every 15 s so the remaining time counts down between list refreshes. */
function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

function resetStatus(s: Schedule, now: number): string {
  if (s.status === 'active') return `Resets to ${money(s.defaultPrice)} at ${when(s.end)}`;
  if (s.status === 'scheduled') return `Starts ${when(s.start)}`;
  if (s.status === 'expired') return s.overdue ? `Ended at ${when(s.end)}, price already back (recording…)` : `Restored at ${when(s.end)}`;
  if (s.status === 'reset') return `Reset by hand ${local(s.endedAt)}`;
  void now; return 'Cancelled before it started';
}
function remaining(s: Schedule, now: number) {
  if (s.status === 'active') return formatDuration(new Date(s.endAt).getTime() - now);
  if (s.status === 'scheduled') return `starts in ${formatDuration(new Date(s.startAt).getTime() - now)}`;
  return '—';
}

/* ---------------- dashboard ---------------- */
type Dialog = { kind: 'extend' | 'price' | 'reset' | 'cancel'; s: Schedule } | { kind: 'history'; variantId: string; scheduleId?: string; title: string } | null;

function Dashboard() {
  const can = useCan(); const now = useNow();
  const counts = useCounts();
  const [f, setF] = useState({ status: 'open', mode: '', q: '', page: 1 });
  const list = useSchedules(f);
  const [dlg, setDlg] = useState<Dialog>(null);
  const edit = can('pricing.edit');
  return (
    <div className="flex flex-col gap-4">
      {counts.data && (
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <StatCard label="Running now" value={counts.data.active} />
          <StatCard label="Scheduled" value={counts.data.scheduled} />
          <StatCard label="Ending within 1 hour" value={counts.data.expiringSoon} />
          <StatCard label="Daily reset prices" value={counts.data.dailyReset} />
          <StatCard label="Ended today" value={counts.data.endedToday} />
          <StatCard label="Waiting to be recorded" value={counts.data.pendingReset} hint="Prices are already back; the scheduler records it within a minute" />
        </dl>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="relative min-w-[14rem] flex-1"><Search aria-hidden size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" /><Input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} placeholder="Product name, SKU, item code or barcode" aria-label="Search prices" className="pl-9" /></div>
        <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })} aria-label="Status" className="w-48">
          <option value="open">Running and scheduled</option><option value="active">Running</option><option value="scheduled">Scheduled</option><option value="expired">Expired</option><option value="reset">Reset early</option><option value="cancelled">Cancelled</option><option value="all">All</option>
        </Select>
        <Select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value, page: 1 })} aria-label="Mode" className="w-40"><option value="">All modes</option><option value="temporary">Temporary</option><option value="daily_reset">Daily reset</option></Select>
      </div>
      {list.isError && <ErrorBanner message={msgOf(list.error)} onRetry={() => void list.refetch()} />}
      {list.isLoading ? <ListSkeleton label="Loading prices" /> : list.data && list.data.items.length === 0 ? (
        <EmptyState title="No temporary prices here" body="Use “New price change” to set a temporary, daily reset or scheduled price." />
      ) : list.data && (
        <div className="overflow-x-auto">
          <Table caption="Temporary selling prices">
            <THead><Tr><Th>Product</Th><Th>SKU</Th><Th className="text-right">Default price</Th><Th className="text-right">Current price</Th><Th className="text-right">Temporary price</Th><Th>Start</Th><Th>Expiry</Th><Th>Remaining</Th><Th>Mode</Th><Th>Reset status</Th><Th><span className="sr-only">Actions</span></Th></Tr></THead>
            <TBody>
              {list.data.items.map((s) => (
                <Tr key={s.id}>
                  <Td><b className="block">{s.productName}</b><span className="text-xs text-muted">{s.scheduleNo}{s.size ? ` · ${s.size}` : ''}{s.color ? ` · ${s.color}` : ''} · MRP {money(s.mrp)}</span></Td>
                  <Td className="font-mono text-xs">{s.sku}</Td>
                  <Td className="text-right">{money(s.defaultPrice)}{s.permanentPrice == null && <span className="block text-xs text-muted">= MRP</span>}</Td>
                  <Td className="text-right"><b>{money(s.currentPrice)}</b><span className="block text-xs text-muted">{SOURCE_LABEL[s.currentSource]}</span></Td>
                  <Td className="text-right">{money(s.tempPrice)}{s.priority ? <span className="block text-xs text-muted">priority {s.priority}</span> : null}</Td>
                  <Td className="whitespace-nowrap text-sm">{when(s.start)}</Td>
                  <Td className="whitespace-nowrap text-sm">{when(s.end)}</Td>
                  <Td className="whitespace-nowrap text-sm">{remaining(s, now)}</Td>
                  <Td>{MODE_LABEL[s.mode]}{s.status === 'scheduled' && <span className="block text-xs text-muted">scheduled</span>}</Td>
                  <Td className="text-sm"><Badge tone={TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge><span className="mt-1 block text-xs text-muted">{resetStatus(s, now)}</span></Td>
                  <Td>
                    <div className="flex flex-wrap justify-end gap-1">
                      {edit && (s.status === 'active' || s.status === 'scheduled') && <>
                        <Button size="sm" onClick={() => setDlg({ kind: 'extend', s })} aria-label={`Extend ${s.scheduleNo}`}><Timer aria-hidden size={14} />Extend</Button>
                        <Button size="sm" onClick={() => setDlg({ kind: 'price', s })} aria-label={`Change price of ${s.scheduleNo}`}><Pencil aria-hidden size={14} />Price</Button>
                      </>}
                      {edit && s.status === 'active' && <Button size="sm" variant="danger" onClick={() => setDlg({ kind: 'reset', s })}><RotateCcw aria-hidden size={14} />Reset now</Button>}
                      {edit && s.status === 'scheduled' && <Button size="sm" variant="danger" onClick={() => setDlg({ kind: 'cancel', s })}><XCircle aria-hidden size={14} />Cancel</Button>}
                      <Button size="sm" variant="ghost" onClick={() => setDlg({ kind: 'history', variantId: s.variantId, title: s.productName })} aria-label={`Price history of ${s.productName}`}><History aria-hidden size={14} />History</Button>
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      {list.data && (list.data.nextPage || f.page > 1) && (
        <div className="flex items-center justify-between text-sm"><span>{list.data.total} price{list.data.total === 1 ? '' : 's'}</span><span className="flex gap-2"><Button size="sm" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button><Button size="sm" disabled={!list.data.nextPage} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button></span></div>
      )}
      {dlg && dlg.kind === 'history' && <HistoryModal variantId={dlg.variantId} title={dlg.title} onClose={() => setDlg(null)} />}
      {dlg && dlg.kind !== 'history' && <ActionModal dlg={dlg} onClose={() => setDlg(null)} />}
    </div>
  );
}

function ActionModal({ dlg, onClose }: { dlg: Exclude<Dialog, null | { kind: 'history' }>; onClose: () => void }) {
  const { toast } = useToast(); const act = usePricingActions(); const s = dlg.s;
  const [duration, setDuration] = useState('1h'); const [endDate, setEndDate] = useState(s.end.date); const [endTime, setEndTime] = useState(s.end.time);
  const [price, setPrice] = useState(String(s.tempPrice / 100)); const [err, setErr] = useState('');
  const go = async () => {
    setErr('');
    try {
      if (dlg.kind === 'extend') await act.run({ kind: 'extend', id: s.id, duration, ...(duration === 'custom' ? { endDate, endTime } : {}) });
      else if (dlg.kind === 'price') { const p = rupeesToPaise(price); if (!(p > 0)) return setErr('Enter a price above zero'); if (p > s.mrp) return setErr(`It cannot be above the MRP (${money(s.mrp)})`); await act.run({ kind: 'price', id: s.id, price: p }); }
      else await act.run({ kind: dlg.kind, id: s.id });
      toast(dlg.kind === 'reset' ? `${s.productName} is back to ${money(s.defaultPrice)}.` : dlg.kind === 'cancel' ? `${s.scheduleNo} cancelled.` : `${s.scheduleNo} updated.`, 'success'); onClose();
    } catch (e) { setErr(msgOf(e)); }
  };
  const title = { extend: 'Extend duration', price: 'Change temporary price', reset: 'Reset price now?', cancel: 'Cancel scheduled price?' }[dlg.kind];
  return (
    <Modal open onClose={onClose} title={`${title} · ${s.productName}`} footer={<><Button onClick={onClose}>Close</Button><Button variant={dlg.kind === 'reset' || dlg.kind === 'cancel' ? 'danger' : 'primary'} loading={act.busy} onClick={() => void go()}>{dlg.kind === 'reset' ? 'Reset now' : dlg.kind === 'cancel' ? 'Cancel price' : 'Save'}</Button></>}>
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-muted">{s.scheduleNo} · {money(s.tempPrice)} from {when(s.start)} to {when(s.end)} ({s.timezone}). Default price {money(s.defaultPrice)}, MRP {money(s.mrp)}.</p>
        {dlg.kind === 'extend' && <>
          <Field label="Extend by">{(p) => (
            <Select {...p} value={duration} onChange={(e) => setDuration(e.target.value)}>
              {DURATIONS.filter((d) => d.key !== 'custom').map((d) => <option key={d.key} value={d.key}>{d.label} more</option>)}
              <option value="daily">Until the next daily reset</option><option value="custom">Until a date and time…</option>
            </Select>)}</Field>
          {duration === 'custom' && <div className="grid grid-cols-2 gap-2"><Field label="New end date">{(p) => <Input {...p} type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />}</Field><Field label="New end time">{(p) => <Input {...p} type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />}</Field></div>}
        </>}
        {dlg.kind === 'price' && <Field label="Temporary price (₹)" hint={`At most the MRP, ${money(s.mrp)}`}>{(p) => <Input {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>}
        {dlg.kind === 'reset' && <p>The temporary price stops now, on the website and at the billing counter. The product goes back to its default price, <b>{money(s.defaultPrice)}</b>{s.permanentPrice == null ? ' (MRP, as no selling price is set)' : ''}. Bills already made keep their prices.</p>}
        {dlg.kind === 'cancel' && <p>The price will not start. Nothing changes for customers now.</p>}
        {err && <p role="alert" className="font-semibold text-danger">{err}</p>}
      </div>
    </Modal>
  );
}

const ACTION_LABEL: Record<string, string> = {
  permanent_set: 'Permanent price set', permanent_removed: 'Permanent price removed (sells at MRP)', temp_created: 'Temporary price created', activated: 'Temporary price started', expired: 'Temporary price ended, reset',
  reset_now: 'Reset by hand', cancelled: 'Scheduled price cancelled', extended: 'Duration extended', price_changed: 'Temporary price changed', sale_today: 'Sale today set', sale_end: 'Sale today ended',
};
const SOURCE: Record<HistoryRow['source'], string> = { user: '', scheduler: 'automatic', catchup: 'automatic, after the server was down', item_form: 'item screen' };

function HistoryList({ rows }: { rows: HistoryRow[] }) {
  if (!rows.length) return <p className="text-sm text-muted">No price changes recorded yet.</p>;
  return (
    <ul className="text-sm">
      {rows.map((r) => (
        <li key={r.id} className="border-b border-line py-2">
          <div className="flex flex-wrap justify-between gap-2"><b>{ACTION_LABEL[r.action] ?? r.action}{r.scheduleNo ? ` · ${r.scheduleNo}` : ''}</b><span className="text-xs text-muted">{local(r.at)}</span></div>
          <p className="text-xs text-muted">
            {r.effectiveBefore != null && r.effectiveAfter != null ? `Price ${money(r.effectiveBefore)} → ${money(r.effectiveAfter)}` : ''}
            {r.permanentBefore !== r.permanentAfter ? ` · permanent ${money(r.permanentBefore)} → ${money(r.permanentAfter)}` : ''}
            {r.tempPrice ? ` · temporary ${money(r.tempPrice)}` : ''}{r.mrp ? ` · MRP ${money(r.mrp)}` : ''}
            {' · '}{r.userName ?? 'System'}{SOURCE[r.source] ? ` (${SOURCE[r.source]})` : ''}
          </p>
        </li>
      ))}
    </ul>
  );
}

function HistoryModal({ variantId, title, onClose }: { variantId: string; title: string; onClose: () => void }) {
  const can = useCan(); const { toast } = useToast(); const act = usePricingActions();
  const info = useVariantPricing(variantId); const [page, setPage] = useState(1); const hist = useHistory({ variantId, page });
  const [perm, setPerm] = useState(''); const [err, setErr] = useState('');
  const savePermanent = async (remove: boolean) => {
    setErr(''); const p = remove ? null : rupeesToPaise(perm);
    if (!remove && !(p! > 0)) return setErr('Enter a price above zero');
    if (!remove && info.data && p! > info.data.mrp) return setErr(`It cannot be above the MRP (${money(info.data.mrp)})`);
    try { await act.run({ kind: 'permanent', variantId, price: p }); setPerm(''); toast(remove ? 'Permanent price removed. The product sells at MRP.' : 'Permanent price saved.', 'success'); } catch (e) { setErr(msgOf(e)); }
  };
  const d = info.data;
  return (
    <Modal open onClose={onClose} title={`Prices · ${title}`} className="!w-[min(96vw,48rem)]">
      {!d ? <ListSkeleton label="Loading prices" /> : (
        <div className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-4"><StatCard label="MRP" value={money(d.mrp)} hint="Never changed by price resets" /><StatCard label="Permanent price" value={d.sellingPrice || d.offerPrice ? money(d.offerPrice || d.sellingPrice) : 'Not set'} hint={d.sellingPrice || d.offerPrice ? undefined : 'Sells at MRP'} /><StatCard label="Current price" value={money(d.currentPrice)} hint={SOURCE_LABEL[d.currentSource]} /><StatCard label="Temporary prices" value={d.schedules.length} hint="Running or scheduled" /></dl>
          {can('pricing.edit') && (
            <div className="flex flex-wrap items-end gap-2 rounded-xl border-2 border-navy-100 p-3">
              <Field label="Change permanent price (₹)" hint="Stays until changed again. A running temporary price keeps applying; this price comes back when it ends." className="min-w-[14rem] flex-1">{(p) => <Input {...p} inputMode="decimal" value={perm} onChange={(e) => setPerm(e.target.value)} placeholder={String(d.defaultPrice / 100)} />}</Field>
              <Button variant="primary" loading={act.busy} onClick={() => void savePermanent(false)}>Save permanent price</Button>
              {(d.sellingPrice || d.offerPrice) && <Button onClick={() => void savePermanent(true)}>Remove (sell at MRP)</Button>}
              {err && <p role="alert" className="w-full text-sm font-semibold text-danger">{err}</p>}
            </div>
          )}
          <div><h3 className="mb-1 font-bold">Price history</h3>{hist.data ? <HistoryList rows={hist.data.items} /> : <ListSkeleton label="Loading history" />}
            {hist.data && (hist.data.nextPage || page > 1) && <div className="mt-2 flex justify-end gap-2"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button><Button size="sm" disabled={!hist.data.nextPage} onClick={() => setPage(page + 1)}>Older</Button></div>}
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ---------------- new price change ---------------- */
type Mode = 'permanent' | 'temporary' | 'daily_reset';
function NewPrice({ onDone }: { onDone: () => void }) {
  const { toast } = useToast(); const act = usePricingActions(); const settings = useSettings();
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [mode, setMode] = useState<Mode>('temporary');
  const [price, setPrice] = useState(''); const [removePermanent, setRemovePermanent] = useState(false);
  const [duration, setDuration] = useState('1h'); const [later, setLater] = useState(false);
  const [startDate, setStartDate] = useState(''); const [startTime, setStartTime] = useState('09:00'); const [endDate, setEndDate] = useState(''); const [endTime, setEndTime] = useState('22:00');
  const [priority, setPriority] = useState('0'); const [note, setNote] = useState(''); const [err, setErr] = useState('');
  const s = settings.data;
  const p = rupeesToPaise(price);
  const overMrp = chosen.filter((c) => c.product && p > c.product.mrp);
  const summary = useMemo(() => {
    if (mode === 'permanent') return removePermanent ? 'The permanent price is removed: these products sell at MRP. MRP itself is not changed.' : `New permanent price ${p ? money(p) : '…'}. It stays until changed again and is never reset automatically.`;
    const from = later && startDate ? `${startDate} ${startTime}` : 'now';
    const to = mode === 'daily_reset' ? `the daily reset at ${s?.dailyResetTime ?? '23:59'}` : duration === 'custom' ? (endDate ? `${endDate} ${endTime}` : '…') : `${DURATIONS.find((d) => d.key === duration)?.label} later`;
    return `${p ? money(p) : '…'} from ${from} until ${to} (${s?.timezone ?? 'Asia/Kolkata'} time). Then each product goes back to its permanent price, or MRP if none is set.`;
  }, [mode, removePermanent, p, later, startDate, startTime, duration, endDate, endTime, s]);

  const submit = async () => {
    setErr('');
    if (!chosen.length) return setErr('Choose at least one product.');
    if (!(mode === 'permanent' && removePermanent)) { if (!(p > 0)) return setErr('Enter a price above zero.'); if (overMrp.length) return setErr(`The price is above the MRP of ${overMrp.map((c) => c.product?.name).join(', ')}.`); }
    try {
      if (mode === 'permanent') {
        for (const c of chosen) await act.run({ kind: 'permanent', variantId: c.variantId, price: removePermanent ? null : p });
        toast(`Permanent price saved for ${chosen.length} product${chosen.length === 1 ? '' : 's'}.`, 'success');
      } else {
        if (later && !startDate) return setErr('Choose the start date, or start now.');
        if (mode === 'temporary' && duration === 'custom' && !endDate) return setErr('Choose the end date and time.');
        await act.run({ kind: 'create', body: { variantIds: chosen.map((c) => c.variantId), mode, price: p, duration: mode === 'daily_reset' ? 'daily' : duration, startDate: later ? startDate : null, startTime: later ? startTime : null, endDate: mode === 'temporary' && duration === 'custom' ? endDate : null, endTime: mode === 'temporary' && duration === 'custom' ? endTime : null, priority: Number(priority) || 0, note } });
        toast(later ? 'Price scheduled.' : 'Temporary price is live on the website and at the counter.', 'success');
      }
      setChosen([]); setPrice(''); setNote(''); onDone();
    } catch (e) { setErr(msgOf(e)); }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <ProductPicker source="pricing" label="Products" chosen={chosen} onChange={setChosen} withQty={false} hint="The price shown is the current selling price. Choose one or many." />
      <div className="flex flex-col gap-3">
        <fieldset className="rounded-xl border-2 border-navy-100 p-3">
          <legend className="px-1 text-sm font-bold">Price update mode</legend>
          {([['permanent', 'Permanent', 'Stays until you change it'], ['temporary', 'Temporary', 'For a set time, or a custom start and end'], ['daily_reset', 'Daily reset', `For today; resets at ${s?.dailyResetTime ?? '23:59'}`]] as const).map(([k, l, h]) => (
            <label key={k} className="flex cursor-pointer items-start gap-2 py-1 text-sm"><input type="radio" name="mode" className="mt-1" checked={mode === k} onChange={() => setMode(k)} /><span><b>{l}</b><span className="block text-xs text-muted">{h}</span></span></label>
          ))}
        </fieldset>
        {!(mode === 'permanent' && removePermanent) && <Field label={mode === 'permanent' ? 'New permanent price (₹)' : 'Temporary price (₹)'} hint="At most the MRP">{(f) => <Input {...f} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>}
        {mode === 'permanent' && <Checkbox label="Remove the permanent price (sell at MRP)" checked={removePermanent} onChange={(e) => setRemovePermanent(e.target.checked)} />}
        {mode !== 'permanent' && <>
          {mode === 'temporary' && <Field label="Duration">{(f) => <Select {...f} value={duration} onChange={(e) => setDuration(e.target.value)}>{DURATIONS.map((d) => <option key={d.key} value={d.key}>{d.label}</option>)}</Select>}</Field>}
          <Checkbox label="Start later (schedule)" checked={later} onChange={(e) => setLater(e.target.checked)} />
          {later && <div className="grid grid-cols-2 gap-2"><Field label="Start date">{(f) => <Input {...f} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />}</Field><Field label="Start time">{(f) => <Input {...f} type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />}</Field></div>}
          {mode === 'temporary' && duration === 'custom' && <div className="grid grid-cols-2 gap-2"><Field label="End date">{(f) => <Input {...f} type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />}</Field><Field label="End time">{(f) => <Input {...f} type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />}</Field></div>}
          {s?.allowOverlapByPriority && <Field label="Priority" hint="When temporary prices overlap, the highest priority applies">{(f) => <Input {...f} type="number" min={0} max={1000} value={priority} onChange={(e) => setPriority(e.target.value)} />}</Field>}
          <Field label="Note (optional)">{(f) => <Input {...f} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Weekend flash sale" />}</Field>
        </>}
        <p className="rounded-lg bg-teal-50 p-3 text-sm"><CalendarClock aria-hidden size={14} className="mr-1 inline" />{summary}</p>
        {err && <p role="alert" className="text-sm font-semibold text-danger">{err}</p>}
        <Button variant="primary" loading={act.busy} onClick={() => void submit()}>{mode === 'permanent' ? 'Save permanent price' : later ? 'Schedule price' : 'Apply price now'}</Button>
      </div>
    </div>
  );
}

/* ---------------- history and settings ---------------- */
function AllHistory() {
  const [page, setPage] = useState(1); const h = useHistory({ page });
  if (h.isError) return <ErrorBanner message={msgOf(h.error)} />;
  if (!h.data) return <ListSkeleton label="Loading history" />;
  return (
    <div>
      <ul className="text-sm">{h.data.items.length === 0 ? <li className="text-muted">No price changes recorded yet.</li> : h.data.items.map((r) => <li key={r.id} className="border-b border-line py-1"><b>{r.productName || r.itemCode}</b> <span className="text-xs text-muted">({r.itemCode})</span><HistoryList rows={[r]} /></li>)}</ul>
      {(h.data.nextPage || page > 1) && <div className="mt-2 flex justify-end gap-2"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</Button><Button size="sm" disabled={!h.data.nextPage} onClick={() => setPage(page + 1)}>Older</Button></div>}
    </div>
  );
}

function SettingsPanel() {
  const can = useCan(); const { toast } = useToast(); const q = useSettings(); const act = usePricingActions();
  const [v, setV] = useState<{ dailyResetTime: string; timezone: string; allowOverlapByPriority: boolean } | null>(null);
  useEffect(() => { if (q.data && !v) setV(q.data); }, [q.data, v]);
  if (q.isError) return <ErrorBanner message={msgOf(q.error)} />;
  if (!v) return <ListSkeleton label="Loading settings" />;
  const editable = can('pricing.approve');
  const save = async () => { try { await act.run({ kind: 'settings', body: v }); toast('Price settings saved.', 'success'); } catch (e) { toast(msgOf(e), 'error'); } };
  const run = async () => { try { const r = (await act.run({ kind: 'run' })) as { skipped?: string; activated?: number; expired?: number }; toast(r?.skipped ? `Skipped: ${r.skipped}` : `Done: ${r.activated ?? 0} started, ${r.expired ?? 0} reset.`, 'success'); } catch (e) { toast(msgOf(e), 'error'); } };
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <Field label="Daily reset time" hint="Daily reset prices end at this time each day">{(p) => <Input {...p} type="time" disabled={!editable} value={v.dailyResetTime} onChange={(e) => setV({ ...v, dailyResetTime: e.target.value })} />}</Field>
      <Field label="Business time zone" hint="All start, end and reset times use this zone">{(p) => <Input {...p} disabled={!editable} value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })} placeholder="Asia/Kolkata" />}</Field>
      <Checkbox label="Allow overlapping temporary prices; the highest priority applies" disabled={!editable} checked={v.allowOverlapByPriority} onChange={(e) => setV({ ...v, allowOverlapByPriority: e.target.checked })} />
      <p className="text-xs text-muted"><Clock aria-hidden size={12} className="mr-1 inline" />Prices start and end on time by themselves, on the website and at the counter, even if nobody has the admin open. A background job records each start and reset within a minute, and catches up after the server has been down.</p>
      {editable && <div className="flex gap-2"><Button variant="primary" loading={act.busy} onClick={() => void save()}>Save settings</Button><Button onClick={() => void run()}><Play aria-hidden size={14} />Run scheduler now</Button></div>}
    </div>
  );
}

export function PricingManager() {
  const can = useCan(); const [tab, setTab] = useState('dashboard');
  return (
    <Tabs value={tab} onChange={setTab} items={[
      { key: 'dashboard', label: 'Reset dashboard', panel: <Dashboard /> },
      ...(can('pricing.create') || can('pricing.edit') ? [{ key: 'new', label: 'New price change', panel: <NewPrice onDone={() => setTab('dashboard')} /> }] : []),
      { key: 'history', label: 'Price history', panel: <AllHistory /> },
      { key: 'settings', label: 'Settings', panel: <SettingsPanel /> },
    ]} />
  );
}
