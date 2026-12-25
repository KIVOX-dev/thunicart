'use client';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

/** The soft colour the home header takes; the home tabs change it (All, and one tint per department). */
export type Tint = 'orange' | 'teal' | 'navy';
interface Ctx {
  menuOpen: boolean; setMenuOpen: (v: boolean) => void;
  searchOpen: boolean; setSearchOpen: (v: boolean) => void;
  tint: Tint; setTint: (t: Tint) => void;
}
const UiCtx = createContext<Ctx | null>(null);
export const useUi = () => { const c = useContext(UiCtx); if (!c) throw new Error('UiProvider is missing'); return c; };

export function UiProvider({ children }: { children: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [tint, setTint] = useState<Tint>('orange');
  const value = useMemo(() => ({ menuOpen, setMenuOpen, searchOpen, setSearchOpen, tint, setTint }), [menuOpen, searchOpen, tint]);
  return <UiCtx.Provider value={value}>{children}</UiCtx.Provider>;
}
