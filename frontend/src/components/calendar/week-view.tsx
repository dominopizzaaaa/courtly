import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { BookingOptions, CalendarBooking } from '@/lib/contract';
import { cn, shortDateKey } from '@/lib/utils';
import { BookingRow } from './booking-block';
import { isOnDate } from './shared';

/** Seven days side by side, each a list in time order. With many tables a drawn
 * week would be unreadable, and the list works with the coach filter too. */
export function WeekView({ options, dates, today, bookings, onOpen, onDay, onCreate }: {
  options: BookingOptions; dates: string[]; today: string; bookings: CalendarBooking[]; onOpen: (id: string) => void; onDay: (date: string) => void; onCreate?: (date: string) => void;
}) {
  return <div className="grid grid-cols-7 divide-x divide-line overflow-hidden rounded-2xl border border-line bg-surface">{dates.map(date => {
    const day = bookings.filter(booking => isOnDate(booking, date, options.timezone));
    return <section key={date} aria-label={shortDateKey(date)} className="min-w-0">
      <div className={cn('flex items-center border-b border-line', date === today && 'bg-brand-soft')}>
        <button type="button" onClick={() => onDay(date)} className="min-h-11 min-w-0 flex-1 truncate px-2 text-left text-sm font-semibold hover:underline">{shortDateKey(date)}</button>
        {onCreate && <Button variant="ghost" size="sm" className="px-2" aria-label={`Book on ${shortDateKey(date)}`} onClick={() => onCreate(date)}><Plus size={16} aria-hidden /></Button>}</div>
      <div className="max-h-[calc(100dvh-16rem)] min-h-72 space-y-1.5 overflow-y-auto p-1.5">{day.length ? day.map(booking => <BookingRow key={booking.id} compact booking={booking} timezone={options.timezone} onOpen={() => onOpen(booking.id)} />)
        : <p className="px-1 py-3 text-sm text-muted">Nothing booked</p>}</div>
    </section>;
  })}</div>;
}

/** The phone layout of both views. */
export function Agenda({ options, dates, bookings, onOpen }: { options: BookingOptions; dates: string[]; bookings: CalendarBooking[]; onOpen: (id: string) => void }) {
  return <div className="space-y-6">{dates.map(date => {
    const day = bookings.filter(booking => isOnDate(booking, date, options.timezone));
    return <section key={date} aria-label={shortDateKey(date)}>{dates.length > 1 && <h2 className="mb-2 font-semibold">{shortDateKey(date)}</h2>}
      {day.length ? <div className="space-y-2">{day.map(booking => <BookingRow key={booking.id} booking={booking} timezone={options.timezone} onOpen={() => onOpen(booking.id)} />)}</div> : <p className="text-sm text-muted">Nothing booked.</p>}</section>;
  })}</div>;
}
