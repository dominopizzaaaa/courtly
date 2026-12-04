'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Who a booking is for, while it is being made. Names and ages must not be in
 * the address, but leaving the confirm step to buy credits or sign in again
 * must not turn a child's booking into the parent's. So it is kept in this tab
 * only, for one person and one kind of booking at one club, until it is booked
 * or they sign out.
 */
export type Guest = { forOther: boolean; name: string; age: string };
const KEY = 'courtly:booking-guest';
const nobody: Guest = { forOther: false, name: '', age: '' };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** Storage can be switched off; then it just isn't remembered. */
const tab = (): Store | null => { try { return typeof window === 'undefined' ? null : window.sessionStorage; } catch { return null; } };

export function readGuest(owner: string, store = tab()): Guest | null {
  try {
    const saved = JSON.parse(store?.getItem(KEY) ?? 'null') as ({ owner: string } & Guest) | null;
    if (!saved) return null;
    // Someone else signed in on this tab, or this is another kind of booking.
    if (saved.owner !== owner || typeof saved.name !== 'string' || typeof saved.age !== 'string') { store?.removeItem(KEY); return null; }
    return { forOther: saved.forOther === true, name: saved.name, age: saved.age };
  } catch { return null; }
}
export function saveGuest(owner: string, guest: Guest, store = tab()) {
  try { if (guest.forOther) store?.setItem(KEY, JSON.stringify({ owner, ...guest })); else store?.removeItem(KEY); } catch { /* Not remembered. */ }
}
export function forgetGuest(store = tab()) { try { store?.removeItem(KEY); } catch { /* Nothing was kept. */ } }

/** `always` when the booking can only be for someone else. */
export function useGuest(userId: string | undefined, scope: string, always: boolean) {
  const owner = userId ? `${userId}:${scope}` : null;
  const [guest, setGuest] = useState<Guest>({ ...nobody, forOther: always });
  useEffect(() => { const saved = owner && readGuest(owner); if (saved) setGuest(saved); }, [owner]);
  const change = useCallback((changes: Partial<Guest>) => setGuest(current => {
    const next = { ...current, ...changes };
    if (owner) saveGuest(owner, next);
    return next;
  }), [owner]);
  return [guest, change] as const;
}
