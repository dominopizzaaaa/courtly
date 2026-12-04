import type { Metadata } from 'next';
import Link from 'next/link';
import { ClassRates, CoachingRates, TableRates } from '@/components/club/rates';
import { PricingList } from '@/components/money/pricing-list';
import { EmptyState, PageHeader } from '@/components/ui/surface';
import { clubOffers } from '@/lib/club-page';
import { loadClubSite } from '@/lib/club-site';
import { POLICY_PATHS } from '@/lib/policies';

type Props = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const club = await loadClubSite((await params).slug);
  return { title: 'Prices', description: `Table prices, packages and memberships at ${club.name}.`, alternates: { canonical: `/c/${club.slug}/pricing` } };
}

export default async function PricingPage({ params }: Props) {
  const club = await loadClubSite((await params).slug);
  const offers = clubOffers(club);
  const sells = club.packages.length > 0 || club.passPlans.length > 0;
  if (!offers.pricing && !offers.classes && !offers.coaching) return <EmptyState title="No prices yet">Ask the club what it costs to play.</EmptyState>;
  return <>
    <PageHeader title="Prices" description={sells ? 'Pay each time, or buy a package or membership and pay less.' : 'Pay each time you play.'} />
    {sells && <><PricingList club={club} /><p className="mt-5 max-w-2xl text-sm text-muted">One credit pays for S$1 of these prices, only at {club.name}. Credits can’t be turned back into money. <Link href={POLICY_PATHS.packageTerms} className="underline underline-offset-4">Read the terms</Link>.</p></>}
    {offers.tables && <section className="mt-12"><h2 className="mb-4 text-xl font-semibold tracking-tight">Tables</h2><TableRates club={club} /></section>}
    {offers.classes && <section className="mt-12"><h2 className="mb-4 text-xl font-semibold tracking-tight">Classes</h2><ClassRates club={club} /></section>}
    {offers.coaching && <section className="mt-12"><h2 className="mb-4 text-xl font-semibold tracking-tight">1-1 coaching</h2><CoachingRates club={club} /></section>}
  </>;
}
