'use client';

import Link from 'next/link';
import { useClubRole } from '@/components/shell/manage-shell';
import { EmptyState } from '@/components/ui/surface';
import { may } from '@/lib/session';

/** For an outlet whose map is still empty. */
export function NoTables() {
  const role = useClubRole();
  const mayDraw = may(role, 'CATALOGUE');
  return <EmptyState title="This outlet has no tables yet" action={mayDraw && <Link className="font-semibold underline" href={`/manage/${role.slug}/tables`}>Add its tables</Link>}>
    {mayDraw ? 'Draw them on its map. Bookings then show up here.' : 'Ask the club owner to add them. Bookings then show up here.'}</EmptyState>;
}
