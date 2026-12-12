import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, downloadFile } from '../api/http';
import type { PickedProduct } from '../bogo/use-bogo';

export type CouponState = 'active' | 'inactive' | 'scheduled' | 'expired' | 'used_up';
export type CouponKind = 'general' | 'individual';
export type DiscountType = 'flat' | 'percent' | 'buy_x_get_y' | 'first_order';
export type Channel = 'POS' | 'ONLINE';
export interface Named { id: string; name: string }
export interface AssignedCustomer { customerId: string; name: string; mobile: string; code: string; usageLimit: number; usedCount: number }
export interface Coupon {
  id: string; code: string; name: string; description: string; kind: CouponKind; type: DiscountType; value: number; maxDiscount: number | null;
  buyQty: number; getQty: number; firstOrderKind: 'flat' | 'percent'; minCartValue: number;
  usageLimitTotal: number; usageLimitPerCustomer: number; usedCount: number; remaining: number | null; redemptions: number; discountGiven: number;
  startsAt: string | null; endsAt: string | null; channels: Channel[]; active: boolean; state: CouponState;
  allowCombination: boolean; restoreOnCancel: boolean; restoreOnRefund: boolean;
  includeCategoryIds: string[]; excludeCategoryIds: string[]; includeBrandIds: string[]; excludeBrandIds: string[]; includeVariantIds: string[]; excludeVariantIds: string[];
  assignedCount: number; customers?: AssignedCustomer[]; includeProducts?: PickedProduct[]; excludeProducts?: PickedProduct[];
  includeCategories?: Named[]; excludeCategories?: Named[]; version: number; createdAt: string;
}
export interface UsageRow {
  id: string; couponId: string; code: string; couponName: string; kind: CouponKind; customerId: string | null; customerName: string; customerMobile: string;
  document: string; discount: number; grossAmount: number; orderAmount: number; channel: Channel; status: 'reserved' | 'redeemed' | 'released' | 'restored'; redeemedAt: string; closeReason: string;
}
export interface Dashboard {
  counts: { total: number; active: number; expired: number; inactive: number; scheduled: number; usedUp: number; individual: number; general: number };
  totals: { redemptions: number; discount: number; sales: number; online: { redemptions: number; discount: number }; offline: { redemptions: number; discount: number }; awaitingPayment: number };
  top: { couponId: string; code: string; name: string; redemptions: number; discount: number }[];
  daily: { date: string; redemptions: number; discount: number }[];
}
export interface History {
  audit: { id: string; action: string; by: string | null; channel: string | null; docNumber: string | null; at: string; note: string }[];
  usage: UsageRow[];
}
type Page<T> = { items: T[]; total: number; nextPage: number | null };

export const msgOf = (e: unknown) => (e instanceof ApiError ? e.friendly : (e as Error)?.message ?? 'Something went wrong.');
const K = 'coupons';

export interface ListFilter { q: string; kind: string; state: string; channel: string; page: number }
export const useCoupons = (f: ListFilter) => useQuery({ queryKey: [K, 'list', f], placeholderData: keepPreviousData, queryFn: () => api.get<Page<Coupon>>('/coupons', { q: f.q, kind: f.kind, state: f.state, channel: f.channel, page: f.page, pageSize: 15 }) });
export const useCoupon = (id: string | null) => useQuery({ queryKey: [K, 'one', id], enabled: !!id, queryFn: () => api.get<Coupon>(`/coupons/${id}`) });
export const useCouponHistory = (id: string | null) => useQuery({ queryKey: [K, 'history', id], enabled: !!id, queryFn: () => api.get<History>(`/coupons/${id}/history`) });
export const useCouponDashboard = (from: string, to: string) => useQuery({ queryKey: [K, 'dash', from, to], queryFn: () => api.get<Dashboard>('/coupons/dashboard', { from, to }) });

export interface UsageFilter { couponId: string; customerId: string; q: string; from: string; to: string; channel: string; status: string; page: number }
const usageQuery = (f: UsageFilter) => ({ couponId: f.couponId, customerId: f.customerId, q: f.q, from: f.from, to: f.to, channel: f.channel, status: f.status });
export const useCouponUsage = (f: UsageFilter) => useQuery({ queryKey: [K, 'usage', f], placeholderData: keepPreviousData, queryFn: () => api.get<Page<UsageRow> & { totals: { redemptions: number; discount: number; orderAmount: number } }>('/coupons/usage', { ...usageQuery(f), page: f.page, pageSize: 25 }) });
export function downloadUsage(f: UsageFilter, fmt: 'xlsx' | 'pdf') {
  const qs = Object.entries({ ...usageQuery(f), format: fmt }).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  return downloadFile(`/coupons/usage?${qs}`, `coupon-usage.${fmt}`);
}

export interface CustomerHit { id: string; name: string; mobile: string; code: string }
export const useCustomerSearch = (q: string) => useQuery({ queryKey: [K, 'customers', q], placeholderData: keepPreviousData, enabled: q.trim().length >= 2, queryFn: () => api.get<{ items: CustomerHit[] }>('/coupons/customer-search', { q, limit: 15 }) });
export const generateCode = (prefix: string) => api.post<{ code: string }>('/coupons/generate-code', { prefix });

export function useCouponActions() {
  const qc = useQueryClient(); const done = () => qc.invalidateQueries({ queryKey: [K] });
  const m = useMutation({
    mutationFn: async (v: { kind: 'create' | 'update' | 'activate' | 'deactivate' | 'delete'; id?: string; body?: unknown }) => {
      switch (v.kind) {
        case 'create': return api.post<Coupon>('/coupons', v.body);
        case 'update': return api.put<Coupon>(`/coupons/${v.id}`, v.body);
        case 'delete': return api.delete(`/coupons/${v.id}`);
        default: return api.post<Coupon>(`/coupons/${v.id}/${v.kind}`, {});
      }
    },
    onSuccess: done,
  });
  return { run: m.mutateAsync, busy: m.isPending, error: m.error ? msgOf(m.error) : null, fieldErrors: m.error instanceof ApiError ? m.error.fields : [], reset: m.reset };
}

export const STATE_LABEL: Record<CouponState, string> = { active: 'Active', inactive: 'Inactive', scheduled: 'Scheduled', expired: 'Expired', used_up: 'Used up' };
export const USAGE_STATUS_LABEL: Record<UsageRow['status'], string> = { reserved: 'Awaiting payment', redeemed: 'Redeemed', released: 'Released (unpaid)', restored: 'Restored' };
