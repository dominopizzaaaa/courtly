import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ConfirmBooking } from '@/components/booking/confirm-booking';
import { loadClubSite } from '@/lib/club-site';

export const metadata: Metadata = { title: 'Check and book', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const club = await loadClubSite((await params).slug);
  if (club.status !== 'LIVE') notFound();
  return <ConfirmBooking club={club} />;
}
