'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { CoachingChooser } from './coaching-chooser';
import { TableChooser } from './table-chooser';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Loading, LoadError, Notice, PageHeader } from '@/components/ui/surface';
import { apiPost, errorCode, errorMessage, unknownWriteMessage } from '@/lib/api';
import { readCoachingChoices, readTableChoices } from '@/lib/booking/choices';
import { useChoices } from '@/lib/booking/use-choices';
import { moment, moveDifference, moveProblem, tableText } from '@/lib/booking/words';
import type { ClubSite, MoveBookingInput, MyBooking, Quote } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { dateKey } from '@/lib/utils';

export function MoveBooking({ placeId }: { placeId: string }) {
  const booking = useApi<MyBooking>(`/me/bookings/${encodeURIComponent(placeId)}`);
  const club = useApi<ClubSite>(booking.data ? `/public/clubs/${booking.data.club.slug}` : null);
  const back = <Link href={`/bookings/${placeId}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={17} aria-hidden />Back to booking</Link>;
  if (booking.error && !booking.data) return <LoadError message={booking.error} retry={() => void booking.reload()} />;
  if (club.error && !club.data) return <LoadError message={club.error} retry={() => void club.reload()} />;
  if (!booking.data || !club.data) return <Loading />;
  const coached = booking.data.kind === 'COACHING';
  return <>{back}
    <PageHeader title={coached ? 'Ask to move' : 'Move booking'} description={<>Now: {[moment(booking.data.startAt, booking.data.club.timezone), tableText(booking.data.tables), booking.data.coachName].filter(Boolean).join(', ')}. {coached ? 'This time stays yours until the coach says yes to the new one.' : booking.data.method === 'FREE' && booking.data.tables[0] ? `Pick another time for the same length. The club made this booking free, so it stays on a ${booking.data.tables[0].tierName} table.` : 'Pick another time for the same length.'}</>} />
    {!booking.data.canMove || booking.data.kind === 'CLASS' || (coached && !booking.data.coaching)
      ? <EmptyState title="This booking can’t be moved">{booking.data.kind === 'CLASS' ? 'Cancel it and book another date instead.' : 'Ask the club if you need another time.'}</EmptyState>
      : coached ? <MoveCoaching booking={booking.data} club={club.data} onChanged={booking.reload} /> : <MoveTable booking={booking.data} club={club.data} onChanged={booking.reload} />}
  </>;
}

function MoveTable({ booking, club, onChanged }: { booking: MyBooking; club: ClubSite; onChanged: () => Promise<void> }) {
  const [params, set] = useChoices();
  const today = dateKey(new Date(), club.timezone);
  const minutes = Math.round((Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000);
  const choices = { ...readTableChoices(params, club, today), outletId: booking.outlet.id, minutes };
  if (!params.get('date')) { const date = dateKey(booking.startAt, club.timezone); if (date >= today) choices.date = date; }
  // Start from the same kind of table. "Any" is then something they asked for.
  const ownTierId = club.outlets.flatMap(outlet => outlet.floors).flatMap(floor => floor.tables).find(table => table.id === booking.tables[0]?.id)?.tierId ?? null;
  // A booking the club made free stays on its kind of table: the API offers and accepts nothing else.
  const fixedKind = booking.method === 'FREE' && ownTierId !== null;
  if (!params.has('tier') || fixedKind) choices.tierId = ownTierId;
  const change = (changes: Parameters<typeof set>[0]) => set('tier' in changes && !changes.tier ? { ...changes, tier: 'any' } : changes);
  return <TableChooser moving={booking.placeId} keepTableId={booking.tables[0]?.id} fixedKind={fixedKind} club={club} today={today} choices={choices} onChange={change}>{choice => choice
    ? <MoveTableConfirm key={`${choice.startAt}:${choice.table?.id ?? choices.tierId}`} booking={booking} club={club} minutes={minutes} startAt={choice.startAt} tableId={choice.table?.id ?? null} tierId={choices.tierId} onChanged={onChanged} />
    : <p className="border-t border-line py-6 text-muted">Pick a new time to see what changes.</p>}</TableChooser>;
}

/** The API's quote decides the price of the new time, exactly as for a new booking. */
function MoveTableConfirm({ booking, club, startAt, minutes, tableId, tierId, onChanged }: { booking: MyBooking; club: ClubSite; startAt: string; minutes: number; tableId: string | null; tierId: string | null; onChanged: () => Promise<void> }) {
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const turn = useRef(0);
  useEffect(() => {
    const current = ++turn.current;
    apiPost<Quote>(`/clubs/${club.slug}/quote`, { moving: booking.placeId, target: { kind: 'TABLE', outletId: booking.outlet.id, startAt, minutes, tableId, tierId } })
      .then(value => { if (current === turn.current) { setQuote(value); setError(null); } }, cause => { if (current === turn.current) setError(errorMessage(cause)); });
  }, [club.slug, booking.placeId, booking.outlet.id, startAt, minutes, tableId, tierId, round]);
  if (error) return <Notice tone="warning" className="mb-6">{error}</Notice>;
  if (!quote) return <Loading label="Checking the price…" />;
  if (startAt === booking.startAt && quote.table?.id === booking.tables[0]?.id) return <p className="border-t border-line py-6 text-muted">That is the time and table you have now. Pick another.</p>;
  const tier = club.tiers.find(item => item.id === quote.table?.tierId)?.name ?? '';
  const name = quote.table ? tableText([{ ...quote.table, tierName: tier }]) : null;
  const now = booking.tables[0];
  const changed = name && now && quote.table!.id !== now.id ? `Your table changes from ${tableText([now])} to ${name}${!tableId && now.tierName === tier ? `, because ${tableText([now])} isn’t free then` : ''}.` : null;
  return <MoveSubmit booking={booking} to={[moment(startAt, club.timezone), name].filter(Boolean).join(', ')} note={moveDifference(booking, quote.price)} changed={changed} problem={moveProblem(booking, quote, club)} action="Move booking"
    body={{ revision: booking.revision, startAt, tableId: quote.table?.id ?? tableId, expectedPrice: quote.price }} onChanged={onChanged} onStale={() => { setQuote(null); setRound(round + 1); }} />;
}

function MoveCoaching({ booking, club, onChanged }: { booking: MyBooking; club: ClubSite; onChanged: () => Promise<void> }) {
  const [params, set] = useChoices();
  const today = dateKey(new Date(), club.timezone);
  const minutes = Math.round((Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000);
  const choices = { ...readCoachingChoices(params, club, today), ...booking.coaching!, outletId: booking.outlet.id, minutes };
  if (!params.get('date')) { const date = dateKey(booking.startAt, club.timezone); if (date >= today) choices.date = date; }
  return <CoachingChooser moving={booking.placeId} club={club} today={today} choices={choices} onChange={set}>{choice => choice && choice.startAt !== booking.startAt
    ? <MoveSubmit key={choice.startAt} booking={booking} to={`${moment(choice.startAt, club.timezone)}, ${booking.coachName ?? ''}`} note={`${booking.coachName ?? 'The coach'} has to say yes. The price stays the same.`} action="Ask to move"
      body={{ revision: booking.revision, startAt: choice.startAt, expectedPrice: booking.price }} onChanged={onChanged} onStale={() => set({ start: null })} />
    : <p className="border-t border-line py-6 text-muted">{choice ? 'That is the time you have now. Pick another.' : 'Pick a new time to ask for.'}</p>}</CoachingChooser>;
}

function MoveSubmit({ booking, to, note, changed = null, problem = null, action, body, onStale, onChanged }: { booking: MyBooking; to: string; note: string; /** Another table than they have now. */ changed?: string | null; /** Why this can't be done, known before asking. */ problem?: string | null; action: string; body: MoveBookingInput; onStale: () => void; onChanged: () => Promise<void> }) {
  const router = useRouter();
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function move() {
    setBusy(true); setError(null);
    try {
      const moved = await apiPost<MyBooking>(`/me/bookings/${encodeURIComponent(booking.placeId)}/move`, body);
      toast.success(moved.moveToStartAt ? 'Request sent to the coach' : 'Booking moved');
      void refresh(); router.push(`/bookings/${booking.placeId}`);
    } catch (cause) {
      setError(errorMessage(cause));
      if (errorCode(cause) === 'QUOTE_CHANGED') { toast.error('The price changed. Check it and try again.'); onStale(); }
      if (errorCode(cause) === 'CHANGED_SINCE') await onChanged();
      setBusy(false);
    }
  }
  return <Card className="mb-6 border-brand"><h2 className="text-lg font-semibold tracking-tight">New time: {to}</h2>{changed && <p className="mt-1 font-semibold">{changed}</p>}{problem ? <Notice tone="warning" className="mt-3">{problem}</Notice> : <p className="mt-1 text-muted">{note}</p>}
    {error && <Notice tone="danger" className="mt-4">{error === unknownWriteMessage ? <>We lost the connection, so we don’t know if it moved. <Link href={`/bookings/${booking.placeId}`} className="font-semibold underline underline-offset-4">Look at your booking</Link> before you try again.</> : error}</Notice>}
    <Button size="lg" className="mt-5 w-full sm:w-auto" busy={busy} disabled={problem !== null} onClick={() => void move()}>{action}</Button></Card>;
}
