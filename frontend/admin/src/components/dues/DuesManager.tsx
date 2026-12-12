import { useState } from 'react';
import { Download, Plus, Printer, Trash2 } from 'lucide-react';
import { formatPaise } from '@thunikart/shared';
import { Badge, Button, EmptyState, Field, Input, ListSkeleton, Modal, Select, Table, TBody, Td, Th, THead, Tr, Tabs, useToast } from '@thunikart/ui';
import { ErrorBanner } from '../ErrorBanner';
import { StatCard } from '../reports/StatCard';
import { useCan } from '../../features/auth/permissions';
import { msgOf } from '../../features/bogo/use-bogo';
import { newIdempotencyKey } from '../../features/api/http';
import { DUE_MODES, DUE_REPORT_LIST, downloadDueReport, useCollect, useCustomerDues, useDueList, useDueReceipt, useDueReport, type DueMode, type DueReceipt } from '../../features/dues/use-dues';

const money = (p: number) => formatPaise(p);
const toPaise = (v: string) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
const cell = (v: unknown, type?: string) => (v === null || v === undefined || v === '' ? '—' : type === 'paise' ? money(Number(v)) : String(v));
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Prints a due payment receipt in its own small window, so the app around it is not printed. */
function printReceipt(r: DueReceipt) {
  const w = window.open('', '_blank', 'width=420,height=640'); if (!w) return;
  w.document.write(`<html><head><title>${esc(r.receiptNumber)}</title><style>body{font:13px sans-serif;padding:16px;max-width:380px}h1{font-size:16px;margin:0 0 4px}table{width:100%;border-collapse:collapse}td{padding:2px 0}td:last-child{text-align:right}hr{border:0;border-top:1px dashed #000}</style></head><body>
<h1>Payment receipt</h1><div>${esc(r.receiptNumber)} · ${esc(new Date(r.date).toLocaleString('en-IN'))}</div><hr>
<div><b>${esc(r.customer.name)}</b><br>${esc(r.customer.mobile)}</div><hr>
<table>${r.allocations.map((a) => `<tr><td>Against invoice ${esc(a.invoiceNumber)}</td><td>${esc(money(a.amount))}</td></tr>`).join('')}</table><hr>
<table><tr><td>Previous outstanding</td><td>${r.previousOutstanding === null ? '' : esc(money(r.previousOutstanding))}</td></tr>
<tr><td><b>Amount received</b></td><td><b>${esc(money(r.amount))}</b></td></tr>
${r.payments.map((p) => `<tr><td>&nbsp;&nbsp;${esc(p.mode)}${p.reference ? ` (${esc(p.reference)})` : ''}</td><td>${esc(money(p.amount))}</td></tr>`).join('')}
<tr><td><b>Remaining balance</b></td><td><b>${r.remainingOutstanding === null ? '' : esc(money(r.remainingOutstanding))}</b></td></tr></table>
<hr><div>Thank you.</div><script>window.onload=()=>{window.print()}</script></body></html>`);
  w.document.close();
}

