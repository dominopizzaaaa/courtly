'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { BookingBar } from './booking-bar';
import { CoachingChooser } from './coaching-chooser';
import { Missing, orMissing } from './missing';
import { TableChooser } from './table-chooser';
import { Button } from '@/components/ui/button';
import { CheckRow } from '@/components/ui/form';
import { Card, EmptyState, Loading, LoadError, Notice, PageHeader } from '@/components/ui/surface';
import { apiPost, errorCode, errorMessage, unknownWriteMessage } from '@/lib/api';
import { bookingLengths, canResize, coachingLengths, movedMinutes, moveLengths, readCoachingChoices, readTableChoices } from '@/lib/booking/choices';
import { useChoices } from '@/lib/booking/use-choices';
import { moment, moveDifference, moveProblem, sessionLength, tableText } from '@/lib/booking/words';
import type { BookingTarget, ClubSite, MoveBookingInput, MyBooking, Quote } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { cn, dateKey, duration } from '@/lib/utils';

const lengthOf = (booking: Pick<MyBooking, 'startAt' | 'endAt'>) => Math.round((Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000);

export function MoveBooking({ placeId }: { placeId: string }) {
  const booking = useApi<MyBooking | null>(`/me/bookings/${encodeURIComponent(placeId)}`, { load: orMissing });
  const club = useApi<ClubSite>(booking.data ? `/public/clubs/${booking.data.club.slug}` : null);
  const back = <Link href={`/bookings/${placeId}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={17} aria-hidden />Back to booking</Link>;
  if (booking.error && !booking.data) return <LoadError message={booking.error} retry={() => void booking.reload()} />;
  if (!booking.loading && !booking.data) return <Missing what="booking" />;
  if (club.error && !club.data) return <LoadError message={club.error} retry={() => void club.reload()} />;
  if (!booking.data || !club.data) return <Loading />;
  const mine = booking.data;
  const coached = mine.kind === 'COACHING';
  const resizable = canResize(mine, club.data);
  const how = mine.kind === 'TABLE' && mine.method === 'FREE' && mine.tables[0] ? `Pick another time for the same length. The club made this booking free, so it stays on a ${mine.tables[0].tierName} table.`
    : resizable ? `Pick another time, or make it longer or shorter${mine.method === 'BUNDLE' ? '. Your prepaid hours pay the difference' : ''}.` : 'Pick another time for the same length.';
  return <>{back}
    <PageHeader title="Move booking" description={<>Now: {[moment(mine.startAt, mine.club.timezone), sessionLength(mine.startAt, mine.endAt), tableText(mine.tables), mine.coachName].filter(Boolean).join(', ')}. {how}{coached && ' Check the new time with your coach first.'}</>} />
    {!mine.canMove || mine.kind === 'CLASS' || (coached && !mine.coaching)
      ? <EmptyState title="This booking can’t be moved">{mine.kind === 'CLASS' ? 'Cancel it and book another date instead.' : 'Ask the club if you need another time.'}</EmptyState>
      : coached ? <MoveCoaching booking={mine} club={club.data} resizable={resizable} onChanged={booking.reload} /> : <MoveTable booking={mine} club={club.data} resizable={resizable} onChanged={booking.reload} />}
  </>;
}

/** The API's quote, with `moving`, decides the price of the new time and length,
 * exactly as for a new booking. A new round asks again after a refused move. */
function useMoveQuote(club: ClubSite, booking: MyBooking, target: BookingTarget) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const turn = useRef(0);
  const key = JSON.stringify(target);
  useEffect(() => {
    const current = ++turn.current;
    apiPost<Quote>(`/clubs/${club.slug}/quote`, { moving: booking.placeId, target: JSON.parse(key) as BookingTarget })
      .then(value => { if (current === turn.current) { setQuote(value); setError(null); } }, cause => { if (current === turn.current) setError(errorMessage(cause)); });
  }, [club.slug, booking.placeId, key, round]);
  return { quote, error, again: () => { setQuote(null); setRound(value => value + 1); } };
}

function MoveTable({ booking, club, resizable, onChanged }: { booking: MyBooking; club: ClubSite; resizable: boolean; onChanged: () => Promise<void> }) {
  const [params, set] = useChoices();
  const today = dateKey(new Date(), club.timezone);
  const current = lengthOf(booking);
  const lengths = resizable ? moveLengths(bookingLengths(club.rules), current) : undefined;
  const minutes = lengths ? movedMinutes(params, lengths, current) : current;
  const choices = { ...readTableChoices(params, club, today), outletId: booking.outlet.id, minutes };
  if (!params.get('date')) { const date = dateKey(booking.startAt, club.timezone); if (date >= today) choices.date = date; }
  // Start from the same kind of table. "Any" is then something they asked for.
  const ownTierId = club.outlets.flatMap(outlet => outlet.floors).flatMap(floor => floor.tables).find(table => table.id === booking.tables[0]?.id)?.tierId ?? null;
  // A booking the club made free stays on its kind of table: the API offers and accepts nothing else.
  const fixedKind = booking.method === 'FREE' && ownTierId !== null;
  if (!params.has('tier') || fixedKind) choices.tierId = ownTierId;
  const change = (changes: Parameters<typeof set>[0]) => set('tier' in changes && !changes.tier ? { ...changes, tier: 'any' } : changes);
  return <TableChooser moving={booking.placeId} keepTableId={booking.tables[0]?.id} fixedKind={fixedKind} lengths={lengths} club={club} today={today} choices={choices} onChange={change}>{choice => choice
    ? <Review when={moment(choice.startAt, club.timezone)}><MoveTableConfirm key={`${choice.startAt}:${minutes}:${choice.table?.id ?? choices.tierId}`} booking={booking} club={club} minutes={minutes} startAt={choice.startAt} tableId={choice.table?.id ?? null} tierId={choices.tierId} onChanged={onChanged} /></Review>
    : <p className="border-t border-line py-6 text-muted">Pick a new time to see what changes.</p>}</TableChooser>;
}

function MoveTableConfirm({ booking, club, startAt, minutes, tableId, tierId, onChanged }: { booking: MyBooking; club: ClubSite; startAt: string; minutes: number; tableId: string | null; tierId: string | null; onChanged: () => Promise<void> }) {
  const { quote, error, again } = useMoveQuote(club, booking, { kind: 'TABLE', outletId: booking.outlet.id, startAt, minutes, tableId, tierId });
  if (error) return <Notice tone="warning" className="mb-6">{error}</Notice>;
  if (!quote) return <Loading label="Checking the price…" />;
  const longer = minutes !== lengthOf(booking);
  if (startAt === booking.startAt && !longer && quote.table?.id === booking.tables[0]?.id) return <p className="border-t border-line py-6 text-muted">That is the time and table you have now. Pick another.</p>;
  const tier = club.tiers.find(item => item.id === quote.table?.tierId)?.name ?? '';
  const name = quote.table ? tableText([{ ...quote.table, tierName: tier }]) : null;
  const now = booking.tables[0];
  const changed = name && now && quote.table!.id !== now.id ? `Your table changes from ${tableText([now])} to ${name}${!tableId && now.tierName === tier ? `, because ${tableText([now])} isn’t free then` : ''}.` : null;
  return <MoveSubmit booking={booking} to={[moment(startAt, club.timezone), longer && `for ${duration(minutes)}`, name].filter(Boolean).join(', ')} note={moveDifference(booking, quote.price, quote.movingBundle)} changed={changed} problem={moveProblem(booking, quote, club)}
    body={{ revision: booking.revision, startAt, tableId: quote.table?.id ?? tableId, ...(longer && { minutes }), expectedPrice: quote.price }} onChanged={onChanged} onStale={again} />;
}

function MoveCoaching({ booking, club, resizable, onChanged }: { booking: MyBooking; club: ClubSite; resizable: boolean; onChanged: () => Promise<void> }) {
  const [params, set] = useChoices();
  const today = dateKey(new Date(), club.timezone);
  const current = lengthOf(booking);
  const lengths = resizable ? moveLengths(coachingLengths(club.rules), current) : undefined;
  const minutes = lengths ? movedMinutes(params, lengths, current) : current;
  const choices = { ...readCoachingChoices(params, club, today), ...booking.coaching!, outletId: booking.outlet.id, minutes };
  if (!params.get('date')) { const date = dateKey(booking.startAt, club.timezone); if (date >= today) choices.date = date; }
  return <CoachingChooser moving={booking.placeId} lengths={lengths} club={club} today={today} choices={choices} onChange={set}>{choice => choice && (choice.startAt !== booking.startAt || minutes !== current)
    ? <Review when={moment(choice.startAt, club.timezone)}><MoveCoachingConfirm key={`${choice.startAt}:${minutes}`} booking={booking} club={club} startAt={choice.startAt} minutes={minutes} onChanged={onChanged} /></Review>
    : <p className="border-t border-line py-6 text-muted">{choice ? 'That is the time you have now. Pick another.' : 'Pick a new time.'}</p>}</CoachingChooser>;
}

function MoveCoachingConfirm({ booking, club, startAt, minutes, onChanged }: { booking: MyBooking; club: ClubSite; startAt: string; minutes: number; onChanged: () => Promise<void> }) {
  const { coachingTypeId, memberId } = booking.coaching!;
  const { quote, error, again } = useMoveQuote(club, booking, { kind: 'COACHING', memberId, outletId: booking.outlet.id, startAt, ...(coachingTypeId ? { coachingTypeId } : { minutes }) });
  if (error) return <Notice tone="warning" className="mb-6">{error}</Notice>;
  if (!quote) return <Loading label="Checking the price…" />;
  const longer = minutes !== lengthOf(booking);
  return <MoveSubmit booking={booking} to={[moment(startAt, club.timezone), longer && `for ${duration(minutes)}`, booking.coachName].filter(Boolean).join(', ')} note={moveDifference(booking, quote.price, quote.movingBundle)} problem={moveProblem(booking, quote, club)}
    agreement="I have checked with my coach and they agree to this change"
    body={{ revision: booking.revision, startAt, ...(longer && { minutes }), expectedPrice: quote.price, agreed: true }} onChanged={onChanged} onStale={again} />;
}

/**
 * On a phone, what a new time changes and the Move button sit below the day's
 * times and every table, so picking a time seemed to do nothing. A bar at the
 * bottom says what is picked and leads down to it; it steps aside once that
 * part is on screen, keeping its space so nothing jumps.
 */
function Review({ when, children }: { when: string; children: ReactNode }) {
  const card = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!card.current || typeof IntersectionObserver === 'undefined') return;
    // The bar itself covers the bottom of the screen, so that part doesn't count.
    const watch = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), { rootMargin: '0px 0px -160px 0px' });
    watch.observe(card.current);
    return () => watch.disconnect();
  }, []);
  function review() {
    card.current?.scrollIntoView({ block: 'center' });
    card.current?.querySelector<HTMLElement>('h2, [role=status]')?.focus({ preventScroll: true });
  }
  return <>
    <div ref={card} className="scroll-mt-24">{children}</div>
    <BookingBar title={`New time: ${when}`} detail="See what changes, then move it." href={null} empty="" action="Review" onAction={review}
      className={cn('md:hidden', inView && 'invisible')} />
  </>;
}

function MoveSubmit({ booking, to, note, changed = null, problem = null, agreement, body, onStale, onChanged }: {
  booking: MyBooking; to: string; note: string; /** Another table than they have now. */ changed?: string | null; /** Why this can't be done, known before asking. */ problem?: string | null;
  /** What the player ticks first, for a 1-1. */ agreement?: string; body: MoveBookingInput; onStale: () => void; onChanged: () => Promise<void>;
}) {
  const router = useRouter();
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function move() {
    setBusy(true); setError(null);
    try {
      const moved = await apiPost<MyBooking>(`/me/bookings/${encodeURIComponent(booking.placeId)}/move`, body);
      toast.success(moved.moveToStartAt ? 'Request sent to the coach' : 'Booking moved');
      void refresh(); router.push(`/bookings/${booking.placeId}`);
    } catch (cause) {
      setError(errorMessage(cause));
      const code = errorCode(cause);
      if (code === 'QUOTE_CHANGED') { toast.error('The price changed. Check it and try again.'); onStale(); }
      // Ask again, so the page says what the balance is now.
      if (code === 'NOT_ENOUGH_CREDITS' || code === 'NOT_ENOUGH_HOURS') onStale();
      if (code === 'CHANGED_SINCE') await onChanged();
      setBusy(false);
    }
  }
  return <Card className="mb-6 border-brand"><h2 tabIndex={-1} className="text-lg font-semibold tracking-tight outline-none">New time: {to}</h2>{changed && <p className="mt-1 font-semibold">{changed}</p>}{problem ? <Notice tone="warning" className="mt-3">{problem}</Notice> : <p className="mt-1 text-muted">{note}</p>}
    {agreement && !problem && <div className="mt-4"><CheckRow name="agreed" checked={agreed} onChange={event => setAgreed(event.target.checked)} required label={agreement} hint="Your booking moves straight away." /></div>}
    {error && <Notice tone="danger" className="mt-4">{error === unknownWriteMessage ? <>We lost the connection, so we don’t know if it moved. <Link href={`/bookings/${booking.placeId}`} className="font-semibold underline underline-offset-4">Look at your booking</Link> before you try again.</> : error}</Notice>}
    <Button size="lg" className="mt-5 w-full sm:w-auto" busy={busy} disabled={problem !== null || (agreement !== undefined && !agreed)} onClick={() => void move()}>Move booking</Button></Card>;
}
