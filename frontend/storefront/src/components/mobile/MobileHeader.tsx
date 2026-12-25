'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { Category } from '@/lib/types';
import { Icon } from '../shared/Icon';
import { DeliverTo } from '../shared/DeliverTo';
import { SearchTrigger, SEARCH_HINTS } from '../shared/SearchTrigger';
import { useCart } from '../shared/cart-context';
import { useUi } from '../shared/ui-context';
import { useWish } from '../shared/wish-context';

const TINT = { orange: 'from-orange-100 via-orange-50', teal: 'from-teal-100 via-teal-50', navy: 'from-navy-100 via-navy-50' } as const;

/**
 * Phone header.
 * Home: a soft tinted header (the home tabs change the tint) with the menu, the logo and the delivery pincode, then a search field with
 * rotating hints, the wishlist and the account.
 * Every other page: Back, the same search field, the wishlist and the bag, so search is always one tap away.
 */
export function MobileHeader({ categories }: { categories: Category[] }) {
  const ui = useUi();
  const cart = useCart();
  const wish = useWish();
  const path = usePathname();
  const router = useRouter();
  const home = path === '/';
  const hints = [...categories.flatMap((c) => c.children.map((k) => k.name)), ...SEARCH_HINTS].filter((x, i, a) => a.indexOf(x) === i).slice(0, 8);
  const round = 'tk-press relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-navy';
  const badge = (n: number) => n > 0 && <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-orange px-1 text-center text-[10px] font-bold leading-4 text-navy ring-2 ring-white">{n}</span>;
  const back = () => { if (window.history.length > 1) router.back(); else router.push('/'); };

  if (home) return (
    <header className={`sticky top-0 z-30 bg-gradient-to-b ${TINT[ui.tint]} to-white md:hidden`} data-testid="mobile-header">
      <div className="flex items-center gap-1 px-2 pt-1">
        <button type="button" onClick={() => ui.setMenuOpen(true)} aria-label="Open menu" className={round}><Icon name="menu" /></button>
        <Link href="/" aria-label="Thunikart home" className="shrink-0"><img src="/logo-sidebar.png" alt="Thunikart by Krishnas Orchids" width={120} height={40} className="h-8 w-auto" /></Link>
        <DeliverTo className="ml-auto max-w-[55%]" />
      </div>
      <div className="flex items-center gap-1 px-3 pb-2 pt-1">
        <SearchTrigger hints={hints} className="flex-1" />
        <Link href="/account/wishlist" aria-label={`Wishlist, ${wish.ids.length} items`} className={round}><Icon name="heart" size={22} />{badge(wish.ids.length)}</Link>
        <Link href="/account" aria-label="Account" className={round}><Icon name="user" size={22} /></Link>
      </div>
    </header>
  );
  return (
    <header className="sticky top-0 z-30 border-b-2 border-navy-50 bg-white/95 backdrop-blur md:hidden" data-testid="mobile-header">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <button type="button" onClick={back} aria-label="Go back" className={round}><Icon name="back" size={22} /></button>
        <SearchTrigger hints={hints} className="min-h-11 flex-1 shadow-none" />
        <Link href="/account/wishlist" aria-label={`Wishlist, ${wish.ids.length} items`} className={round}><Icon name="heart" size={22} />{badge(wish.ids.length)}</Link>
        <button type="button" onClick={() => cart.setDrawerOpen(true)} aria-label={`Open bag, ${cart.count} items`} className={round}><Icon name="bag" size={22} />{badge(cart.count)}</button>
      </div>
    </header>
  );
}