function ReceiptModal({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useDueReceipt(id);
  return (
    <Modal open title="Payment receipt" onClose={onClose}>
      {q.isLoading ? <ListSkeleton label="Loading receipt" /> : !q.data ? <ErrorBanner message={msgOf(q.error)} /> : (
        <div className="flex flex-col gap-2 text-sm">
          <p><b>{q.data.receiptNumber}</b> · {new Date(q.data.date).toLocaleString('en-IN')}</p>
          <p>{q.data.customer.name} · {q.data.customer.mobile}</p>
          <ul className="rounded bg-mist p-2">{q.data.allocations.map((a) => <li key={a.invoiceId} className="flex justify-between"><span>Invoice {a.invoiceNumber}</span><span>{money(a.amount)}</span></li>)}</ul>
          <dl className="grid grid-cols-3 gap-2"><StatCard label="Previous outstanding" value={q.data.previousOutstanding === null ? '—' : money(q.data.previousOutstanding)} /><StatCard label="Received" value={money(q.data.amount)} /><StatCard label="Remaining" value={q.data.remainingOutstanding === null ? '—' : money(q.data.remainingOutstanding)} /></dl>
          <p className="text-xs text-muted">{q.data.payments.map((p) => `${p.mode} ${money(p.amount)}`).join(' · ')}</p>
          <Button variant="primary" onClick={() => printReceipt(q.data!)}><Printer size={14} /> Print receipt</Button>
        </div>
      )}
    </Modal>
  );
}

/** Collect a payment from a customer: one or several payment modes, full or part. Oldest invoice is cleared first. */
function CollectModal({ customerId, onClose }: { customerId: string; onClose: () => void }) {
  const { toast } = useToast(); const d = useCustomerDues(customerId); const collect = useCollect();
  const [lines, setLines] = useState<{ mode: DueMode; amount: string; reference: string }[]>([{ mode: 'cash', amount: '', reference: '' }]);
  const [notes, setNotes] = useState(''); const [receipt, setReceipt] = useState<string | null>(null);
  const [key] = useState(newIdempotencyKey); // one key per opened dialog: a double click can never collect twice
  const total = lines.reduce((a, l) => a + toPaise(l.amount), 0); const owed = d.data?.outstanding ?? 0;
  const up = (i: number, p: Partial<(typeof lines)[number]>) => setLines((cur) => cur.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const go = () => collect.mutate({ key, customerId, notes, payments: lines.filter((l) => toPaise(l.amount) > 0).map((l) => ({ mode: l.mode, amount: toPaise(l.amount), ...(l.reference ? { reference: l.reference } : {}) })) }, { onSuccess: (r) => { toast(`Collected ${money(r.amount)}. Balance ${money(r.remainingOutstanding)}.`, 'success'); setReceipt(r.id); }, onError: (e) => toast(msgOf(e), 'error') });
  if (receipt) return <ReceiptModal id={receipt} onClose={onClose} />;
  return (
    <Modal open title={`Collect payment${d.data ? ` · ${d.data.customerName}` : ''}`} onClose={onClose}>
      {d.isLoading ? <ListSkeleton label="Loading dues" /> : !d.data ? <ErrorBanner message={msgOf(d.error)} /> : (
        <div className="flex flex-col gap-3">
          <dl className="grid grid-cols-2 gap-2"><StatCard label="Total outstanding" value={money(owed)} /><StatCard label="Overdue" value={money(d.data.overdue)} /></dl>
          <ul className="max-h-32 overflow-y-auto rounded bg-mist p-2 text-xs">{d.data.bills.map((b) => <li key={b.id} className="flex justify-between"><span>{b.invoiceNumber} · {b.status}</span><span>{money(b.due)}</span></li>)}</ul>
          {lines.map((l, i) => (
            <div key={i} className="flex items-center gap-2">
              <Select value={l.mode} onChange={(e) => up(i, { mode: e.target.value as DueMode })} aria-label="Payment mode">{DUE_MODES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select>
              <Input type="number" min={0} step="0.01" value={l.amount} onChange={(e) => up(i, { amount: e.target.value })} placeholder="Amount (₹)" aria-label="Amount" />
              <Input value={l.reference} onChange={(e) => up(i, { reference: e.target.value })} placeholder="Reference" aria-label="Reference" />
              {lines.length > 1 && <button type="button" aria-label="Remove payment" className="tk-press grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-mist" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={16} /></button>}
            </div>
          ))}
          <div className="flex gap-2"><Button size="sm" onClick={() => setLines([...lines, { mode: 'upi', amount: '', reference: '' }])}><Plus size={14} /> Add payment method</Button><Button size="sm" onClick={() => setLines([{ mode: lines[0]!.mode, amount: String(owed / 100), reference: '' }])}>Pay full amount</Button></div>
          <Field label="Notes">{(p) => <Input {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} />}</Field>
          <p className="text-sm">Collecting <b>{money(total)}</b> · remaining after this <b>{money(Math.max(0, owed - total))}</b>{total > owed && <span className="text-danger"> · more than is owed</span>}</p>
          <Button variant="primary" disabled={total <= 0 || total > owed || collect.isPending} onClick={go}>{collect.isPending ? 'Saving…' : 'Collect payment'}</Button>
        </div>
      )}
    </Modal>
  );
}

const TONE = { Unpaid: 'danger', Partial: 'warning', Paid: 'success' } as const;
function Dues() {
  const can = useCan(); const [f, setF] = useState({ customerId: '', from: '', to: '', status: '', overdue: false }); const [page, setPage] = useState(1); const [pay, setPay] = useState<string | null>(null);
  const q = useDueList(f, page); const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }); setPage(1); };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-semibold">From<Input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} className="mt-1" /></label>
        <label className="text-xs font-semibold">To<Input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} className="mt-1" /></label>
        <Select value={f.status} onChange={(e) => set({ status: e.target.value })} aria-label="Status"><option value="">All statuses</option><option value="unpaid">Unpaid</option><option value="partial">Partly paid</option></Select>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={f.overdue} onChange={(e) => set({ overdue: e.target.checked })} /> Overdue only</label>
      </div>
      {q.data && <dl className="grid grid-cols-3 gap-3"><StatCard label="Total outstanding" value={money(q.data.totals.due)} /><StatCard label="Overdue" value={money(q.data.totals.overdue)} /><StatCard label="Open invoices" value={q.data.totals.invoices} /></dl>}
      {q.isLoading ? <ListSkeleton label="Loading dues" /> : q.isError ? <ErrorBanner message={msgOf(q.error)} /> : !q.data?.items.length ? <EmptyState title="Nothing is due" body="Bills where the customer paid only part show up here." /> : (
        <div className="overflow-x-auto"><Table caption="Customer dues"><THead><Tr><Th>Customer</Th><Th>Invoice</Th><Th>Bill date</Th><Th>Total</Th><Th>Paid</Th><Th>Due</Th><Th>Status</Th><Th>Last payment</Th><Th><span className="sr-only">Actions</span></Th></Tr></THead>
          <TBody>{q.data.items.map((r) => <Tr key={r.invoiceId}><Td>{r.customer}<br /><span className="text-xs text-muted">{r.mobile}</span></Td><Td>{r.invoiceNumber}</Td><Td>{r.billDate}</Td><Td>{money(r.total)}</Td><Td>{money(r.paid)}</Td><Td><b>{money(r.due)}</b>{r.overdue && <Badge tone="danger">Overdue</Badge>}</Td><Td><Badge tone={TONE[r.status as keyof typeof TONE] ?? 'neutral'}>{r.status}</Badge></Td><Td>{r.lastPayment || '—'}</Td>
            <Td>{can('pos.create') && <Button size="sm" onClick={() => setPay(r.customerId)}>Collect</Button>}</Td></Tr>)}</TBody></Table></div>
      )}
      {q.data && q.data.total > q.data.pageSize && <div className="flex items-center gap-2 text-sm"><Button size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page}</span><Button size="sm" disabled={page * q.data.pageSize >= q.data.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
      {pay && <CollectModal customerId={pay} onClose={() => setPay(null)} />}
    </div>
  );
}

