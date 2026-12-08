import type { Metadata } from 'next';
import { BookCoaching } from '@/components/booking/book-coaching';
import { PrepaidCoachingHours } from '@/components/booking/prepaid-coaching-hours';
import { Bookable } from '@/components/club/bookable';
import { PageHeader } from '@/components/ui/surface';
import { clubOffers } from '@/lib/club-page';
import { loadClubSite } from '@/lib/club-site';
import { dateKey } from '@/lib/utils';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const club = await loadClubSite((await params).slug);
  return { title: '1-1 coaching', description: `Book a 1-1 table tennis coaching session at ${club.name}.`, alternates: { canonical: `/c/${club.slug}/coaching` } };
}

export default async function Page({ params }: Props) {
  const club = await loadClubSite((await params).slug);
  return <>
    <PageHeader title="1-1 coaching" description="One coach and you, table included. Agree the time with your coach, then book it here." />
    {club.status === 'LIVE' && !!club.coachingHourOffers?.length && <PrepaidCoachingHours club={club} />}
    <Bookable club={club} offered={clubOffers(club).coaching} use="COACHING"><BookCoaching club={club} today={dateKey(new Date(), club.timezone)} /></Bookable>
  </>;
}
