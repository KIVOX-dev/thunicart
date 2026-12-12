import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api, downloadFile } from '../api/http';

export type Panel = 'main' | 'online';
export type OfferState = 'draft' | 'active' | 'scheduled' | 'expired' | 'paused' | 'inactive';
export const OFFER_TYPES = [
  { key: 'bogo_1_1', label: 'Buy 1 Get 1 Free', buy: 1, free: 1, same: true },
  { key: 'buy_2_get_1', label: 'Buy 2 Get 1 Free', buy: 2, free: 1, same: true },
  { key: 'buy_3_get_1', label: 'Buy 3 Get 1 Free', buy: 3, free: 1, same: true },
  { key: 'buy_2_get_2', label: 'Buy 2 Get 2 Free', buy: 2, free: 2, same: true },
  { key: 'buy_x_get_y', label: 'Buy X Get Y Free', buy: 1, free: 1, same: true },
  { key: 'another_product', label: 'Buy One Get Another Product Free', buy: 1, free: 1, same: false },
  { key: 'multi_buy_get_one', label: 'Buy Multiple Products Get One Free', buy: 1, free: 1, same: false },
  { key: 'combination', label: 'Product Combination Offer', buy: 1, free: 1, same: false },
] as const;
export type OfferTypeKey = (typeof OFFER_TYPES)[number]['key'];

export interface PickedProduct { id: string; itemCode: string; sku: string; barcode: string; name: string; size: string | null; color: string | null; image: string | null; price: number; mrp: number; available: number; categoryId: string | null; brandId: string | null }
export interface Offer {
  id: string; offerId: string; name: string; title: string; description: string; bannerKey: string; thumbKey: string; offerType: OfferTypeKey; badge: string;
  categoryId: string | null; categoryName: string | null;
  buy: { scope: 'variants' | 'category' | 'brand'; qty: number; variantIds: string[]; categoryIds: string[]; brandIds: string[]; categoryNames: string[]; brandNames: string[]; combo: { variantId: string; qty: number }[] };
  free: { mode: 'same' | 'specific'; qty: number; grant: 'all' | 'one_of'; selection: 'auto' | 'customer'; items: { variantId: string; qty: number }[] };
  buyProducts?: PickedProduct[]; freeProducts?: PickedProduct[];
  minPurchaseAmount: number; maxSetsPerOrder: number; maxUsage: number; maxUsagePerCustomer: number; totalOfferStock: number; usedCount: number; freeIssued: number;
  allowCoupon: boolean; allowLoyalty: boolean; stackWithDiscounts: boolean; priority: number;
  channels: ('POS' | 'ONLINE')[]; panel: Panel; customerTarget: string; customerIds: string[]; customerGroups: string[];
  status: string; state: OfferState; startDate: string; startTime: string; endDate: string; endTime: string; version: number;
}
type Page<T> = { items: T[]; total: number; nextPage: number | null };
export interface Dashboard {
  counts: Record<'total' | 'active' | 'scheduled' | 'expired' | 'paused' | 'draft' | 'inactive', number>;
  totals: { applications: number; freeProducts: number; savings: number; sales: number; promoCost: number };
  offerWise: { offerId: string; code: string; name: string; applications: number; freeQty: number; sales: number; savings: number }[];
  monthly: { month: string; applications: number; freeQty: number; sales: number; savings: number }[];
  daily: { date: string; applications: number; savings: number }[];
}
export interface ReportData { name: string; title: string; columns: { key: string; label: string; type?: string }[]; rows: Record<string, unknown>[]; totals: Record<string, unknown> | null }
export const REPORT_LIST = [
  ['offer-wise', 'Offer-wise'], ['product-wise', 'Product-wise'], ['free-distribution', 'Free product distribution'], ['customer-wise', 'Customer-wise'], ['daily', 'Daily'],
  ['monthly', 'Monthly'], ['online', 'Online BOGO'], ['pos', 'POS BOGO'], ['stock-consumption', 'Offer stock consumption'], ['profitability', 'Promotional profitability'],
] as const;

export const msgOf = (e: unknown) => (e instanceof ApiError ? e.friendly : (e as Error)?.message ?? 'Something went wrong.');
const K = 'bogo';

