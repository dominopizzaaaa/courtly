'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Phone, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { CheckRow, Field, Segmented } from '@/components/ui/form';
import { Badge, Loading, LoadError, Notice } from '@/components/ui/surface';
import { apiPatch, apiPost, errorMessage } from '@/lib/api';
import type { Attendance, BookingOptions, CalendarBooking, ManagePlace } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { credits, shortDate, timeRange } from '@/lib/utils';
import { AnswerRequest } from './answer-request';
import { AddPlaceForm, CancelForm, CancelPlaceForm, MoveForm } from './change-forms';
import { useKeepTyped } from './use-keep-typed';
import { paidText, personName, statusText, tableList, waitingPlaces } from './shared';

type Mode = { form: 'details' | 'move' | 'cancel' | 'add' } | { form: 'cancelPlace'; place: ManagePlace };

/** One booking and everything the viewer may do with it. Slides in from the
 * side, or up from the bottom on a phone. */
export function BookingDrawer({ bookingId, options, onClose, onChanged }: { bookingId: string; options: BookingOptions; onClose: () => void; onChanged: (booking: CalendarBooking, before: CalendarBooking) => void }) {
  const role = useClubRole();
  const { data: booking, error, reload, setData } = useApi<CalendarBooking>(`/clubs/${role.slug}/manage/bookings/${bookingId}`);
  const [mode, setMode] = useState<Mode>({ form: 'details' });
  const { guard, saved } = useKeepTyped();
  const changed = (updated: CalendarBooking) => { saved(); setData(updated); onChanged(updated, booking ?? updated); };
  const back = () => { saved(); setMode({ form: 'details' }); };
  const done = (updated: CalendarBooking) => { changed(updated); setMode({ form: 'details' }); };
  const shared = booking && { booking, options, onDone: done, onFailed: () => void reload(), onBack: back };
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent {...guard} className="sm:left-auto sm:right-0 sm:top-0 sm:h-dvh sm:max-h-dvh sm:w-full sm:max-w-md sm:translate-x-0 sm:translate-y-0 sm:rounded-none">
      <DialogTitle className="text-xl font-semibold">{booking?.title ?? 'Booking'}</DialogTitle>
      <DialogDescription className="mt-1 text-sm text-muted">{booking ? `${shortDate(booking.startAt, options.timezone)}, ${timeRange(booking.startAt, booking.endAt, options.timezone)}` : 'Loading this booking'}</DialogDescription>
      {!shared ? (error ? <LoadError message={error} retry={() => void reload()} /> : <Loading />)
        : <div className="mt-5">{mode.form === 'move' ? <MoveForm {...shared} /> : mode.form === 'cancel' ? <CancelForm {...shared} /> : mode.form === 'add' ? <AddPlaceForm {...shared} />
          : mode.form === 'cancelPlace' ? <CancelPlaceForm {...shared} place={mode.place} /> : <Details {...shared} setMode={setMode} onChanged={changed} reload={reload} />}</div>}
    </DialogContent>
  </Dialog>;
}

