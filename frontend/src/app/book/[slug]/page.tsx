import type { Metadata, ResolvingMetadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { clubPageDescription, clubPageTitle, clubStructuredData, safeJsonLd } from '@/components/booking/club-metadata';
import { PublicBooking, PublicBookingLoading } from '@/components/public-booking';
import { lookUpClub } from './club';

type Props = { params: Promise<{ slug: string }> };

// Every visit must be able to answer 404 for a club that has just closed.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: Props, parent: ResolvingMetadata): Promise<Metadata> {
  const lookup = await lookUpClub((await params).slug);
  if (lookup.state === 'missing') return { title: 'Club not found', robots: { index: false } };
  if (lookup.state === 'unavailable') return { title: 'Book a class', description: 'Choose a class, coach and time, and book online.' };
  const title = clubPageTitle(lookup.club);
  const description = clubPageDescription(lookup.club);
  const path = `/book/${encodeURIComponent(lookup.club.business.slug)}`;
  // Declaring openGraph replaces the layout's, so its preview image is kept.
  const images = (await parent).openGraph?.images ?? [];
  return {
    // Already names Courtly, so it skips the layout's title template.
    title: { absolute: title },
    description,
    // One address per club: the booking flow keeps its choices in the query.
    alternates: { canonical: path },
    openGraph: { type: 'website', siteName: 'Courtly', title, description, url: path, images },
  };
}

export default async function BookingPage({ params }: Props) {
  const { slug } = await params;
  const lookup = await lookUpClub(slug);
  if (lookup.state === 'missing') notFound();
  return (
    <>
      {lookup.state === 'found' && (
        // A data block, not a script: browsers never run it, so the CSP is unaffected.
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(clubStructuredData(lookup.club)) }} />
      )}
      {/* The page reads its choices and "Book again" links from the query string. */}
      <Suspense fallback={<PublicBookingLoading />}>
        <PublicBooking slug={slug} />
      </Suspense>
    </>
  );
}
