'use client';

import { useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { CheckRow, Field, Segmented } from '@/components/ui/form';
import { LoadError, Loading, Notice } from '@/components/ui/surface';
import { apiPost, errorCode, errorMessage, query } from '@/lib/api';
import type { AddPlaceInput, BookingOptions, CalendarBooking, CalendarRange, CancelEffect, ManagePlace, StaffCancelPreview } from '@/lib/contract';
import { moment } from '@/lib/booking/words';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { atClubMinute, credits, dateKey, duration, money, shortDate } from '@/lib/utils';
import { agreeLabel, mayResize, minuteOn, minutesLong, notEnoughHoursText, paidWithHours, personName } from './shared';
import { TablePicker } from './table-picker';
import { WhenFields } from './when-fields';
import { nobody, whoInput, WhoFields, withoutPass } from './who-fields';

/** The forms the booking drawer opens: move, cancel, add and take out someone. */
type Props = { booking: CalendarBooking; options: BookingOptions; onDone: (booking: CalendarBooking) => void; /** Back then shows how it is now. */ onFailed: () => void; onBack: () => void };

/** One write with its failure shown beside the button. */
function useWrite({ onDone, onFailed }: Pick<Props, 'onDone' | 'onFailed'>) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  return { busy, failure, send: async (path: string, body: unknown, success: string) => {
    setBusy(true); setFailure(null);
    try { onDone(await apiPost<CalendarBooking>(path, body)); toast.success(success); }
    catch (cause) { setFailure(errorCode(cause) === 'NOT_ENOUGH_HOURS' ? notEnoughHoursText('move') : errorMessage(cause)); onFailed(); } finally { setBusy(false); }
  } };
}
const Buttons = ({ busy, label, danger, disabled, onBack }: { busy: boolean; label: ReactNode; danger?: boolean; disabled?: boolean; onBack: () => void }) =>
  <div className="flex gap-2"><Button type="submit" variant={danger ? 'destructive' : 'default'} busy={busy} disabled={disabled}>{label}</Button><Button variant="ghost" onClick={onBack}>Back</Button></div>;

/** A walk-in has no account to put credits in. */
function WalkInCash({ walkIns, currency }: { walkIns: Array<{ name: string; price: number; /** Said when there are several dates. */ on?: string }>; currency: string }) {
  const paid = walkIns.filter(walkIn => walkIn.price > 0);
  return paid.length > 0 && <Notice tone="warning">{paid.map(walkIn => `${walkIn.name} paid ${money(walkIn.price, currency)} at the counter${walkIn.on ? ` for ${walkIn.on}` : ''}`).join('. ')}. To give it back, hand over the money and record the refund under Sales.</Notice>;
}