function Details({ booking, options, onDone, onChanged, setMode, reload }: { reload: () => Promise<void>; booking: CalendarBooking; options: BookingOptions; onDone: (booking: CalendarBooking) => void; onChanged: (booking: CalendarBooking) => void; setMode: (mode: Mode) => void }) {
  const role = useClubRole();
  const outlet = options.outlets.find(candidate => candidate.id === booking.outletId);
  if (booking.detailsHidden) return <p>{tableList(booking)} {booking.tables.length > 1 ? 'are' : 'is'} taken. Only the booking desk can see who by.</p>;
  const desk = may(role, 'BOOKINGS');
  // The API decides again; this only hides buttons that would be refused.
  const mayChange = desk || (booking.kind === 'COACHING' && booking.coach?.memberId === role.memberId);
  const active = booking.places.filter(place => place.status !== 'CANCELLED');
  const gone = booking.places.filter(place => place.status === 'CANCELLED');
  const waiting = booking.cancelled ? [] : waitingPlaces(booking);
  const started = Date.parse(booking.startAt) <= Date.now();
  return <div className="space-y-6">
    {booking.cancelled && <Badge>Cancelled</Badge>}
    <dl className="grid grid-cols-[5rem_1fr] gap-y-2"><dt className="text-muted">Where</dt><dd>{tableList(booking)}{outlet && options.outlets.length > 1 && `, ${outlet.name}`}</dd>
      {(booking.kind === 'CLASS' || booking.coach) && <><dt className="text-muted">Coach</dt><dd>{booking.coach?.name ?? 'No coach yet'}</dd></>}
      {booking.seriesId && <><dt className="text-muted">Repeats</dt><dd>One of several weekly dates</dd></>}
      {booking.capacity !== null && <><dt className="text-muted">Places</dt><dd>{active.length} of {booking.capacity} taken</dd></>}</dl>
    {waiting.map(place => <section key={place.id} aria-label="Waiting for your answer" className="rounded-xl bg-warning-soft p-4"><AnswerRequest slug={role.slug} booking={booking} place={place} timezone={options.timezone} onDone={onDone} /></section>)}
    {booking.kind !== 'BLOCK' && <section><div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{booking.kind === 'CLASS' ? 'Who is coming' : 'Player'}</h3>
      {desk && booking.kind === 'CLASS' && !booking.cancelled && active.length < (booking.capacity ?? 0) && <Button size="sm" variant="outline" onClick={() => setMode({ form: 'add' })}><Plus size={16} aria-hidden />Add someone</Button>}</div>
      {!active.length && !gone.length && <p className="mt-2 text-sm text-muted">Nobody has booked yet.</p>}
      <ul className="mt-2 divide-y divide-line">{active.map(place => <Person key={place.id} place={place} booking={booking} options={options} started={started} desk={desk} onChanged={onChanged} onCancel={() => setMode({ form: 'cancelPlace', place })} />)}</ul>
      {gone.length > 0 && <details className="mt-3" open={booking.cancelled}><summary className="py-1 text-sm font-medium text-muted pointer-coarse:py-3">Cancelled ({gone.length})</summary>
        <ul className="mt-1 divide-y divide-line">{gone.map(place => <Gone key={place.id} place={place} desk={desk} slug={role.slug} onChanged={onChanged} />)}</ul></details>}
    </section>}
    <Notes booking={booking} slug={role.slug} onChanged={onChanged} reload={reload} />
    {booking.coachPayDue !== undefined && <CoachPay booking={booking} slug={role.slug} onChanged={onChanged} />}
    {!booking.cancelled && mayChange && <div className="flex flex-wrap gap-2 border-t border-line pt-4"><Button variant="outline" onClick={() => setMode({ form: 'move' })}>Move or change</Button>
      <Button variant="destructive" onClick={() => setMode({ form: 'cancel' })}>Cancel {booking.kind === 'BLOCK' ? 'block' : booking.kind === 'CLASS' ? 'class' : 'booking'}</Button></div>}
  </div>;
}

