'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, CalendarPlus, CheckCircle2, Hourglass, MapPin, MessageCircle, MoveRight } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Missing, orMissing } from './missing';
import { Badge, Card, Loading, LoadError, Notice } from '@/components/ui/surface';
import { api, apiPost, errorCode, errorMessage } from '@/lib/api';
import { bookingCalendarFile } from '@/lib/booking/calendar-file';
import { bookAgainHref, bookingStatus, cancellationInput, cancelOutcome, freeCancelText, holdEnded, moment, paidText, sessionLength, tableText, timeLeft } from '@/lib/booking/words';
import { directionsUrl, whatsappUrl } from '@/lib/club-page';
import type { MyBooking } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { useNow } from '@/lib/use-now';
import { money, shortDate, timeRange } from '@/lib/utils';

/** One booking: the result page right after booking, and everything about it later. */
export function BookingDetail({ placeId }: { placeId: string }) {
  const { data: booking, error, loading, reload, setData } = useApi<MyBooking | null>(`/me/bookings/${encodeURIComponent(placeId)}`, { load: orMissing });
  const fresh = useSearchParams().get('new') === '1';
  if (loading) return <Loading label="Loading your booking…" />;
  if (!booking) return error ? <LoadError message={error} retry={() => void reload()} /> : <Missing what="booking" />;
  return <Detail booking={booking} fresh={fresh} onChange={setData} />;
}

