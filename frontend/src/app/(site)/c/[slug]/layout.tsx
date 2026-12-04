import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ClubHeader } from '@/components/club/club-header';
import { Notice } from '@/components/ui/surface';
import { brandStyle } from '@/lib/brand';
import { clubOffers, whatsappUrl } from '@/lib/club-page';
import { loadClubSite } from '@/lib/club-site';

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const club = await loadClubSite((await params).slug);
  const description = club.tagline || club.description.slice(0, 160) || `Book tables, classes and coaching at ${club.name}.`;
  return {
    title: { default: `${club.name}: book table tennis`, template: `%s, ${club.name} | Courtly` }, description,
    openGraph: { type: 'website', siteName: 'Courtly', locale: 'en_SG', description, images: [club.coverUrl ?? club.logoUrl ?? '/opengraph-image.png'] },
    ...(club.status !== 'LIVE' && { robots: { index: false, follow: false } }),
  };
}

// No loading.tsx here on purpose: an unknown club must answer a real 404, and a
// response that has started streaming can no longer change its status.
export default async function ClubLayout({ children, params }: Props & { children: ReactNode }) {
  const club = await loadClubSite((await params).slug);
  const offers = clubOffers(club);
  const links = [
    { path: '', short: 'Home', label: 'Home' },
    ...(offers.pricing ? [{ path: '/pricing', short: 'Pricing', label: 'Pricing' }] : []),
    ...(offers.tables ? [{ path: '/tables', short: 'Tables', label: 'Book a table' }] : []),
    ...(offers.classes ? [{ path: '/classes', short: 'Classes', label: 'Classes' }] : []),
    ...(offers.coaching ? [{ path: '/coaching', short: '1-1', label: '1-1 coaching' }] : []),
  ];
  return <div style={brandStyle(club.brandColor)}>
    {club.status !== 'LIVE' && <div className="mx-auto max-w-6xl px-4 py-3 sm:px-6"><Notice tone="warning" title="Only your team can see this page">Players will find it here once your club is live. <Link href={`/manage/${club.slug}`} className="font-semibold underline">Back to your club’s tools</Link></Notice></div>}
    <ClubHeader club={{ slug: club.slug, name: club.name, tagline: club.tagline, logoUrl: club.logoUrl }} links={links} whatsapp={whatsappUrl(club.whatsapp)} />
    <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6 sm:py-10">{children}</main>
  </div>;
}
