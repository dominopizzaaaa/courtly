import type { CalendarBooking } from '@/lib/contract';
import { cn, time, timeRange } from '@/lib/utils';
import { bookingLabel, bookingNote, tableList, waitingPlaces } from './shared';

/** How each kind looks on every calendar: classes are solid, 1-1 outlined,
 * tables tinted, anything waiting amber, blocks and hidden ones grey. */
export const blockLook = (booking: CalendarBooking) => booking.detailsHidden || booking.cancelled || booking.kind === 'BLOCK' ? 'border-line bg-sunken text-muted'
  : waitingPlaces(booking).length || booking.places.some(place => place.status === 'AWAITING_PAYMENT') ? 'border-warning bg-warning-soft text-ink'
    : booking.kind === 'CLASS' ? 'border-brand bg-brand text-brand-ink' : booking.kind === 'COACHING' ? 'border-brand bg-surface text-ink' : 'border-brand/20 bg-brand-soft text-ink';
export const lookKey: Array<{ label: string; look: string }> = [
  { label: 'Table', look: 'border-brand/20 bg-brand-soft' }, { label: 'Class', look: 'border-brand bg-brand' }, { label: '1-1', look: 'border-brand bg-surface' },
  { label: 'Waiting', look: 'border-warning bg-warning-soft' }, { label: 'Blocked', look: 'border-line bg-sunken' },
];
const full = (booking: CalendarBooking, timezone: string) => [bookingLabel(booking), bookingNote(booking), tableList(booking), timeRange(booking.startAt, booking.endAt, timezone), waitingPlaces(booking).length ? 'waiting for an answer' : ''].filter(Boolean).join(', ');

/** A booking in a list: the phone agenda, the week and Today. */
export function BookingRow({ booking, timezone, onOpen, compact }: { booking: CalendarBooking; timezone: string; onOpen: () => void; compact?: boolean }) {
  return <button type="button" onClick={onOpen} aria-label={full(booking, timezone)} className={cn('w-full rounded-xl border text-left hover:brightness-[.97]', compact ? 'px-2.5 py-2 text-sm' : 'flex items-center gap-4 px-4 py-3', blockLook(booking))}>
    {compact ? <><span className="block text-xs">{time(booking.startAt, timezone)} · {tableList(booking)}</span><span className="block truncate font-semibold">{bookingLabel(booking)}</span>{booking.kind === 'CLASS' && <span className="block text-xs">{bookingNote(booking)}</span>}</>
      : <><span className="w-20 shrink-0 text-sm font-semibold tabular-nums">{time(booking.startAt, timezone)}<span className="block font-normal">{time(booking.endAt, timezone)}</span></span>
        <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{bookingLabel(booking)}</span><span className="block truncate text-sm">{[bookingNote(booking), tableList(booking)].filter(Boolean).join(' · ')}</span></span></>}
  </button>;
}

/** "9 – 10:30 am", which fits a narrow column. */
const shortRange = (booking: CalendarBooking, timezone: string) => {
  const [from, to] = [booking.startAt, booking.endAt].map(at => time(at, timezone).toLowerCase().replace(':00', ''));
  return `${from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from} – ${to}`;
};

/** A booking drawn to size on the day grid. */
export function BookingBlock({ booking, timezone, top, height, onOpen }: { booking: CalendarBooking; timezone: string; top: number; height: number; onOpen: () => void }) {
  return <button type="button" onClick={onOpen} aria-label={full(booking, timezone)} style={{ top: top + 1, height: height - 2 }} className={cn('absolute inset-x-0.5 z-10 flex flex-col items-stretch justify-start overflow-hidden rounded-lg border-2 px-1.5 py-1 text-left text-xs leading-tight hover:brightness-[.97]', blockLook(booking))}>
    <span className="block truncate font-semibold">{bookingLabel(booking)}</span>
    {height >= 50 && <span className="block truncate">{shortRange(booking, timezone)}</span>}
    {height >= 80 && bookingNote(booking) && <span className="line-clamp-2">{bookingNote(booking)}</span>}
  </button>;
}
