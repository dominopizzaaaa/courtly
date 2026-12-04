'use client';

import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { CheckRow, Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { apiPost, errorMessage, query } from '@/lib/api';
import type { BookingOptions, CalendarBooking, CalendarRange, ManagePlace } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { atClubMinute, credits, dateKey, money } from '@/lib/utils';
import { minuteOn, minutesLong, personName, tablesOf } from './shared';
import { TablePicker } from './table-picker';
import { WhenFields } from './when-fields';
import { nobody, whoInput, WhoFields, withoutPass } from './who-fields';

/** The forms the booking drawer opens: move, cancel, add and take out someone. */
type Props = { booking: CalendarBooking; options: BookingOptions; onDone: (booking: CalendarBooking) => void; onBack: () => void };

/** One write with its failure shown beside the button. */
function useWrite(onDone: (booking: CalendarBooking) => void) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return { busy, failure, send: async (path: string, body: unknown, success: string) => {
    setBusy(true); setFailure(null);
    try { onDone(await apiPost<CalendarBooking>(path, body)); toast.success(success); }
    catch (cause) { setFailure(errorMessage(cause)); } finally { setBusy(false); }
  } };
}
const Buttons = ({ busy, label, danger, disabled, onBack }: { busy: boolean; label: ReactNode; danger?: boolean; disabled?: boolean; onBack: () => void }) =>
  <div className="flex gap-2"><Button type="submit" variant={danger ? 'destructive' : 'default'} busy={busy} disabled={disabled}>{label}</Button><Button variant="ghost" onClick={onBack}>Back</Button></div>;

/** A walk-in has no account to put credits in. */
function WalkInCash({ places, currency }: { places: ManagePlace[]; currency: string }) {
  const paid = places.filter(place => !place.userId && place.price > 0);
  return paid.length > 0 && <Notice tone="warning">{paid.map(place => `${place.name} paid ${money(place.price, currency)} at the counter`).join('. ')}. To give it back, hand over the money and record the refund under Sales.</Notice>;
}

export function MoveForm({ booking, options, onDone, onBack }: Props) {
  const role = useClubRole();
  const { timezone } = options;
  const originalDate = dateKey(booking.startAt, timezone);
  const [date, setDate] = useState(originalDate);
  const [minute, setMinute] = useState(minuteOn(booking.startAt, originalDate, timezone));
  const [minutes, setMinutes] = useState(minutesLong(booking));
  const [tableIds, setTableIds] = useState(booking.tables.map(table => table.id));
  const [memberId, setMemberId] = useState(booking.coach?.memberId ?? '');
  const [series, setSeries] = useState(false);
  const { busy, failure, send } = useWrite(onDone);
  const startAt = atClubMinute(date, minute, timezone);
  const endAt = new Date(startAt.getTime() + minutes * 60_000);
  const day = useApi<CalendarRange>(`/clubs/${role.slug}/manage/calendar${query({ from: date, to: date, outletId: booking.outletId })}`);
  const taken = new Set((day.data?.bookings ?? []).filter(other => other.id !== booking.id && Date.parse(other.startAt) < endAt.getTime() && Date.parse(other.endAt) > startAt.getTime()).flatMap(other => other.tables.map(table => table.id)));
  const coached = booking.kind === 'CLASS' || booking.kind === 'COACHING';
  const ends = booking.kind === 'TABLE' || booking.kind === 'BLOCK';
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    void send(`/clubs/${role.slug}/manage/bookings/${booking.id}/move`, {
      startAt: startAt.toISOString(), tableIds, series, ...(ends ? { minutes } : {}), ...(coached && may(role, 'BOOKINGS') ? { memberId: memberId || null } : {}),
    }, booking.coach || booking.places.some(place => place.userId) ? 'Moved. Everyone has been told.' : 'Moved');
  }}>
    <h3 className="text-lg font-semibold">Move or change</h3>
    <WhenFields date={date} minute={minute} minutes={minutes} onDate={setDate} onMinute={setMinute} onMinutes={ends ? setMinutes : undefined} />
    <TablePicker tables={tablesOf(options, booking.outletId)} value={tableIds} taken={taken} onChange={setTableIds} />
    {coached && may(role, 'BOOKINGS') && <Field label="Coach" optional={booking.kind === 'CLASS'}><select value={memberId} onChange={event => setMemberId(event.target.value)}>
      {booking.kind === 'CLASS' && <option value="">No coach yet</option>}
      {booking.coach && !options.coaches.some(coach => coach.memberId === booking.coach!.memberId) && <option value={booking.coach.memberId}>{booking.coach.name}</option>}
      {options.coaches.map(coach => <option key={coach.memberId} value={coach.memberId}>{coach.name}</option>)}</select></Field>}
    {booking.seriesId && <CheckRow label="Move every later date too" hint="They all shift by the same amount." checked={series} onChange={event => setSeries(event.target.checked)} />}
    {booking.places.some(place => place.price > 0) && <p className="text-sm text-muted">Moving never changes what was paid.</p>}
    {failure && <Notice tone="danger">{failure}</Notice>}
    <Buttons busy={busy} label={series ? 'Move all' : 'Save changes'} disabled={!tableIds.length} onBack={onBack} />
  </form>;
}

