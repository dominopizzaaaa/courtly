import type { Metadata } from 'next';
import { ClassTimetable } from '@/components/booking/class-timetable';
import { EmptyState, PageHeader } from '@/components/ui/surface';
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
    {clubOffers(club).classes ? <ClassTimetable club={club} today={dateKey(new Date(), club.timezone)} /> : <EmptyState title="Nothing to book here yet">Ask {club.name} what’s on.</EmptyState>}
  </>;
}
