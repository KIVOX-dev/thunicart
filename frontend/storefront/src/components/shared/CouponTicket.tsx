'use client';
import { useState } from 'react';
import type { HomeCoupon } from '@/lib/types';

/**
 * The offer as a ticket: the saving in big orange letters on the left and the code in a dashed box on the right (tap to copy).
 * Without a coupon it shows the store's offer line (free shipping, easy returns) in the same shape.
 */
export function CouponTicket({ coupon, fallback }: { coupon?: HomeCoupon | null; fallback: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { if (!coupon) return; try { await navigator.clipboard.writeText(coupon.code); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* not allowed */ } };
  const notch = 'absolute top-1/2 h-5 w-5 -translate-y-1/2 rounded-full bg-white';
  return (
    <div className="mx-auto max-w-7xl px-3 pt-3 md:px-6" data-testid="coupon-ticket">
      <div className="relative flex items-center gap-3 overflow-hidden rounded-2xl bg-gradient-to-r from-orange-50 via-white to-teal-50 px-6 py-3 ring-2 ring-orange-100">
        <span aria-hidden className={`${notch} -left-2.5`} /><span aria-hidden className={`${notch} -right-2.5`} />
        {coupon ? (
          <>
            <p className="min-w-0 flex-1 bg-gradient-to-r from-orange-600 to-orange bg-clip-text text-xl font-extrabold leading-tight text-transparent md:text-2xl">{coupon.label}</p>
            <button type="button" onClick={copy} aria-label={`Copy coupon code ${coupon.code}`} className="tk-press flex shrink-0 flex-col items-center rounded-xl border-2 border-dashed border-navy-200 bg-white px-3 py-1.5">
              <span className="text-[9px] font-semibold uppercase leading-none tracking-wider text-muted">{copied ? 'Copied' : 'Coupon code'}</span>
              <span className="text-base font-extrabold tracking-wide text-navy">{coupon.code}</span>
            </button>
          </>
        ) : <p className="min-w-0 flex-1 text-center text-sm font-bold text-navy md:text-base">{fallback}</p>}
      </div>
      {coupon && <p className="mt-1 text-right text-[10px] text-muted">{coupon.note}</p>}
    </div>
  );
}
