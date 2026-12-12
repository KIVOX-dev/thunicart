import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, MOCK_MODE, newIdempotencyKey } from '../api/http';
import { applyFieldIssues } from '../api/field-issues';
import type { Item } from '../catalog/types';
import { listEnvelope } from '../catalog/types';
import { transferDto } from './types';
import { useScanFeedback } from './use-scan-feedback';

const KEY = ['transfers'] as const;
const list = listEnvelope(transferDto);

interface LiveTransfer {
  id: string; transferNumber: string; status: 'requested' | 'dispatched' | 'partly_received' | 'received' | 'cancelled'; fromStoreId: string; toStoreId: string; fromStoreName: string; toStoreName: string; requestedAt: string;
  lines: { variantId: string; itemId: string; itemCode: string; name: string; size: string; qty: number; receivedQty: number }[];
}
const LIVE_STATUS = { requested: 'requested', dispatched: 'in-transit', partly_received: 'in-transit', received: 'received', cancelled: 'cancelled' } as const;
/** The demo data is already in the screen's shape; the live API's transfer is renamed to match. */
function asTransfer(raw: unknown) {
  if (MOCK_MODE) return transferDto.parse(raw);
  const t = raw as LiveTransfer;
  return transferDto.parse({
    id: t.id, number: t.transferNumber, status: LIVE_STATUS[t.status], fromStoreId: t.fromStoreId, toStoreId: t.toStoreId, fromName: t.fromStoreName, toName: t.toStoreName, createdAt: t.requestedAt,
    lines: t.lines.map((l) => ({ id: l.variantId, variantId: l.variantId, itemId: l.itemId, code: l.itemCode, name: l.name, size: l.size, qty: l.qty, receivedQty: l.receivedQty })),
    lastLineId: null, pieces: t.lines.reduce((n, l) => n + l.qty, 0),
  });
}
const refreshStock = (qc: ReturnType<typeof useQueryClient>) => Promise.all([KEY[0], 'items', 'ledger', 'reorder'].map((k) => qc.invalidateQueries({ queryKey: [k] })));

export function useTransfers() {
  return useInfiniteQuery({
    queryKey: [...KEY, 'list'], initialPageParam: 1,
    queryFn: async ({ pageParam }) => {
      const raw = await api.get<{ items: unknown[]; total: number; nextPage: number | null }>('/stock/transfers', { page: pageParam, pageSize: 20 });
      return MOCK_MODE ? list.parse(raw) : list.parse({ ...raw, items: raw.items.map(asTransfer) });
    },
    getNextPageParam: (l) => l.nextPage ?? undefined,
  });
}

/** Request form: from, to and a line grid. Scan or search adds a line, and scanning an item already listed adds one piece. */
export function useTransferRequest(onDone: (id: string) => void) {
  const qc = useQueryClient();
  const [fromStoreId, setFrom] = useState('');
  const [toStoreId, setTo] = useState('');
  const [lines, setLines] = useState<Array<{ variantId: string; code: string; name: string; size: string; qty: string }>>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<{ message: string; requestId?: string } | null>(null);
  const [key] = useState(newIdempotencyKey);
  const m = useMutation({ mutationFn: async (b: unknown) => asTransfer(await api.post('/stock/transfers', b, { idempotencyKey: key })), onSuccess: () => qc.invalidateQueries({ queryKey: KEY }) });
  const submit = async () => {
    setErrors({}); setBanner(null);
    try { onDone((await m.mutateAsync({ fromStoreId, toStoreId, lines: lines.map((l) => ({ variantId: l.variantId, qty: Math.round(Number(l.qty) || 0) })) })).id); } catch (e) {
      const r = applyFieldIssues(e); setErrors(r.errors); setBanner(r.banner);
    }
  };
  return {
    fromStoreId, setFrom, toStoreId, setTo, lines, errors, banner, saving: m.isPending, submit,
    addItem: (i: Item, variantId?: string) => setLines((s) => {
      const v = (variantId ? i.variants.find((x) => x.id === variantId) : i.variants[0])!;
      return s.some((l) => l.variantId === v.id) ? s.map((l) => (l.variantId === v.id ? { ...l, qty: String(Number(l.qty) + 1) } : l)) : [...s, { variantId: v.id, code: i.code, name: i.name, size: v.size, qty: '1' }];
    }),
    setQty: (variantId: string, qty: string) => setLines((s) => s.map((l) => (l.variantId === variantId ? { ...l, qty } : l))),
    remove: (variantId: string) => setLines((s) => s.filter((l) => l.variantId !== variantId)),
  };
}

/** One transfer: dispatch, then receive by scanning at the other store. */
export function useTransferDetail(id: string | undefined) {
  const qc = useQueryClient();
  const feedback = useScanFeedback();
  const q = useQuery({ queryKey: [...KEY, id], enabled: !!id, queryFn: async () => asTransfer(await api.get(`/stock/transfers/${id}`)) });
  const put = (t: unknown) => { const parsed = asTransfer(t); qc.setQueryData([...KEY, id], parsed); return parsed; };
  // On the live API the count is kept on this screen and sent once, when receiving is finished.
  const [counted, setCounted] = useState<Record<string, number>>({});
  const saved = q.data;
  const transfer = saved && !MOCK_MODE ? { ...saved, lines: saved.lines.map((l) => ({ ...l, receivedQty: l.receivedQty + (counted[l.id] ?? 0) })) } : saved;
  const act = (action: 'dispatch' | 'cancel') => ({ mutationFn: async () => put(await api.post(`/stock/transfers/${id}/${action}`)), onSuccess: () => refreshStock(qc) });
  const scanOne = async (code: string) => {
    if (MOCK_MODE) return put(await api.post(`/stock/transfers/${id}/scan-receive`, { barcode: code })).lastLineId;
    const found = await api.get<{ variant: { id: string } }>('/items/lookup', { barcode: code });
    const line = transfer?.lines.find((l) => l.id === found.variant.id);
    if (!line) throw new ApiError(422, 'NOT_ON_TRANSFER', 'This item is not on the transfer.');
    if (line.receivedQty >= line.qty) throw new ApiError(422, 'ALL_RECEIVED', 'Every piece of this item is already counted.');
    setCounted((c) => ({ ...c, [line.id]: (c[line.id] ?? 0) + 1 }));
    return line.id;
  };
  return {
    query: q, transfer, feedback,
    scan: (code: string) => feedback.run(code, scanOne),
    setReceived: useMutation({
      mutationFn: async (v: { lineId: string; qty: number }) => {
        if (MOCK_MODE) { put(await api.patch(`/stock/transfers/${id}/lines/${v.lineId}`, { receivedQty: v.qty })); return; }
        const line = saved?.lines.find((l) => l.id === v.lineId);
        if (line) setCounted((c) => ({ ...c, [v.lineId]: Math.max(0, Math.min(line.qty - line.receivedQty, v.qty - line.receivedQty)) }));
      },
    }),
    dispatch: useMutation(act('dispatch')),
    receive: useMutation({
      mutationFn: async () => put(await api.post(`/stock/transfers/${id}/receive`, MOCK_MODE ? {} : { lines: Object.entries(counted).filter(([, n]) => n > 0).map(([variantId, receivedQty]) => ({ variantId, receivedQty })), final: true })),
      onSuccess: () => { setCounted({}); return refreshStock(qc); },
    }),
    cancel: useMutation(act('cancel')),
  };
}
