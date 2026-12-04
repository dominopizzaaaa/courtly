import type { Metadata } from 'next';
import { ClassTimetable } from '@/components/booking/class-timetable';
import { Bookable } from '@/components/club/bookable';
import { PageHeader } from '@/components/ui/surface';
import { clubOffers } from '@/lib/club-page';
import { loadClubSite } from '@/lib/club-site';
import { dateKey } from '@/lib/utils';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const club = await loadClubSite((await params).slug);
  return { title: 'Classes', description: `Table tennis class dates, levels and prices at ${club.name}.`, alternates: { canonical: `/c/${club.slug}/classes` } };
}

export default async function Page({ params }: Props) {
  const club = await loadClubSite((await params).slug);
  return <>
    <PageHeader title="Classes" description="Every date you can join. Book one at a time." />
    <Bookable club={club} offered={clubOffers(club).classes} use="CLASS"><ClassTimetable club={club} today={dateKey(new Date(), club.timezone)} /></Bookable>
  </>;
}
