import type { Metadata } from 'next';
import Link from 'next/link';
import { ClubGrid } from '@/components/home/club-card';
import { ClubSearch } from '@/components/home/club-search';
import { Button } from '@/components/ui/button';
import { EmptyState, PageHeader } from '@/components/ui/surface';
import { query } from '@/lib/api';
import { publicApi } from '@/lib/backend';
import type { ClubCard, Page as PageOf } from '@/lib/contract';

type Props = { searchParams: Promise<{ search?: string | string[]; cursor?: string | string[] }> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim().slice(0, 200) || undefined;

export const metadata: Metadata = { title: 'Table tennis clubs', description: 'Find a table tennis club and book a table, a class or a coach.', alternates: { canonical: '/clubs' } };

export default async function ClubsPage({ searchParams }: Props) {
  const params = await searchParams;
  const search = one(params.search);
  const cursor = one(params.cursor);
  const page = await publicApi<PageOf<ClubCard>>(`/clubs${query({ search, cursor })}`).catch(() => null);
  return <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
    <PageHeader title="Find a club" description="Table tennis clubs you can book on Courtly." />
    <ClubSearch value={search} />
    <section aria-label="Clubs" className="mt-8">
      {!page ? <EmptyState title="We couldn’t load the clubs" action={<Button asChild variant="outline"><a href={`/clubs${query({ search })}`}>Try again</a></Button>}>Please try again in a moment.</EmptyState>
        : page.items.length ? <><ClubGrid clubs={page.items} />{page.nextCursor && <Button asChild variant="outline" className="mt-6"><Link href={`/clubs${query({ search, cursor: page.nextCursor })}`}>More clubs</Link></Button>}</>
          : search ? <EmptyState title={`No club matches “${search}”`} action={<Button asChild variant="outline"><Link href="/clubs">See all clubs</Link></Button>}>Try a shorter name, or just the area.</EmptyState>
            : <EmptyState title="No clubs yet" action={<Button asChild><Link href="/for-clubs/signup">Create a club</Link></Button>}>Clubs show here once they take bookings on Courtly.</EmptyState>}
    </section>
  </main>;
}
