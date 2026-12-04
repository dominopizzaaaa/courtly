import type { ReactNode } from 'react';
import { PayAtClubFirst } from './pay-at-club';
import { EmptyState } from '@/components/ui/surface';
import type { ClubSite, CreditUse } from '@/lib/contract';

/** What a booking page shows: the chooser, or why there is nothing to choose. */
export function Bookable({ club, offered, use, children }: { club: ClubSite; offered: boolean; use: CreditUse; children: ReactNode }) {
  if (!offered) return <EmptyState title="Nothing to book here yet">Ask {club.name} what’s on.</EmptyState>;
  return club.status === 'LIVE' ? <><PayAtClubFirst club={club} use={use} />{children}</> : <EmptyState title="Players will book here">This opens when the club is live. Until then, your team books in the calendar.</EmptyState>;
}
