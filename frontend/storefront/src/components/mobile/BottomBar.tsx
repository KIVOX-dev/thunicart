'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Icon } from '../shared/Icon';
import { useCart } from '../shared/cart-context';
import { useUi } from '../shared/ui-context';

/** Screens with their own bar at the bottom (Sort and Filters, Add to bag, Place order) hide the main tabs so the two never stack. */
const OWN_BAR = [/^\/c\//, /^\/search/, /^\/p\//, /^\/cart/, /^\/checkout/];
export const hasOwnBottomBar = (path: string) => OWN_BAR.some((r) => r.test(path));

/** Mobile bottom bar: Home, Categories, Wishlist, Bag and Account. */
export function BottomBar() {
  const path = usePathname();
  const ui = useUi();
  const cart = useCart();
  if (hasOwnBottomBar(path)) return null;
  const item = 'tk-press relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold';
  const on = (p: string) => (path === p ? 'text-orange-600 before:absolute before:inset-x-3 before:top-0 before:h-1 before:rounded-b-full before:bg-orange' : 'text-navy');
  return (
    <nav aria-label="Main tabs" className="fixed inset-x-0 bottom-0 z-40 flex border-t-2 border-navy-50 bg-white px-1 pb-[env(safe-area-inset-bottom)] shadow-overlay md:hidden">
      <Link href="/" className={`${item} ${on('/')}`}><Icon name="home" />Home</Link>
      <button type="button" onClick={() => ui.setMenuOpen(true)} className={`${item} text-navy`}><Icon name="grid" />Categories</button>
      <Link href="/c/sale" className={`${item} ${on('/c/sale')}`}><Icon name="tag" />Sale</Link>
      <Link href="/account/wishlist" className={`${item} ${on('/account/wishlist')}`}><Icon name="heart" />Wishlist</Link>
      <Link href="/cart" className={`${item} ${on('/cart')}`}><span className="relative"><Icon name="bag" />{cart.count > 0 && <span className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-orange px-1 text-center text-[10px] font-bold leading-4 text-navy">{cart.count}</span>}</span>Bag</Link>
    </nav>
  );
}
