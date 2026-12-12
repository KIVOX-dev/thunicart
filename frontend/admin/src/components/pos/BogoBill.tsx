import { Gift } from 'lucide-react';
import { formatPaise } from '@thunikart/shared';
import { Badge, Button, Td, Tr } from '@thunikart/ui';
import { useCan } from '../../features/auth/permissions';
import type { Cart } from '../../features/pos/use-cart';
import type { PreviewLine } from '../../features/pos/types';

const freeOf = (cart: Cart): PreviewLine[] => cart.preview?.lines.filter((l) => l.isFree) ?? [];

/** Table rows for the free goods the server added. They carry no controls: the engine adds and removes them as the bill changes. */
export function FreeLineRows({ cart }: { cart: Cart }) {
  return (
    <>
      {freeOf(cart).map((l, i) => (
        <Tr key={`free-${l.variantId}-${i}`} className="!bg-teal-50" data-testid="free-line">
          <Td><strong>{l.name}</strong> <Badge tone="success">FREE</Badge><span className="block text-xs text-muted">{l.code} · {l.offer}</span></Td>
          <Td>{l.size}</Td><Td />
          <Td className="text-center">{l.qty}</Td>
          <Td className="text-right"><s className="text-muted">{formatPaise(l.freeValue && l.qty ? Math.round(l.freeValue / l.qty) : 0)}</s> ₹0</Td>
          <Td className="text-xs text-muted">Offer applied</Td>
          <Td className="text-right font-semibold">{formatPaise(0)}</Td><Td />
        </Tr>
      ))}
    </>
  );
}
export function FreeLineCards({ cart }: { cart: Cart }) {
  return (
    <>
      {freeOf(cart).map((l, i) => (
        <li key={`free-${l.variantId}-${i}`} className="rounded border border-teal bg-teal-50 p-3" data-testid="free-line">
          <div className="flex items-start justify-between gap-2"><span><strong className="text-sm">{l.name}</strong> <Badge tone="success">FREE</Badge><span className="block text-xs text-muted">{l.code} · {l.offer}</span></span><span className="text-right text-sm"><s className="text-muted">{formatPaise(l.freeValue ?? 0)}</s> <b>₹0</b></span></div>
          <p className="mt-1 text-xs">Qty {l.qty}</p>
        </li>
      ))}
    </>
  );
}

/** What was applied, the saving, a way for an approver to take an offer off, and the picker where an offer lets the buyer choose. */
export function BogoNotice({ cart }: { cart: Cart }) {
  const can = useCan(); const b = cart.preview?.bogo; const excluded = cart.cart.bogoExcluded ?? [];
  if (!b?.applied.length && !b?.pending?.length && !excluded.length) return null;
  return (
    <section aria-label="BOGO offers on this bill" className="rounded-xl border-2 border-teal bg-teal-50 p-3 text-sm" aria-live="polite">
      {b?.applied.map((a) => (
        <div key={a.offerId ?? a.name} className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2"><Gift aria-hidden size={16} /><b>BOGO OFFER APPLIED</b> {a.name} · {a.freeQty} free · you save {formatPaise(a.freeValue)}</span>
          {a.offerId && can('pos.approve') && <Button size="sm" onClick={() => cart.excludeOffer(a.offerId!)}>Remove offer</Button>}
        </div>
      ))}
      {b && b.applied.length > 0 && <p className="mt-1 font-semibold">Total saved on this bill: {formatPaise(b.savings)}</p>}
      {b?.pending?.map((p) => (
        <div key={p.offerId} className="mt-2 rounded bg-white p-2"><b>{p.name}</b>: choose the free product
          <div className="mt-1 flex flex-wrap gap-2">{p.options.map((o) => <Button key={o.variantId} size="sm" onClick={() => cart.chooseFree(p.offerId, o.variantId)}>{cart.preview?.lines.find((l) => l.variantId === o.variantId)?.name ?? `Option ${o.variantId.slice(-4)}`} ×{o.qty}</Button>)}</div></div>
      ))}
      {excluded.length > 0 && <p className="mt-1 text-xs">{excluded.length} offer(s) removed by approval. <button type="button" className="underline" onClick={() => cart.restoreOffers()}>Apply again</button></p>}
    </section>
  );
}
