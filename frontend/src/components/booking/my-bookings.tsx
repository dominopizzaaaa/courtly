'use client';

import Link from 'next/link';
import { BookingCard } from './booking-card';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { EmptyState, Loading, LoadError, Notice } from '@/components/ui/surface';
import { useChoices } from '@/lib/booking/use-choices';
import type { MyBooking } from '@/lib/contract';
import { usePages } from '@/lib/use-pages';

export function MyBookings() {
  const [params, set] = useChoices();
  const when = params.get('when') === 'past' ? 'past' : 'upcoming';
  const bookings = usePages<MyBooking>(`/me/bookings?when=${when}`);
  return <>
    <Segmented label="Show" className="mb-6" value={when} options={[{ value: 'upcoming', label: 'Coming up' }, { value: 'past', label: 'Past and cancelled' }]} onChange={value => set({ when: value === 'past' ? value : null })} />
    {bookings.loading ? <Loading label="Loading your bookings…" /> : !bookings.items ? <LoadError message={bookings.error ?? ''} retry={() => void bookings.reload()} />
      : !bookings.items.length ? <EmptyState title={when === 'past' ? 'Nothing past or cancelled' : 'Nothing booked'} action={<Button asChild><Link href="/clubs">Find a club</Link></Button>}>{when === 'past' ? 'Finished and cancelled bookings show here.' : 'Book a table, a class or a coach and it shows here.'}</EmptyState>
        : <><ul className="space-y-3">{bookings.items.map(booking => <li key={booking.placeId}><BookingCard booking={booking} /></li>)}</ul>
          {bookings.moreError && <Notice tone="danger" className="mt-4">{bookings.moreError}</Notice>}
          {bookings.hasMore && <Button variant="outline" className="mt-5 w-full" busy={bookings.loadingMore} onClick={() => void bookings.loadMore()}>Show more</Button>}</>}
  </>;
}