export function CancelForm({ booking, options, onDone, onBack }: Props) {
  const role = useClubRole();
  const [reason, setReason] = useState('');
  const [series, setSeries] = useState(false);
  const { busy, failure, send } = useWrite(onDone);
  const coming = booking.places.filter(place => place.status !== 'CANCELLED');
  const players = coming.filter(place => place.userId);
  const paid = players.filter(place => place.price > 0);
  return <form className="space-y-4" onSubmit={event => { event.preventDefault(); void send(`/clubs/${role.slug}/manage/bookings/${booking.id}/cancel`, { reason, series }, 'Cancelled'); }}>
    <h3 className="text-lg font-semibold">Cancel this {booking.kind === 'BLOCK' ? 'block' : booking.kind === 'CLASS' ? 'class' : 'booking'}?</h3>
    {players.length > 0 && <p>{players.length === 1 ? `${personName(players[0]!)} is told` : `All ${players.length} players are told`}{paid.length > 0 && `${players.length === 1 ? ' and gets' : ' and get'} everything back, whatever the cancellation limit`}.{paid.some(place => place.method !== 'CREDITS') && ' Money paid by card or at the counter comes back as credits that don’t expire.'}</p>}
    <WalkInCash places={coming} currency={options.currency} />
    {players.length > 0 && <Field label="Reason" hint="Players see this." optional><input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></Field>}
    {booking.seriesId && <CheckRow label="Cancel every later date too" checked={series} onChange={event => setSeries(event.target.checked)} />}
    {failure && <Notice tone="danger">{failure}</Notice>}
    <Buttons busy={busy} danger label={series ? 'Cancel all dates' : 'Cancel it'} onBack={onBack} />
  </form>;
}

export function AddPlaceForm({ booking, options, onDone, onBack }: Props) {
  const role = useClubRole();
  const [who, setWho] = useState(nobody);
  const { busy, failure, send } = useWrite(onDone);
  const input = whoInput(withoutPass(who));
  const price = options.classTypes.find(type => type.id === booking.classTypeId)?.price;
  return <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (!('missing' in input)) void send(`/clubs/${role.slug}/manage/bookings/${booking.id}/places`, input, 'Added to the class'); }}>
    <h3 className="text-lg font-semibold">Add someone to this class</h3>
    <WhoFields slug={role.slug} desk value={who} onChange={setWho} each={false} />
    {price !== undefined && who.method !== 'FREE' && <p className="text-sm text-muted">A place costs {who.method === 'CREDITS' ? credits(price) : money(price, options.currency)}.</p>}
    {failure && <Notice tone="danger">{failure}</Notice>}
    <Buttons busy={busy} label="Add" disabled={'missing' in input} onBack={onBack} />
  </form>;
}

const cancelHours = { TABLE: 'tableCancelHours', CLASS: 'classCancelHours', COACHING: 'coachingCancelHours', BLOCK: 'tableCancelHours' } as const;
export function CancelPlaceForm({ booking, options, place, onDone, onBack }: Props & { place: ManagePlace }) {
  const role = useClubRole();
  const [reason, setReason] = useState('');
  const [giveBack, setGiveBack] = useState(false);
  const { busy, failure, send } = useWrite(onDone);
  const hours = options.rules[cancelHours[booking.kind]];
  const late = place.status === 'CONFIRMED' && Date.now() > Date.parse(booking.startAt) - hours * 3_600_000;
  const worth = place.method === 'CREDITS' || place.method === 'CARD' || (place.method === 'COUNTER' && Boolean(place.userId));
  return <form className="space-y-4" onSubmit={event => { event.preventDefault(); void send(`/clubs/${role.slug}/manage/places/${place.id}/cancel`, { reason, giveBack }, `${personName(place)} is cancelled`); }}>
    <h3 className="text-lg font-semibold">Cancel for {personName(place)}?</h3>
    <p className="text-sm text-muted">Use this when they ask to cancel. If it is the club that cancels, go back and cancel the {booking.kind === 'CLASS' ? 'class' : 'booking'}: everyone then gets everything back.</p>
    {worth && place.price > 0 && (late ? <><p>It is past your {hours}-hour limit, so nothing comes back unless you choose to.</p><CheckRow label={`Give back ${credits(place.price)} anyway`} checked={giveBack} onChange={event => setGiveBack(event.target.checked)} /></>
      : <p>They get {credits(place.price)} back.</p>)}
    <WalkInCash places={[place]} currency={options.currency} />
    <Field label="Reason" hint={place.userId ? 'The player sees this.' : 'Only your team sees this.'} optional><input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></Field>
    {failure && <Notice tone="danger">{failure}</Notice>}
    <Buttons busy={busy} danger label="Cancel their place" onBack={onBack} />
  </form>;
}
