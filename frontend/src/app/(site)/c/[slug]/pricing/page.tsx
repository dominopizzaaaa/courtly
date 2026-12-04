import type { Metadata } from 'next';
import Link from 'next/link';
import { ClassRates, CoachingRates, TableRates } from '@/components/club/rates';
import { PayAtClub } from '@/components/club/pay-at-club';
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
    <PageHeader title="Prices" description={!club.onlinePayment ? 'What it costs to play here.' : sells ? 'Pay each time, or buy a package or membership and pay less.' : 'Pay each time you play.'} />
    {!club.onlinePayment && <PayAtClub club={club} use="TABLE" className="mb-10" />}
    {sells && <><PricingList club={club} /><p className="mt-5 max-w-2xl text-sm text-muted">One credit pays for S$1 of these prices, only at {club.name}. Credits can’t be turned back into money. <Link href={POLICY_PATHS.packageTerms} className="underline underline-offset-4">Read the terms</Link>.</p></>}
    {offers.tables && <section className="mt-12"><Heading title="Tables" href={`/c/${club.slug}/tables`} link="Book a table" /><TableRates club={club} /></section>}
    {offers.classes && <section className="mt-12"><Heading title="Classes" href={`/c/${club.slug}/classes`} link="See dates" /><ClassRates club={club} /></section>}
    {offers.coaching && <section className="mt-12"><Heading title="1-1 coaching" href={`/c/${club.slug}/coaching`} link="Book a 1-1" /><CoachingRates club={club} /></section>}
  </>;
}

const Heading = ({ title, href, link }: { title: string; href: string; link: string }) => <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-6">
  <h2 className="text-xl font-semibold tracking-tight">{title}</h2><Link href={href} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">{link}</Link></div>;
