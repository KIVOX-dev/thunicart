import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/http';

export const GST_RATES = [0, 5, 12, 18, 28] as const;
export const CHARGE_KINDS = [['transport', 'Transportation'], ['loading', 'Loading'], ['unloading', 'Unloading'], ['packing', 'Packing'], ['handling', 'Handling'], ['other', 'Other']] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number][0];
export interface Charge { kind: ChargeKind; amount: number; note?: string }
export interface CostLine { qty: number; gross: number; discount: number; net: number; gstRate: number; gst: number; recoverableGst: number; nonRecoverableGst: number; charges: number; totalPurchase: number; inventoryCost: number; landedUnitCost: number; gstInclusiveUnitCost: number }
export interface Totals { gross: number; discount: number; net: number; gst: number; recoverableGst: number; nonRecoverableGst: number; charges: number; totalPurchase: number; inventoryCost: number }
export interface EntryLine { variantId: string; qty: number; unitPrice: number; discountPercent?: number; discountAmount?: number; gstRate?: number; gstRecoverable?: boolean; charges?: Charge[] }
export interface EntryBody { storeId?: string; allocationMethod: 'quantity' | 'value'; charges: Charge[]; purchaseDiscountPercent?: number; purchaseDiscountAmount?: number; notes?: string; lines: EntryLine[] }
export interface CostEntry { id: string; entryNumber: string; source: 'MANUAL' | 'IMPORT'; date: string; variantId: string; itemCode: string; name: string; qty: number; unitPrice: number; discountPercent: number; discountAmount: number; gstRate: number; gstRecoverable: boolean; charges: Charge[]; cost: CostLine; version: number; edited: boolean; history?: { at: string; reason: string; before: { cost?: CostLine } | null; after: { cost?: CostLine } | null }[] }
export interface GstRow extends Totals { key: string; qty: number; taxable: number }

const K = 'costing';
export const usePreview = (b: Omit<EntryBody, 'storeId'>, enabled: boolean) => useQuery({ queryKey: [K, 'preview', b], enabled, placeholderData: keepPreviousData, queryFn: () => api.post<{ lines: CostLine[]; totals: Totals }>('/stock/cost-preview', b) });
export const useEntries = (f: { from: string; to: string; source: string }, page: number) => useQuery({ queryKey: [K, 'list', f, page], placeholderData: keepPreviousData, queryFn: () => api.get<{ items: CostEntry[]; total: number; page: number; pageSize: number }>('/stock/entries', { ...f, page }) });
export const useEntry = (id: string | null) => useQuery({ queryKey: [K, 'one', id], enabled: !!id, queryFn: () => api.get<CostEntry>(`/stock/entries/${id}`) });
export const useGstReport = (f: { from: string; to: string; groupBy: 'gst' | 'item' }) => useQuery({ queryKey: [K, 'gst', f], queryFn: () => api.get<{ items: GstRow[]; totals: Totals & { qty: number; taxable: number } }>('/stock/gst-cost-report', f) });
export function useCostActions() {
  const qc = useQueryClient(); const done = () => qc.invalidateQueries({ queryKey: [K] });
  return {
    create: useMutation({ mutationFn: (b: EntryBody) => api.post('/stock/entries', b), onSuccess: done }),
    edit: useMutation({ mutationFn: ({ id, ...b }: { id: string; reason: string; version?: number } & Partial<Pick<CostEntry, 'unitPrice' | 'discountPercent' | 'discountAmount' | 'gstRate' | 'gstRecoverable' | 'charges'>>) => api.put(`/stock/entries/${id}`, b), onSuccess: done }),
  };
}
export const useStoreList = () => useQuery({ queryKey: [K, 'stores'], staleTime: 300000, queryFn: async () => (await api.get<{ items: { id: string; name: string; type: string; active: boolean }[] }>('/stores', { pageSize: 100 })).items.filter((s) => s.active) });
export const toPaise = (v: string) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0; };
