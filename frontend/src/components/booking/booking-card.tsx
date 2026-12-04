import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { Badge } from '@/components/ui/surface';
import { bookingStatus, tableText } from '@/lib/booking/words';
import type { MyBooking } from '@/lib/contract';
import { dateKey, shortDate, shortDateKey, timeRange } from '@/lib/utils';

/** One booking in a list. The whole row opens it. */
export function BookingCard({ booking }: { booking: MyBooking }) {
  const zone = booking.club.timezone;
  const status = bookingStatus(booking);
  const [weekday, rest] = shortDateKey(dateKey(booking.startAt, zone)).split(', ') as [string, string];
  return <Link href={`/bookings/${booking.placeId}`} className="flex items-center gap-4 rounded-2xl border border-line bg-surface p-4 transition-colors hover:border-brand sm:gap-5">
    <span aria-hidden className="grid h-16 w-14 shrink-0 place-content-center rounded-xl bg-sunken text-center text-xs font-medium text-muted"><span>{weekday}</span><span className="text-xl font-semibold leading-tight text-ink">{rest.split(' ')[0]}</span><span>{rest.split(' ')[1]}</span></span>
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1"><span className="font-semibold">{booking.kind === 'TABLE' ? tableText(booking.tables) ?? booking.title : booking.title}</span>{status.label !== 'Booked' && <Badge tone={status.tone}>{status.label}</Badge>}</span>
      <span className="mt-0.5 block"><span className="sr-only">{shortDate(booking.startAt, zone)}, </span>{timeRange(booking.startAt, booking.endAt, zone)}</span>
      <span className="block text-sm text-muted">{[booking.club.name, booking.coachName && `with ${booking.coachName}`, booking.guestName && `for ${booking.guestName}`].filter(Boolean).join(' · ')}</span>
    </span><ChevronRight size={20} aria-hidden className="shrink-0 text-muted" />
  </Link>;
}