export function MoveForm({ booking, options, onDone, onFailed, onBack }: Props) {
  const role = useClubRole();
  const { timezone } = options;
  const originalDate = dateKey(booking.startAt, timezone);
  const [date, setDate] = useState(originalDate);
  const [minute, setMinute] = useState(minuteOn(booking.startAt, originalDate, timezone));
  const [minutes, setMinutes] = useState(minutesLong(booking));
  const [tableIds, setTableIds] = useState(booking.tables.map(table => table.id));
  const [memberId, setMemberId] = useState(booking.coach?.memberId ?? '');
  const [series, setSeries] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const { busy, failure, send } = useWrite({ onDone, onFailed });
  // As it was when this form opened, so nobody's change in the meantime is undone.
  const [was] = useState({ startAt: booking.startAt, endAt: booking.endAt, tableIds: booking.tables.map(table => table.id), memberId: booking.coach?.memberId ?? null });
  const startAt = atClubMinute(date, minute, timezone);
  const endAt = new Date(startAt.getTime() + minutes * 60_000);
  const day = useApi<CalendarRange>(`/clubs/${role.slug}/manage/calendar${query({ from: date, to: date, outletId: booking.outletId })}`);
  const taken = new Set((day.data?.bookings ?? []).filter(other => other.id !== booking.id && Date.parse(other.startAt) < endAt.getTime() && Date.parse(other.endAt) > startAt.getTime()).flatMap(other => other.tables.map(table => table.id)));
  const coached = booking.kind === 'CLASS' || booking.kind === 'COACHING';
  const differs = startAt.getTime() !== Date.parse(was.startAt) || endAt.getTime() !== Date.parse(was.endAt) || (memberId || null) !== was.memberId || tableIds.length !== was.tableIds.length || tableIds.some(id => !was.tableIds.includes(id));
  // The same choices as dragging it on the calendar, for the keyboard and screen readers.
  const resizable = mayResize(booking);
  const bundled = booking.kind === 'COACHING' && !resizable;
  const longer = minutes !== minutesLong(booking);
  // A 1-1 changes only once its player agrees (owner decision, 2026-12-08).
  const needsTick = booking.kind === 'COACHING';
  return <form className="space-y-4" onSubmit={event => {
    event.preventDefault();
    void send(`/clubs/${role.slug}/manage/bookings/${booking.id}/move`, {
      startAt: startAt.toISOString(), tableIds, series, was, ...(longer ? { minutes } : {}), ...(coached && may(role, 'BOOKINGS') ? { memberId: memberId || null } : {}),
    }, booking.coach || booking.places.some(place => place.userId) ? 'Moved. Everyone has been told.' : 'Moved');
  }}>
    <h3 className="text-lg font-semibold">Move or change</h3>
    <WhenFields date={date} minute={minute} minutes={minutes} onDate={setDate} onMinute={setMinute} onMinutes={resizable ? setMinutes : undefined}
      fixedLength={bundled ? `${duration(minutes)}, paid with a bundle session, so it keeps its length` : undefined} />
    <TablePicker options={options} outletId={booking.outletId} value={tableIds} taken={taken} onChange={setTableIds} />
    {coached && may(role, 'BOOKINGS') && <Field label="Coach" optional={booking.kind === 'CLASS'}><select value={memberId} onChange={event => setMemberId(event.target.value)}>
      {booking.kind === 'CLASS' && <option value="">No coach yet</option>}
      {booking.coach && !options.coaches.some(coach => coach.memberId === booking.coach!.memberId) && <option value={booking.coach.memberId}>{booking.coach.name}</option>}
      {options.coaches.map(coach => <option key={coach.memberId} value={coach.memberId}>{coach.name}</option>)}</select></Field>}
    {booking.seriesId && <CheckRow label="Move every later date too" hint="They all shift by the same amount." checked={series} onChange={event => setSeries(event.target.checked)} />}
    {booking.kind === 'COACHING' && paidWithHours(booking) && resizable ? <p className="text-sm text-muted">{longer
      ? minutes > minutesLong(booking) ? `Takes ${duration(minutes - minutesLong(booking))} more from the player’s prepaid hours.` : `Gives ${duration(minutesLong(booking) - minutes)} back to the player’s prepaid hours.`
      : 'A new length takes the extra time from the player’s prepaid hours, or gives it back.'}</p>
      : booking.places.some(place => place.price > 0) && <p className="text-sm text-muted">Moving never changes what was paid.</p>}
    {needsTick && <CheckRow label={agreeLabel(booking, may(role, 'BOOKINGS'), 'change')} checked={agreed} required onChange={event => setAgreed(event.target.checked)} />}
    {failure && <Notice tone="danger">{failure}</Notice>}
    <Buttons busy={busy} label={series ? 'Move all' : 'Save changes'} disabled={!tableIds.length || (!differs && !series) || (needsTick && !agreed)} onBack={onBack} />
  </form>;
}

export function CancelForm({ booking, options, onDone, onFailed, onBack }: Props) {
  const role = useClubRole();
  const path = `/clubs/${role.slug}/manage/bookings/${booking.id}/cancel`;
  const effect = useApi<StaffCancelPreview>(path);
  const [reason, setReason] = useState('');
  const [series, setSeries] = useState(false);
  const { busy, failure, send } = useWrite({ onDone, onFailed });
  if (!effect.data) return effect.error ? <LoadError message={effect.error} retry={() => void effect.reload()} /> : <Loading />;
  const later = effect.data.series;
  const all = series && later !== null;
  const now = all ? later : effect.data.one;
  return <form className="space-y-4" onSubmit={event => { event.preventDefault(); void send(path, { reason, series: all }, 'Cancelled'); }}>
    <h3 className="text-lg font-semibold">Cancel this {booking.kind === 'BLOCK' ? 'block' : booking.kind === 'CLASS' ? 'class' : 'booking'}?</h3>
    {later && <CheckRow label="Cancel every later date too" hint={later.dates === 2 ? 'There is 1 later date.' : `There are ${later.dates - 1} later dates.`} checked={series} onChange={event => setSeries(event.target.checked)} />}
    <div aria-live="polite" className="space-y-4"><WhoIsAffected effect={now} kind={booking.kind} />
      <WalkInCash walkIns={now.walkIns.map(walkIn => ({ ...walkIn, on: all ? shortDate(walkIn.startAt, options.timezone) : undefined }))} currency={options.currency} /></div>
    <Field label="Reason" hint={now.players.length ? 'Players see this.' : 'Only your team sees this.'} optional><input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></Field>
    {failure && <Notice tone="danger">{failure}</Notice>}
    <Buttons busy={busy} danger label={all ? 'Cancel all dates' : 'Cancel it'} onBack={onBack} />
  </form>;
}
/** Who is told and what they get back, for one date or for the whole series. */
function WhoIsAffected({ effect: { dates, bookedDates, players, walkIns, givesBack, moneyBecomesCredits }, kind }: { effect: CancelEffect; kind: CalendarBooking['kind'] }) {
  const unnamed = new Set(walkIns.map(walkIn => walkIn.name)).size;
  const people = players.length + unnamed;
  const told = players.length === 1 ? `${players[0]} is told` : `All ${players.length} players are told`;
  return <>
    {dates > 1 && <p>This cancels <strong>{dates} dates</strong>. {kind !== 'BLOCK' && (people ? <><strong>{people === 1 ? '1 person is' : `${people} people are`} booked on {bookedDates === 1 ? '1 of them' : `${bookedDates} of them`}.</strong></> : 'Nobody is booked on them.')}</p>}
    {players.length > 0 && <p>{told}{givesBack && `${players.length === 1 ? ' and gets' : ' and get'} everything back, whatever the cancellation limit`}.{moneyBecomesCredits && ' Money paid by card or at the counter comes back as credits that don’t expire.'}</p>}
    {unnamed > 0 && <p>{unnamed === 1 ? `${walkIns[0]!.name} has no account, so please tell them yourself.` : `${unnamed} walk-ins have no account, so please tell them yourself.`}</p>}
  </>;
}