function Reports() {
  const { toast } = useToast(); const can = useCan(); const [kind, setKind] = useState('customer-outstanding'); const [range, setRange] = useState({ from: '', to: '' });
  const q = useDueReport(kind, range);
  const dl = (fmt: 'xlsx' | 'pdf') => downloadDueReport(kind, fmt, range).catch((e) => toast(msgOf(e), 'error'));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Report">{DUE_REPORT_LIST.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select>
        <label className="text-xs font-semibold">From<Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} className="mt-1" /></label>
        <label className="text-xs font-semibold">To<Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} className="mt-1" /></label>
        {can('reports.export') && <><Button size="sm" onClick={() => dl('xlsx')}><Download size={14} /> Excel</Button><Button size="sm" onClick={() => dl('pdf')}><Download size={14} /> PDF</Button></>}
      </div>
      {q.isLoading ? <ListSkeleton label="Loading report" /> : q.isError || !q.data ? <ErrorBanner message={msgOf(q.error)} /> : !q.data.rows.length ? <EmptyState title="No rows" body="Nothing matches these dates." /> : (
        <div className="overflow-x-auto"><Table caption={q.data.title}><THead><Tr>{q.data.columns.map((c) => <Th key={c.key}>{c.label}</Th>)}</Tr></THead>
          <TBody>{q.data.rows.map((r, i) => <Tr key={i}>{q.data!.columns.map((c) => <Td key={c.key}>{cell(r[c.key], c.type)}</Td>)}</Tr>)}
            {q.data.totals && <Tr>{q.data.columns.map((c, i) => <Td key={c.key}><b>{i === 0 ? 'Total' : q.data!.totals![c.key] !== undefined ? cell(q.data!.totals![c.key], c.type) : ''}</b></Td>)}</Tr>}</TBody></Table></div>
      )}
    </div>
  );
}

/** Customer outstanding: who owes what, collecting payments with receipts, and the due reports. */
export function DuesManager() {
  const [tab, setTab] = useState('dues');
  return <Tabs value={tab} onChange={setTab} items={[{ key: 'dues', label: 'Customer dues', panel: <Dues /> }, { key: 'reports', label: 'Reports', panel: <Reports /> }]} />;
}
