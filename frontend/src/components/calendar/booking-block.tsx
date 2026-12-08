import type { HTMLAttributes } from 'react';
import type { CalendarBooking } from '@/lib/contract';
import { cn, time, timeRange } from '@/lib/utils';
import { bookingLabel, bookingNote, tableList, tableShort, waitingPlaces } from './shared';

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
    {compact ? <><span className="block text-xs">{time(booking.startAt, timezone)} · {tableShort(booking)}</span><span className="block truncate font-semibold">{bookingLabel(booking)}</span>{booking.kind === 'CLASS' && <span className="block text-xs">{bookingNote(booking)}</span>}</>
      : <><span className="w-20 shrink-0 text-sm font-semibold tabular-nums">{time(booking.startAt, timezone)}<span className="block font-normal">{time(booking.endAt, timezone)}</span></span>
        <span className="min-w-0 flex-1"><span className="block font-semibold">{bookingLabel(booking)}</span><span className="block text-sm">{[bookingNote(booking), tableList(booking)].filter(Boolean).join(' · ')}</span></span></>}
  </button>;
}

/** "9 – 10:30 am", which fits a narrow column. */
const shortRange = (booking: CalendarBooking, timezone: string) => {
  const [from, to] = [booking.startAt, booking.endAt].map(at => time(at, timezone).toLowerCase().replace(':00', ''));
  return `${from.slice(-2) === to.slice(-2) ? from.slice(0, -3) : from} – ${to}`;
};

/** A booking drawn to size on the day grid. With `drag` it can be picked up, and
 * with `resizable` its bottom edge changes its length; the booking drawer's
 * "Move or change" does the same by keyboard. `lifted` while it is being dragged. */
export function BookingBlock({ booking, timezone, top, height, onOpen, drag, resizable, lifted }: {
  booking: CalendarBooking; timezone: string; top: number; height: number; onOpen: () => void; drag?: HTMLAttributes<HTMLButtonElement>; resizable?: boolean; lifted?: boolean;
}) {
  const movable = Boolean(drag?.onPointerDown);
  return <button type="button" onClick={onOpen} aria-label={full(booking, timezone)} title={movable ? `Drag to move${resizable ? ', or drag the bottom edge to change the length' : ''}` : undefined} style={{ top: top + 1, height: height - 2 }} {...drag}
    className={cn('absolute inset-x-0.5 z-10 flex flex-col items-stretch justify-start overflow-hidden rounded-lg border-2 px-1.5 py-1 text-left text-xs leading-tight hover:brightness-[.97]', blockLook(booking), movable && 'cursor-grab touch-none select-none active:cursor-grabbing', lifted && 'opacity-40')}>
    <span className="block truncate font-semibold">{bookingLabel(booking)}</span>
    {height >= 50 && <span className="block truncate">{shortRange(booking, timezone)}</span>}
    {height >= 80 && bookingNote(booking) && <span className="line-clamp-2">{bookingNote(booking)}</span>}
    {movable && resizable && <span data-resize aria-hidden className="absolute inset-x-0 bottom-0 flex h-2.5 cursor-ns-resize items-end justify-center pb-0.5"><span className="h-0.5 w-6 rounded-full bg-current opacity-50" /></span>}
  </button>;
}

/** Where a dragged booking would land, drawn in its new place on the grid. */
export function DropGhost({ top, height, text, taken }: { top: number; height: number; text: string; taken: boolean }) {
  return <div aria-hidden style={{ top: top + 1, height: height - 2 }} className={cn('pointer-events-none absolute inset-x-0.5 z-20 overflow-hidden rounded-lg border-2 border-dashed px-1.5 py-1 text-xs font-semibold leading-tight shadow-lg',
    taken ? 'border-danger bg-danger-soft text-danger' : 'border-brand bg-surface text-ink')}>{text}</div>;
}
