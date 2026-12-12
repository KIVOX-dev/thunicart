import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../api/http';

/** Selling price schedules: temporary, daily reset and scheduled prices, permanent price changes, settings and history. */
export type PriceMode = 'temporary' | 'daily_reset';
export type ScheduleStatus = 'scheduled' | 'active' | 'expired' | 'reset' | 'cancelled';
export type PriceSource = 'temporary' | 'sale_today' | 'offer' | 'permanent' | 'mrp';
export const DURATIONS = [
  { key: '30m', label: '30 minutes' }, { key: '1h', label: '1 hour' }, { key: '2h', label: '2 hours' }, { key: '6h', label: '6 hours' },
  { key: '12h', label: '12 hours' }, { key: '24h', label: '24 hours' }, { key: 'custom', label: 'Custom start and end' },
] as const;
export const SOURCE_LABEL: Record<PriceSource, string> = { temporary: 'Temporary price', sale_today: 'Sale today', offer: 'Offer price', permanent: 'Permanent price', mrp: 'MRP (no selling price set)' };
export const MODE_LABEL: Record<PriceMode, string> = { temporary: 'Temporary', daily_reset: 'Daily reset' };

export interface Schedule {
  id: string; scheduleNo: string; variantId: string; itemId: string | null; productName: string; image: string | null; itemCode: string; sku: string; barcode: string; size: string | null; color: string | null;
  mrp: number; permanentPrice: number | null; defaultPrice: number; currentPrice: number; currentSource: PriceSource; tempPrice: number;
  mode: PriceMode; duration: string; priority: number; status: ScheduleStatus; storedStatus: string; overdue: boolean;
  startAt: string; endAt: string; start: { date: string; time: string }; end: { date: string; time: string }; timezone: string;
  remainingMs: number; startsInMs: number; activatedAt: string | null; endedAt: string | null; endReason: string | null;
  note: string; createdByName: string; updatedByName: string; createdAt: string | null; version: number;
}
export interface Counts { active: number; scheduled: number; expiringSoon: number; pendingReset: number; endedToday: number; dailyReset: number; now: string; timezone: string; localNow: { date: string; time: string } }
export interface Settings { dailyResetTime: string; timezone: string; allowOverlapByPriority: boolean }
export interface VariantPricing { variantId: string; itemId: string; productName: string; itemCode: string; sku: string; size: string | null; color: string | null; mrp: number; sellingPrice: number | null; offerPrice: number | null; defaultPrice: number; currentPrice: number; currentSource: PriceSource; schedules: Schedule[] }
export interface HistoryRow {
  id: string; at: string; action: string; source: 'user' | 'scheduler' | 'catchup' | 'item_form'; scheduleId: string | null; scheduleNo: string | null; variantId: string; itemCode: string; productName: string;
  mrp: number | null; permanentBefore: number | null; permanentAfter: number | null; tempPrice: number | null; effectiveBefore: number | null; effectiveAfter: number | null; startAt: string | null; endAt: string | null; detail: Record<string, unknown> | null; userName: string | null;
}
type Page<T> = { items: T[]; total: number; nextPage: number | null };

export const msgOf = (e: unknown) => (e instanceof ApiError ? e.friendly : (e as Error)?.message ?? 'Something went wrong.');
const K = 'pricing';
/** Remaining time counts down on screen; lists refresh every 30 seconds so starts and resets show without a reload. */
const LIVE = 30_000;

export const useCounts = () => useQuery({ queryKey: [K, 'counts'], refetchInterval: LIVE, queryFn: () => api.get<Counts>('/pricing/dashboard') });
export const useSchedules = (f: { status: string; mode: string; q: string; page: number }) =>
  useQuery({ queryKey: [K, 'list', f], placeholderData: keepPreviousData, refetchInterval: LIVE, queryFn: () => api.get<Page<Schedule>>('/pricing/schedules', { status: f.status, mode: f.mode || undefined, q: f.q || undefined, page: f.page, pageSize: 20 }) });
export const useSettings = () => useQuery({ queryKey: [K, 'settings'], queryFn: () => api.get<Settings>('/pricing/settings') });
export const useVariantPricing = (id: string | null) => useQuery({ queryKey: [K, 'variant', id], enabled: !!id, queryFn: () => api.get<VariantPricing>(`/pricing/variants/${id}`) });
export const useHistory = (f: { variantId?: string | null; scheduleId?: string | null; page: number }, enabled = true) =>
  useQuery({ queryKey: [K, 'history', f], enabled, placeholderData: keepPreviousData, queryFn: () => api.get<Page<HistoryRow>>('/pricing/history', { variantId: f.variantId ?? undefined, scheduleId: f.scheduleId ?? undefined, page: f.page, pageSize: 25 }) });

export interface CreateBody { variantIds: string[]; mode: PriceMode; price: number; duration: string; startDate?: string | null; startTime?: string | null; endDate?: string | null; endTime?: string | null; priority?: number; note?: string }
type Action =
  | { kind: 'create'; body: CreateBody }
  | { kind: 'permanent'; variantId: string; price: number | null }
  | { kind: 'extend'; id: string; duration: string; endDate?: string; endTime?: string }
  | { kind: 'price'; id: string; price: number }
  | { kind: 'reset' | 'cancel'; id: string }
  | { kind: 'settings'; body: Settings }
  | { kind: 'run' };

export function usePricingActions() {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: async (a: Action): Promise<unknown> => {
      switch (a.kind) {
        case 'create': return api.post('/pricing/schedules', a.body);
        case 'permanent': return api.put(`/pricing/variants/${a.variantId}/permanent`, { price: a.price });
        case 'extend': return api.post(`/pricing/schedules/${a.id}/extend`, { duration: a.duration, endDate: a.endDate ?? null, endTime: a.endTime ?? null });
        case 'price': return api.post(`/pricing/schedules/${a.id}/price`, { price: a.price });
        case 'reset': return api.post(`/pricing/schedules/${a.id}/reset`, {});
        case 'cancel': return api.post(`/pricing/schedules/${a.id}/cancel`, {});
        case 'settings': return api.put('/pricing/settings', a.body);
        case 'run': return api.post('/pricing/run-now', {});
      }
    },
    // Prices show in the catalogue, the store and the billing screens too: refresh them all.
    onSuccess: () => { void qc.invalidateQueries({ queryKey: [K] }); void qc.invalidateQueries({ queryKey: ['items'] }); void qc.invalidateQueries({ queryKey: ['bogo', 'products'] }); },
  });
  return { run: m.mutateAsync, busy: m.isPending };
}

/** "2 h 05 m", "45 m", "under a minute". */
export function formatDuration(ms: number): string {
  if (ms <= 0) return '—';
  const mins = Math.floor(ms / 60000); if (mins < 1) return 'under a minute';
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  return [d ? `${d} d` : '', h ? `${h} h` : '', !d && m ? `${String(m).padStart(h ? 2 : 1, '0')} m` : ''].filter(Boolean).join(' ');
}