export function useOffers(panel: Panel, f: { q: string; state: string; page: number }) {
  return useQuery({ queryKey: [K, 'offers', panel, f], placeholderData: keepPreviousData, queryFn: () => api.get<Page<Offer>>('/bogo/offers', { panel, q: f.q, state: f.state, page: f.page, pageSize: 15 }) });
}
export const useOffer = (panel: Panel, id: string | null) => useQuery({ queryKey: [K, 'offer', panel, id], enabled: !!id, queryFn: () => api.get<Offer>(`/bogo/offers/${id}`, { panel }) });
export const useDashboard = (panel: Panel, from: string, to: string) => useQuery({ queryKey: [K, 'dash', panel, from, to], queryFn: () => api.get<Dashboard>('/bogo/dashboard', { panel, from, to }) });
export const useReport = (panel: Panel, kind: string, from: string, to: string) => useQuery({ queryKey: [K, 'report', panel, kind, from, to], queryFn: () => api.get<ReportData>(`/bogo/reports/${kind}`, { panel, from, to }) });
export interface OfferHistory {
  audit: { id: string; action: string; by: string | null; panel: string; at: string }[];
  usage: { id: string; at: string; channel: string; invoiceNumber: string | null; orderNumber: string | null; freeQty: number; freeValue: number; status: string }[];
}
export interface OfferAnalytics {
  totals: { applications: number; freeQty: number; sales: number; savings: number; promoCost: number; customers: number; remainingUsage: number | null; remainingStock: number | null };
}
export const useHistory = (panel: Panel, id: string | null) => useQuery({ queryKey: [K, 'history', panel, id], enabled: !!id, queryFn: () => api.get<OfferHistory>(`/bogo/offers/${id}/history`, { panel }) });
export const useAnalytics = (panel: Panel, id: string | null) => useQuery({ queryKey: [K, 'analytics', panel, id], enabled: !!id, queryFn: () => api.get<OfferAnalytics>(`/bogo/offers/${id}/analytics`, { panel }) });
export type PickSource = 'bogo' | 'stock' | 'coupons' | 'pricing';
export const useLookups = (src: PickSource = 'bogo') => useQuery({ queryKey: [K, 'lookups', src], staleTime: 300000, queryFn: () => api.get<{ categories: { id: string; name: string }[]; brands: { id: string; name: string }[] }>(`/${src}/lookups`) });
export const useProductSearch = (f: { q: string; categoryId: string; brandId: string }, src: PickSource = 'bogo') =>
  useQuery({ queryKey: [K, 'products', src, f], placeholderData: keepPreviousData, queryFn: () => api.get<{ items: PickedProduct[] }>(src === 'stock' ? '/stock/product-search' : `/${src}/products`, { q: f.q, categoryId: f.categoryId, brandId: f.brandId, limit: 30 }) });

export function useOfferActions(panel: Panel) {
  const qc = useQueryClient(); const done = () => qc.invalidateQueries({ queryKey: [K] });
  const q = { panel };
  const m = useMutation({
    mutationFn: async (v: { kind: 'create' | 'update' | 'activate' | 'deactivate' | 'pause' | 'resume' | 'duplicate' | 'delete'; id?: string; body?: unknown }) => {
      const base = `/bogo/offers${v.id ? `/${v.id}` : ''}`;
      const url = (s = '') => `${base}${s}?panel=${panel}`;
      switch (v.kind) {
        case 'create': return api.post<Offer>(url(), v.body);
        case 'update': return api.put<Offer>(url(), v.body);
        case 'delete': return api.delete(url());
        default: return api.post<Offer>(url(`/${v.kind}`), {});
      }
    },
    onSuccess: done,
  });
  void q;
  return { run: m.mutateAsync, busy: m.isPending, error: m.error ? msgOf(m.error) : null, reset: m.reset };
}
export const downloadReport = (panel: Panel, kind: string, fmt: 'xlsx' | 'pdf', from: string, to: string) =>
  downloadFile(`/bogo/reports/${kind}?format=${fmt}&panel=${panel}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`, `bogo-${kind}.${fmt}`);
