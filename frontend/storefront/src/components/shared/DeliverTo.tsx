'use client';
import { useEffect, useState } from 'react';
import { Modal } from '@thunikart/ui';
import { capi } from '@/lib/client-api';
import type { DeliveryCheck } from '@/lib/types';
import { Icon } from './Icon';

const KEY = 'tk_pin';
const EVENT = 'tk-pin';
const read = () => { try { const v = localStorage.getItem(KEY); return v ? (JSON.parse(v) as { pin: string; city: string }) : null; } catch { return null; } };

/** The delivery pincode the shopper set, kept on this device. The product page and the bag use it to check delivery without asking again. */
export function usePincode() {
  const [v, setV] = useState<{ pin: string; city: string } | null>(null);
  useEffect(() => { setV(read()); const on = () => setV(read()); window.addEventListener(EVENT, on); window.addEventListener('storage', on); return () => { window.removeEventListener(EVENT, on); window.removeEventListener('storage', on); }; }, []);
  const save = (pin: string, city: string) => { try { localStorage.setItem(KEY, JSON.stringify({ pin, city })); } catch { /* private mode */ } window.dispatchEvent(new Event(EVENT)); };
  return { pin: v?.pin ?? '', city: v?.city ?? '', save };
}

/** "Deliver to 641016 Coimbatore" chip. Tapping it asks for a pincode and checks that we deliver there. */
export function DeliverTo({ className = '' }: { className?: string }) {
  const { pin, city, save } = usePincode();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<DeliveryCheck | null>(null);
  const check = async () => {
    setBusy(true); setMsg(null);
    try { const d = await capi<DeliveryCheck>('GET', `/delivery/check?pincode=${draft}`); setMsg(d); if (d.ok) { save(draft, d.city); setTimeout(() => setOpen(false), 900); } }
    catch { setMsg({ pincode: draft, ok: false, city: '', days: 0, fee: 0, cod: false, message: 'Could not check this pincode. Try again.' }); }
    finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" onClick={() => { setDraft(pin); setMsg(null); setOpen(true); }} data-testid="deliver-to"
        className={`tk-press flex min-h-11 min-w-0 items-center gap-1.5 rounded-full px-2 text-left text-[13px] font-semibold text-navy ${className}`}>
        <Icon name="pin" size={18} className="shrink-0" />
        <span className="truncate">{pin ? <>Deliver to <b>{pin}</b>{city && <span className="font-normal text-navy/70"> {city}</span>}</> : 'Add delivery pincode'}</span>
        <Icon name="down" size={16} className="shrink-0" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Where should we deliver?">
        <form onSubmit={(e) => { e.preventDefault(); if (draft.length === 6) void check(); }} className="flex flex-col gap-3">
          <label htmlFor="deliver-pin" className="text-sm">Enter your 6 digit pincode to see delivery time and cash on delivery.</label>
          <div className="flex gap-2">
            <input id="deliver-pin" autoFocus inputMode="numeric" maxLength={6} value={draft} onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))} placeholder="Pincode"
              className="min-h-12 w-full rounded-xl border-2 border-navy-100 px-4 text-base focus:border-teal focus:outline-none" />
            <button type="submit" disabled={busy || draft.length !== 6} className="tk-press min-h-12 shrink-0 rounded-xl bg-orange px-5 text-sm font-bold text-navy disabled:opacity-50">{busy ? 'Checking…' : 'Check'}</button>
          </div>
          {msg && <p role="status" className={`text-sm ${msg.ok ? 'text-teal-700' : 'text-danger'}`}>{msg.ok ? `${msg.city}: ${msg.message}${msg.cod ? ' · Cash on delivery available' : ''}` : msg.message}</p>}
        </form>
      </Modal>
    </>
  );
}