export function AddPlaceForm({ booking, options, onDone, onFailed, onBack }: Props) {
  const role = useClubRole();
  const [who, setWho] = useState(nobody);
  const { busy, failure, send } = useWrite({ onDone, onFailed });
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const input = whoInput(withoutPass(who));
  const price = options.classTypes.find(type => type.id === booking.classTypeId)?.price;
  return <form className="space-y-4" onSubmit={event => { event.preventDefault();
    if ('missing' in input) return;
    const body = JSON.stringify(input);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    void send(`/clubs/${role.slug}/manage/bookings/${booking.id}/places`, { ...input, idempotencyKey: attempt.current.key } satisfies AddPlaceInput, 'Added to the class'); }}>
    <h3 className="text-lg font-semibold">Add someone to this class</h3>
    <WhoFields slug={role.slug} desk value={who} onChange={setWho} each={false} age={false} />
    {price !== undefined && who.method !== 'FREE' && <p className="text-sm text-muted">A place costs {who.method === 'CREDITS' ? credits(price) : money(price, options.currency)}.</p>}
    {failure && <Notice tone="danger">{failure}</Notice>}
    <Buttons busy={busy} label="Add" disabled={'missing' in input} onBack={onBack} />
  </form>;
}

export function CancelPlaceForm({ booking, options, place, onDone, onFailed, onBack }: Props & { place: ManagePlace }) {
  const role = useClubRole();
  const [reason, setReason] = useState('');
  const [giveBack, setGiveBack] = useState(false);
  // Anywhere else, one person is the whole booking, which the club can cancel itself.
  const mayTakeOut = booking.kind === 'CLASS';
  const [byClub, setByClub] = useState(false);
  const { busy, failure, send } = useWrite({ onDone, onFailed });
  const late = !byClub && place.status === 'CONFIRMED' && place.freeCancelUntil !== null && Date.now() > Date.parse(place.freeCancelUntil);
  const worth = place.method === 'CREDITS' || place.method === 'CARD' || (place.method === 'COUNTER' && Boolean(place.userId));
  return <form className="space-y-4" onSubmit={event => { event.preventDefault(); void send(`/clubs/${role.slug}/manage/places/${place.id}/cancel`, byClub ? { reason, giveBack: true, byClub } : { reason, giveBack }, byClub ? `${personName(place)} is out of the class` : `${personName(place)} is cancelled`); }}>
    <h3 className="text-lg font-semibold">{mayTakeOut ? `Take ${personName(place)} out of the class?` : `Cancel for ${personName(place)}?`}</h3>
    {mayTakeOut ? <><Segmented label="Who decided this?" value={byClub ? 'CLUB' : 'PLAYER'} onChange={by => setByClub(by === 'CLUB')} options={[{ value: 'PLAYER', label: 'They asked to cancel' }, { value: 'CLUB', label: 'The club decided' }]} />
      <p className="text-sm text-muted">{byClub ? `${place.userId ? 'They are told that the club cancelled their place. ' : ''}The class goes on for everyone else.` : 'The usual cancellation limit counts.'}</p></>
      : <p className="text-sm text-muted">Use this when they ask to cancel. If it is the club that cancels, go back and cancel the booking: they then get everything back.</p>}
    {worth && place.price > 0 && (late ? <><p>Free cancelling ended {moment(place.freeCancelUntil!, options.timezone)}, so nothing comes back unless you choose to.</p><CheckRow label={`Give back ${credits(place.price)} anyway`} checked={giveBack} onChange={event => setGiveBack(event.target.checked)} /></>
      : <p>They get {credits(place.price)} back{byClub && ', whatever the cancellation limit'}.</p>)}
    {place.method === 'BUNDLE' && (late ? <><p>Free cancellation ended {moment(place.freeCancelUntil!, options.timezone)}. The session still counts as used unless you give it back.</p><CheckRow label="Give back the bundle session anyway" checked={giveBack} onChange={event => setGiveBack(event.target.checked)} /></>
      : <p>They get one session back in their coaching bundle.</p>)}
    <WalkInCash walkIns={place.userId ? [] : [place]} currency={options.currency} />
    <Field label="Reason" hint={place.userId ? 'The player sees this.' : 'Only your team sees this.'} optional><input value={reason} maxLength={500} onChange={event => setReason(event.target.value)} /></Field>
    {failure && <Notice tone="danger">{failure}</Notice>}
    <Buttons busy={busy} danger label="Cancel their place" onBack={onBack} />
  </form>;
}