function Detail({ booking, fresh, onChange }: { booking: MyBooking; fresh: boolean; onChange: (booking: MyBooking) => void }) {
  const [cancelling, setCancelling] = useState(false);
  const now = useNow(booking.holdExpiresAt ? 1000 : 60_000);
  const zone = booking.club.timezone;
  const status = bookingStatus(booking, now ?? undefined);
  const over = Date.parse(booking.endAt) <= (now ?? 0);
  const ended = holdEnded(booking, now ?? 0);
  const active = booking.status !== 'CANCELLED' && !over && !ended;
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that cancelled it is gone, and the answer is at the top.
  const wasActive = useRef(booking.status !== 'CANCELLED');
  useEffect(() => {
    if (booking.status !== 'CANCELLED' || !wasActive.current) return;
    wasActive.current = false;
    // After the dialog has closed and put the focus back.
    const timer = setTimeout(() => { heading.current?.focus({ preventScroll: true }); window.scrollTo({ top: 0 }); }, 50);
    return () => clearTimeout(timer);
  }, [booking.status]);
  const whatsapp = whatsappUrl(booking.club.whatsapp, `Hi, about my booking on ${moment(booking.startAt, zone)}: `);

  function addToCalendar() {
    const url = URL.createObjectURL(new Blob([bookingCalendarFile(booking, window.location.origin)], { type: 'text/calendar;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'courtly-booking.ics'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return <>
    <Link href="/bookings" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={17} aria-hidden />My bookings</Link>
    {fresh && booking.status === 'CONFIRMED' && <Banner icon={<CheckCircle2 size={28} aria-hidden />} title="You’re booked">See you {shortDate(booking.startAt, zone)} at {timeRange(booking.startAt, booking.endAt, zone).split(' – ')[0]}.</Banner>}
    {fresh && booking.status === 'REQUESTED' && <Banner icon={<Hourglass size={28} aria-hidden />} title="Request sent">We’ll tell you as soon as there’s an answer.</Banner>}
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2"><h1 ref={heading} tabIndex={-1} className="outline-none text-3xl font-semibold tracking-tight">{booking.kind === 'TABLE' ? tableText(booking.tables) ?? booking.title : booking.title}</h1><Badge tone={status.tone}>{status.label}</Badge></div>
    {status.detail && <p className="mt-2 max-w-2xl text-muted">{status.detail}</p>}

    {booking.status === 'AWAITING_PAYMENT' && !ended && <Notice tone="warning" className="mt-5 flex flex-wrap items-center justify-between gap-4">
      <p className="text-base font-semibold">{booking.holdExpiresAt && now !== null ? <span role="timer">{timeLeft(booking.holdExpiresAt, now)} to pay</span> : 'Pay now to keep your place'}</p>
      {booking.orderId && <Button asChild><Link href={`/orders/${booking.orderId}`}>Pay {money(booking.price)}</Link></Button>}
    </Notice>}

    <Card className="mt-6 p-0"><dl className="divide-y divide-line [&>div]:grid [&>div]:gap-x-6 [&>div]:px-5 [&>div]:py-4 sm:[&>div]:grid-cols-[8rem_1fr] [&_dt]:text-muted">
      <div><dt>When</dt><dd className="font-semibold">{shortDate(booking.startAt, zone)}, {timeRange(booking.startAt, booking.endAt, zone)}<span className="block font-normal text-muted">{sessionLength(booking.startAt, booking.endAt)}</span></dd></div>
      <div><dt>Where</dt><dd>{booking.club.live ? <Link href={`/c/${booking.club.slug}`} className="tap-around font-semibold underline underline-offset-4">{booking.club.name}</Link> : <span className="font-semibold">{booking.club.name}</span>}<span className="block">{booking.outlet.name}</span>{booking.outlet.address && <span className="block text-muted">{booking.outlet.address}</span>}</dd></div>
      {booking.kind !== 'TABLE' && booking.tables.length > 0 && <div><dt>Table</dt><dd>{tableText(booking.tables)}</dd></div>}
      {booking.coachName && <div><dt>Coach</dt><dd>{booking.coachName}</dd></div>}
      {booking.guestName && <div><dt>For</dt><dd>{booking.guestName}</dd></div>}
      <div><dt>Price</dt><dd>{paidText(booking)}</dd></div>
      {active && booking.status === 'CONFIRMED' && booking.canCancel && now !== null && <div><dt>Plans change?</dt><dd>{freeCancelText(booking.freeCancelUntil, zone, now, booking)}</dd></div>}
    </dl></Card>

    <div className="mt-5 grid gap-2.5 sm:flex sm:flex-wrap">
      {active && <><Button asChild variant="outline"><a href={directionsUrl(booking.outlet)} target="_blank" rel="noopener noreferrer"><MapPin size={18} aria-hidden />Get directions</a></Button>
        <Button variant="outline" onClick={addToCalendar}><CalendarPlus size={18} aria-hidden />Add to calendar</Button></>}
      {whatsapp && <Button asChild variant="outline"><a href={whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle size={18} aria-hidden />Message the club</a></Button>}
      {active && booking.canMove && <Button asChild variant="outline"><Link href={`/bookings/${booking.placeId}/move`}><MoveRight size={18} aria-hidden />Move</Link></Button>}
      {active && booking.canCancel && <Button variant="destructive" onClick={() => setCancelling(true)}>Cancel booking</Button>}
      {!active && booking.club.live && <Button asChild><Link href={bookAgainHref(booking.club.slug, booking.kind)}>Book again</Link></Button>}
    </div>
    <CancelDialog booking={booking} open={cancelling} onOpenChange={setCancelling} onCancelled={onChange} />
  </>;
}

const Banner = ({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) =>
  <div role="status" className="my-4 flex items-center gap-4 rounded-2xl bg-brand px-5 py-5 text-brand-ink">{icon}<div><p className="text-xl font-semibold tracking-tight">{title}</p><p>{children}</p></div></div>;

function CancelDialog({ booking, open, onOpenChange, onCancelled }: { booking: MyBooking; open: boolean; onOpenChange: (open: boolean) => void; onCancelled: (booking: MyBooking) => void }) {
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<MyBooking | null>(null);
  const [checking, setChecking] = useState(false);
  const now = useNow(open ? 1000 : 60_000);
  const path = `/me/bookings/${encodeURIComponent(booking.placeId)}`;
  useEffect(() => {
    if (!open) { setPreview(null); setError(null); return; }
    let current = true;
    setChecking(true);
    void api<MyBooking>(path).then(value => {
      if (current) { setPreview(value); onCancelled(value); }
    }, cause => { if (current) setError(errorMessage(cause)); }).finally(() => { if (current) setChecking(false); });
    return () => { current = false; };
  }, [open, path, onCancelled]);
  const checkedAt = now ?? Date.now();
  const outcome = preview ? cancelOutcome(preview, checkedAt) : null;
  async function cancel() {
    if (!preview) return;
    setBusy(true); setError(null);
    try {
      onCancelled(await apiPost<MyBooking>(`${path}/cancel`, cancellationInput(preview, checkedAt)));
      onOpenChange(false); toast.success('Booking cancelled'); void refresh();
    } catch (cause) {
      setError(errorMessage(cause));
      if (errorCode(cause) === 'CHANGED_SINCE') {
        setChecking(true);
        try { const latest = await api<MyBooking>(path); setPreview(latest); onCancelled(latest); }
        catch (readError) { setPreview(null); setError(errorMessage(readError)); }
        finally { setChecking(false); }
      }
    }
    finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={next => { if (!busy) { setError(null); onOpenChange(next); } }}><DialogContent>
    <DialogTitle className="text-xl font-semibold tracking-tight">Cancel this booking?</DialogTitle>
    <DialogDescription className="mt-2 text-muted">{moment((preview ?? booking).startAt, booking.club.timezone)} at {booking.club.name}.</DialogDescription>
    {checking ? <Loading label="Checking what comes back…" /> : outcome && <Notice tone={outcome.losesMoney ? 'warning' : 'neutral'} title="What you get back" className="mt-4">{preview?.canCancel ? outcome.text : 'This booking can no longer be cancelled.'}</Notice>}
    {error && <Notice tone="danger" className="mt-3">{error}</Notice>}
    <div className="mt-6 grid gap-2 sm:flex sm:justify-end"><Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Keep booking</Button><Button variant="destructive" busy={busy} disabled={checking || !preview?.canCancel} onClick={() => void cancel()}>Cancel booking</Button></div>
  </DialogContent></Dialog>;
}
