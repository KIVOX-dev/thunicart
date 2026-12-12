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

/**
 * Fills anything the API left out with a safe default. An older backend (before the coupon engine) sends the raw record without
 * channels, state or counts, and one missing array used to crash the whole Coupons page ("reading 'length'").
 */
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
export function normalizeCoupon(raw: Partial<Coupon> & Record<string, unknown>): Coupon {
  const c = raw ?? {};
  const channels = arr<Channel>(c.channels).filter((x) => x === 'POS' || x === 'ONLINE');
  const startsAt = (c.startsAt as string | null) ?? null; const endsAt = (c.endsAt as string | null) ?? null;
  const active = c.active !== false; const usedCount = num(c.usedCount); const limit = num(c.usageLimitTotal);
  const now = Date.now();
  const state: CouponState = c.state ?? (!active ? 'inactive' : endsAt && Date.parse(endsAt) < now ? 'expired' : startsAt && Date.parse(startsAt) > now ? 'scheduled' : limit > 0 && usedCount >= limit ? 'used_up' : 'active');
  return {
    ...(c as Coupon),
    id: String(c.id ?? ''), code: String(c.code ?? ''), name: String(c.name ?? c.code ?? ''), description: String(c.description ?? ''),
    kind: c.kind === 'individual' ? 'individual' : 'general', type: (c.type as DiscountType) ?? 'flat', value: num(c.value), maxDiscount: c.maxDiscount ?? null,
    buyQty: num(c.buyQty), getQty: num(c.getQty), firstOrderKind: c.firstOrderKind === 'percent' ? 'percent' : 'flat', minCartValue: num(c.minCartValue ?? (c as Record<string, unknown>).minCart),
    usageLimitTotal: limit, usageLimitPerCustomer: num(c.usageLimitPerCustomer), usedCount, remaining: c.remaining ?? (limit > 0 ? Math.max(0, limit - usedCount) : null),
    redemptions: num(c.redemptions, usedCount), discountGiven: num(c.discountGiven), startsAt, endsAt, channels: channels.length ? channels : ['POS', 'ONLINE'], active, state,
    allowCombination: !!c.allowCombination, restoreOnCancel: c.restoreOnCancel !== false, restoreOnRefund: c.restoreOnRefund !== false,
    includeCategoryIds: arr(c.includeCategoryIds), excludeCategoryIds: arr(c.excludeCategoryIds), includeBrandIds: arr(c.includeBrandIds), excludeBrandIds: arr(c.excludeBrandIds),
    includeVariantIds: arr(c.includeVariantIds), excludeVariantIds: arr(c.excludeVariantIds), assignedCount: num(c.assignedCount),
    version: num(c.version), createdAt: String(c.createdAt ?? ''),
  };
}

export interface ListFilter { q: string; kind: string; state: string; channel: string; page: number }
export const useCoupons = (f: ListFilter) => useQuery({ queryKey: [K, 'list', f], placeholderData: keepPreviousData, queryFn: async () => {
  const r = await api.get<Page<Coupon>>('/coupons', { q: f.q, kind: f.kind, state: f.state, channel: f.channel, page: f.page, pageSize: 15 });
  return { ...r, items: arr<Coupon>(r?.items).map((c) => normalizeCoupon(c as Coupon & Record<string, unknown>)), total: num(r?.total), nextPage: r?.nextPage ?? null };
} });
export const useCoupon = (id: string | null) => useQuery({ queryKey: [K, 'one', id], enabled: !!id, queryFn: async () => normalizeCoupon(await api.get<Coupon & Record<string, unknown>>(`/coupons/${id}`)) });
export const useCouponHistory = (id: string | null) => useQuery({ queryKey: [K, 'history', id], enabled: !!id, queryFn: async () => { const h = await api.get<Partial<History>>(`/coupons/${id}/history`); return { audit: arr<History['audit'][number]>(h?.audit), usage: arr<UsageRow>(h?.usage) }; } });
export const useCouponDashboard = (from: string, to: string) => useQuery({ queryKey: [K, 'dash', from, to], queryFn: async () => {
  const d = await api.get<Partial<Dashboard>>('/coupons/dashboard', { from, to });
  const z = { redemptions: 0, discount: 0 };
  return { counts: { total: 0, active: 0, expired: 0, inactive: 0, scheduled: 0, usedUp: 0, individual: 0, general: 0, ...(d?.counts ?? {}) }, totals: { redemptions: 0, discount: 0, sales: 0, awaitingPayment: 0, ...(d?.totals ?? {}), online: { ...z, ...(d?.totals?.online ?? {}) }, offline: { ...z, ...(d?.totals?.offline ?? {}) } }, top: arr<Dashboard['top'][number]>(d?.top), daily: arr<Dashboard['daily'][number]>(d?.daily) } as Dashboard;
} });

export interface UsageFilter { couponId: string; customerId: string; q: string; from: string; to: string; channel: string; status: string; page: number }
const usageQuery = (f: UsageFilter) => ({ couponId: f.couponId, customerId: f.customerId, q: f.q, from: f.from, to: f.to, channel: f.channel, status: f.status });
export const useCouponUsage = (f: UsageFilter) => useQuery({ queryKey: [K, 'usage', f], placeholderData: keepPreviousData, queryFn: async () => {
  const r = await api.get<Page<UsageRow> & { totals: { redemptions: number; discount: number; orderAmount: number } }>('/coupons/usage', { ...usageQuery(f), page: f.page, pageSize: 25 });
  return { ...r, items: arr<UsageRow>(r?.items), total: num(r?.total), nextPage: r?.nextPage ?? null, totals: { ...{ redemptions: 0, discount: 0, orderAmount: 0 }, ...(r?.totals ?? {}) } };
} });
export function downloadUsage(f: UsageFilter, fmt: 'xlsx' | 'pdf') {
  const qs = Object.entries({ ...usageQuery(f), format: fmt }).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  return downloadFile(`/coupons/usage?${qs}`, `coupon-usage.${fmt}`);
}

export interface CustomerHit { id: string; name: string; mobile: string; code: string }
export const useCustomerSearch = (q: string) => useQuery({ queryKey: [K, 'customers', q], placeholderData: keepPreviousData, enabled: q.trim().length >= 2, queryFn: async () => ({ items: arr<CustomerHit>((await api.get<{ items: CustomerHit[] }>('/coupons/customer-search', { q, limit: 15 }))?.items) }) });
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