function Person({ place, booking, options, started, desk, onChanged, onCancel }: { place: ManagePlace; booking: CalendarBooking; options: BookingOptions; started: boolean; desk: boolean; onChanged: (booking: CalendarBooking) => void; onCancel: () => void }) {
  const role = useClubRole();
  const status = statusText[place.status];
  const mark = async (attendance: Attendance) => {
    try { onChanged(await apiPost<CalendarBooking>(`/clubs/${role.slug}/manage/places/${place.id}/attendance`, { attendance })); }
    catch (cause) { toast.error(errorMessage(cause)); }
  };
  return <li className="space-y-2 py-3">
    <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><p className="font-medium">{place.userId && may(role, 'PLAYERS') ? <Link href={`/manage/${role.slug}/players/${place.userId}`} className="tap-around underline underline-offset-4">{personName(place)}</Link> : personName(place)}{place.guestAge !== null && <span className="font-normal text-muted">, age {place.guestAge}</span>}</p>
      <p className="text-sm text-muted">{paidText(place, options.currency)}</p></div><Badge tone={status.tone}>{status.label}</Badge></div>
    <div className="flex flex-wrap items-center gap-x-5">{place.phone && <a href={`tel:${place.phone.replace(/[^+\d]/gu, '')}`} className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium underline pointer-coarse:min-h-11 underline-offset-2"><Phone size={15} aria-hidden />{place.phone}</a>}
      {desk && (booking.kind === 'CLASS' || booking.kind === 'TABLE' || booking.kind === 'COACHING') && place.status !== 'REQUESTED' && <Button size="sm" variant="ghost" className="-ml-3" onClick={onCancel}>{booking.kind === 'CLASS' ? 'Take out of the class' : 'The player wants to cancel'}</Button>}</div>
    {started && place.status === 'CONFIRMED' && <Segmented<Attendance> label={`Did ${personName(place)} come?`} value={place.attendance} onChange={value => void mark(value)}
      options={[{ value: 'PRESENT', label: 'Came' }, { value: 'ABSENT', label: 'Didn’t come' }, ...(place.attendance === 'UNMARKED' ? [{ value: 'UNMARKED' as const, label: 'Not marked' }] : [])]} />}
  </li>;
}

function Gone({ place, desk, slug, onChanged }: { place: ManagePlace; desk: boolean; slug: string; onChanged: (booking: CalendarBooking) => void }) {
  const [busy, setBusy] = useState(false);
  const giveBack = async () => {
    setBusy(true);
    try { onChanged(await apiPost<CalendarBooking>(`/clubs/${slug}/manage/places/${place.id}/cancel`, { reason: '', giveBack: true })); toast.success('Given back'); }
    catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); }
  };
  return <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span>{personName(place)}{place.lateCancel && <span className="text-muted">, cancelled late</span>}</span>
    {desk && place.lateCancel && place.userId && (place.price > 0 || place.method === 'BUNDLE') && <Button size="sm" variant="outline" busy={busy} onClick={() => void giveBack()}>Give back {place.method === 'BUNDLE' ? 'their prepaid 1-1 time' : credits(place.price)}</Button>}</li>;
}

/** Someone else may save these notes meanwhile. Then both are shown, and only
 * pressing again replaces theirs. */
function Notes({ booking, slug, onChanged, reload }: { booking: CalendarBooking; slug: string; onChanged: (booking: CalendarBooking) => void; reload: () => Promise<void> }) {
  const [typed, setTyped] = useState<{ text: string; from: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const notes = typed?.text ?? booking.notes;
  const theirs = typed !== null && typed.from !== booking.notes;
  return <form className="space-y-2" onSubmit={async event => {
    event.preventDefault(); setBusy(true); setFailure(null);
    try { onChanged(await apiPatch<CalendarBooking>(`/clubs/${slug}/manage/bookings/${booking.id}`, { notes, notesWere: booking.notes })); setTyped(null); toast.success('Notes saved'); }
    catch (cause) { setFailure(errorMessage(cause)); await reload(); } finally { setBusy(false); }
  }}>
    <Field label="Notes for your team" hint="Players never see this."><textarea rows={2} maxLength={2000} value={notes} onChange={event => setTyped({ text: event.target.value, from: typed?.from ?? booking.notes })} /></Field>
    {theirs ? <Notice tone="danger" title="Someone else changed these notes">{booking.notes ? `They now say: “${booking.notes}”.` : 'They are empty now.'} Yours are not saved yet.</Notice> : failure && <Notice tone="danger">{failure}</Notice>}
    {notes !== booking.notes && <div className="flex gap-2"><Button type="submit" size="sm" variant="outline" busy={busy}>{theirs ? 'Replace with mine' : 'Save notes'}</Button>
      {theirs && <Button size="sm" variant="ghost" onClick={() => setTyped(null)}>Keep theirs</Button>}</div>}
  </form>;
}

function CoachPay({ booking, slug, onChanged }: { booking: CalendarBooking; slug: string; onChanged: (booking: CalendarBooking) => void }) {
  const [busy, setBusy] = useState(false);
  return <CheckRow label="Pay the coach for this session" hint="Off means it never shows up in coach pay." checked={booking.coachPayDue} disabled={busy} onChange={async event => {
    setBusy(true);
    try { onChanged(await apiPatch<CalendarBooking>(`/clubs/${slug}/manage/bookings/${booking.id}`, { coachPayDue: event.target.checked })); }
    catch (cause) { toast.error(errorMessage(cause)); } finally { setBusy(false); }
  }} />;
}
