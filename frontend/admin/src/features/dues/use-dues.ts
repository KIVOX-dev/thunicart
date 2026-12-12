import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from '../api/http';

export type DueMode = 'cash' | 'upi' | 'card' | 'bank_transfer' | 'other';
export const DUE_MODES: [DueMode, string][] = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank_transfer', 'Bank transfer'], ['other', 'Other']];
export interface DueBill { id: string; invoiceNumber: string; date: string; dueDate: string | null; total: number; due: number; collected: number; lastPaymentAt: string | null; status: 'Unpaid' | 'Partial' | 'Paid'; overdue: boolean }
export interface CustomerDues { customerId: string; customerName: string; mobile: string; outstanding: number; overdue: number; creditLimit: number; bills: DueBill[] }
export interface DueRow { customerId: string; customer: string; mobile: string; invoiceId: string; invoiceNumber: string; billDate: string; dueDate: string; total: number; paid: number; due: number; status: string; overdue: boolean; lastPayment: string }
export interface DueList { items: DueRow[]; total: number; page: number; pageSize: number; totals: { due: number; invoices: number; overdue: number } }
export interface DueReceipt { id: string; receiptNumber: string; date: string; customer: { id: string; name: string; mobile: string; address: string; gstin: string }; payments: { mode: string; amount: number; reference: string }[]; allocations: { invoiceId: string; invoiceNumber: string; amount: number }[]; amount: number; previousOutstanding: number | null; remainingOutstanding: number | null; notes: string }
export interface DueReport { name: string; title: string; columns: { key: string; label: string; type?: string }[]; rows: Record<string, unknown>[]; totals: Record<string, unknown> | null }
export const DUE_REPORT_LIST: [string, string][] = [['daily-due', 'Daily due'], ['customer-outstanding', 'Customer outstanding'], ['collections', 'Payment collection'], ['partial-payments', 'Partial payments'], ['overdue', 'Overdue']];

const K = 'dues';
export const useCustomerDues = (customerId: string | undefined) => useQuery({ queryKey: [K, 'customer', customerId], enabled: !!customerId, staleTime: 5000, queryFn: () => api.get<CustomerDues>(`/customers/${customerId}/dues`) });
export const useDueList = (f: { customerId: string; from: string; to: string; status: string; overdue: boolean }, page: number) => useQuery({ queryKey: [K, 'list', f, page], placeholderData: keepPreviousData, queryFn: () => api.get<DueList>('/dues', { ...f, overdue: f.overdue ? 'true' : undefined, page }) });
export const useDueReceipt = (id: string | null) => useQuery({ queryKey: [K, 'receipt', id], enabled: !!id, queryFn: () => api.get<DueReceipt>(`/dues/receipts/${id}`) });
export const useDueReport = (kind: string, f: { from: string; to: string }) => useQuery({ queryKey: [K, 'report', kind, f], queryFn: () => api.get<DueReport>(`/dues/reports/${kind}`, f) });
export const downloadDueReport = (kind: string, format: 'xlsx' | 'pdf', f: { from: string; to: string }) => downloadFile(`/dues/reports/${kind}?format=${format}${f.from ? `&from=${f.from}` : ''}${f.to ? `&to=${f.to}` : ''}`, `dues-${kind}.${format}`);
export function useCollect() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...b }: { key: string; customerId: string; payments: { mode: DueMode; amount: number; reference?: string }[]; allocations?: { invoiceId: string; amount: number }[]; notes?: string }) => api.post<DueReceipt & { remainingOutstanding: number }>('/dues/collect', b, { idempotencyKey: key }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [K] }); void qc.invalidateQueries({ queryKey: ['customers'] }); },
  });
}
