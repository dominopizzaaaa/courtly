'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useClubRole } from '@/components/shell/manage-shell';
import { EmptyState, Loading, LoadError } from '@/components/ui/surface';
import type { BookingOptions } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';

/** Loads the club's outlets, tables, classes and coaches once for a staff
 * screen, and says what to do when there is nowhere to book yet. */
export function WithOptions({ children }: { children: (options: BookingOptions) => ReactNode }) {
  const role = useClubRole();
  const { data, error, reload } = useApi<BookingOptions>(`/clubs/${role.slug}/manage/booking-options`);
  if (!data) return error ? <LoadError message={error} retry={() => void reload()} /> : <Loading />;
  if (!data.outlets.length) {
    return <EmptyState title="No tables to book yet" action={may(role, 'CATALOGUE') ? <Link className="font-semibold underline" href={`/manage/${role.slug}/tables`}>Add an outlet and its tables</Link> : undefined}>
      {may(role, 'CATALOGUE') ? 'Draw your tables first. Bookings then show up here.' : 'Ask the club owner to add an outlet and its tables.'}</EmptyState>;
  }
  return children(data);
}
