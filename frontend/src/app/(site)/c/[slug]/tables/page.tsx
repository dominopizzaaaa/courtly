import type { Metadata } from 'next';
import { BookTable } from '@/components/booking/book-table';
import { EmptyState, PageHeader } from '@/components/ui/surface';
import { clubOffers } from '@/lib/club-page';
import { loadClubSite } from '@/lib/club-site';
import { dateKey } from '@/lib/utils';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const club = await loadClubSite((await params).slug);
  return { title: 'Book a table', description: `Book a table tennis table online at ${club.name}.`, alternates: { canonical: `/c/${club.slug}/tables` } };
}

export default async function Page({ params }: Props) {
  const club = await loadClubSite((await params).slug);
  return <>
    <PageHeader title="Book a table" description="Pick a time, then pick your table." />
    {clubOffers(club).tables ? <BookTable club={club} today={dateKey(new Date(), club.timezone)} /> : <EmptyState title="Nothing to book here yet">Ask {club.name} what’s on.</EmptyState>}
  </>;
}
