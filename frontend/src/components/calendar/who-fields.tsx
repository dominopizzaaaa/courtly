'use client';

import { CheckRow, Field, MoneyInput, Segmented } from '@/components/ui/form';
import type { BookFor, PlayerMatch } from '@/lib/contract';
import { PlayerPicker } from './player-picker';

export type StaffMethod = 'FREE' | 'CREDITS' | 'COUNTER';
/** A membership only pays for tables. */
export type TableMethod = StaffMethod | 'PASS';
/** Who is being booked and how it is paid, as typed so far. */
export type Who = { walkIn: boolean; walkInName: string; player: PlayerMatch | null; forGuest: boolean; guestName: string; guestAge: string; method: TableMethod; price: number | null };
export const nobody: Who = { walkIn: false, walkInName: '', player: null, forGuest: false, guestName: '', guestAge: '', method: 'CREDITS', price: null };

/** The membership choice falls away when something else is booked. */
export const withoutPass = (who: Who): Who & { method: StaffMethod } => ({ ...who, method: who.method === 'PASS' ? 'CREDITS' : who.method });
/** What the API needs, or the thing that is still missing. */
export function whoInput<M extends TableMethod>(who: Who & { method: M }): { for: BookFor; method: M; price?: number } | { missing: string } {
  const paid = { method: who.method, ...(who.method === 'COUNTER' && who.price !== null ? { price: who.price } : {}) };
  if (who.walkIn) return who.walkInName.trim() ? { for: { walkIn: who.walkInName.trim() }, ...paid } : { missing: 'Type the walk-in’s name.' };
  if (!who.player) return { missing: 'Choose a player.' };
  if (who.forGuest && !who.guestName.trim()) return { missing: 'Type who is playing.' };
  return { for: { userId: who.player.userId, ...(who.forGuest ? { guest: { name: who.guestName.trim(), age: who.guestAge ? Number(who.guestAge) : null } } : {}) }, ...paid };
}

/** The desk may take any payment and walk-ins; a coach only books the club's
 * players with their credits. */
export function WhoFields({ slug, desk, value, onChange, each, membership = false, age = true }: { slug: string; desk: boolean; /** Booking a table, which a membership can pay for. */ membership?: boolean; /** A class only asks for a name. */ age?: boolean; value: Who; onChange: (who: Who) => void; /** Several dates, so the price is for each. */ each: boolean }) {
  const set = (change: Partial<Who>) => onChange({ ...value, ...change });
  return <div className="space-y-4">
    {desk && <Segmented label="Who is it for?" value={value.walkIn ? 'WALK_IN' : 'PLAYER'} options={[{ value: 'PLAYER', label: 'A player' }, { value: 'WALK_IN', label: 'A walk-in' }]}
      onChange={kind => set({ walkIn: kind === 'WALK_IN', method: kind === 'WALK_IN' && (value.method === 'CREDITS' || value.method === 'PASS') ? 'COUNTER' : value.method })} />}
    {value.walkIn ? <Field label="Walk-in’s name"><input value={value.walkInName} maxLength={120} autoComplete="off" onChange={event => set({ walkInName: event.target.value })} /></Field> : <>
      <PlayerPicker slug={slug} value={value.player} onChange={player => set({ player })} />
      {value.player && <CheckRow label="Someone else is playing, such as their child" checked={value.forGuest} onChange={event => set({ forGuest: event.target.checked })} />}
      {value.player && value.forGuest && <div className={age ? 'grid grid-cols-[1fr_6rem] gap-3' : undefined}>
        <Field label="Their name"><input value={value.guestName} maxLength={120} autoComplete="off" onChange={event => set({ guestName: event.target.value })} /></Field>
        {age && <Field label="Age" optional><input inputMode="numeric" value={value.guestAge} onChange={event => { if (/^\d{0,3}$/u.test(event.target.value)) set({ guestAge: event.target.value }); }} /></Field>}
      </div>}
    </>}
    {desk ? <div><p className="text-sm font-semibold">Payment</p><Segmented className="mt-1.5" label="Payment" value={value.method} onChange={method => set({ method })}
      options={[...(value.walkIn ? [] : [{ value: 'CREDITS' as const, label: 'Their credits' }, ...(membership ? [{ value: 'PASS' as const, label: 'Their membership' }] : [])]), { value: 'COUNTER' as const, label: 'Paid at the counter' }, { value: 'FREE' as const, label: 'Free' }]} /></div>
      : <p className="text-sm text-muted">This uses the player’s credits. Ask the booking desk for any other payment.</p>}
    {desk && value.method === 'COUNTER' && <Field label={each ? 'Amount taken for each date' : 'Amount taken'} hint="Leave it empty to use the normal price."><MoneyInput value={value.price} onChange={price => set({ price })} /></Field>}
  </div>;
}
