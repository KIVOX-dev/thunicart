import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { InvoicePaper, pageCss } from '../../print/InvoicePaper';
import type { Invoice, PrintSizeKey } from './types';

const KEY = 'tk.print.size';
export const PRINT_SIZE_FALLBACK: PrintSizeKey = '4x6';

/** The default print size for this device. It is a per device choice, so it is kept on the device. */
export function readPrintSize(fallback: PrintSizeKey = PRINT_SIZE_FALLBACK): PrintSizeKey {
  try { const v = localStorage.getItem(KEY); return v === 'a4' || v === '2in' || v === '3in' || v === '4x6' ? v : fallback; } catch { return fallback; }
}

interface Ctx { print: (inv: Invoice, size?: PrintSizeKey) => void; size: PrintSizeKey; setSize: (s: PrintSizeKey) => void }
const PrintCtx = createContext<Ctx>({ print: () => {}, size: PRINT_SIZE_FALLBACK, setSize: () => {} });
export const usePrint = () => useContext(PrintCtx);

/** Renders the invoice into the hidden print area and opens the browser print dialog with the right page size. */
export function PrintProvider({ children }: { children: ReactNode }) {
  const [size, setSizeState] = useState<PrintSizeKey>(() => readPrintSize());
  const [job, setJob] = useState<{ inv: Invoice; size: PrintSizeKey } | null>(null);
  const setSize = useCallback((s: PrintSizeKey) => { setSizeState(s); try { localStorage.setItem(KEY, s); } catch { /* storage blocked */ } }, []);
  const print = useCallback((inv: Invoice, s?: PrintSizeKey) => setJob({ inv, size: s ?? size }), [size]);
  const area = useRef<HTMLDivElement>(null);
  const [css, setCss] = useState('');
  useEffect(() => {
    if (!job) return;
    const done = () => { setJob(null); setCss(''); };
    window.addEventListener('afterprint', done, { once: true });
    // Measure the receipt first: roll paper has no fixed height, so the page is made exactly as tall as the receipt (one sheet, no blank tail).
    const paper = area.current?.querySelector<HTMLElement>('[data-size]');
    const mm = paper ? (paper.getBoundingClientRect().height * 25.4) / 96 + 2 : undefined;
    setCss(pageCss(job.size, mm));
    const t = setTimeout(() => window.print(), 80);
    return () => { clearTimeout(t); window.removeEventListener('afterprint', done); };
  }, [job]);
  const value = useMemo(() => ({ print, size, setSize }), [print, size, setSize]);
  return (
    <PrintCtx.Provider value={value}>
      {children}
      {/* Straight under <body>, so printing can drop the whole app with display:none and nothing else takes up pages. */}
      {job && createPortal(<div ref={area} className="print-area" aria-hidden><style>{css}</style><InvoicePaper inv={job.inv} size={job.size} /></div>, document.body)}
    </PrintCtx.Provider>
  );
}
