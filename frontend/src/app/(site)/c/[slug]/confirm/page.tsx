import type { Metadata } from 'next';
import { ConfirmBooking } from '@/components/booking/confirm-booking';
import { loadClubSite } from '@/lib/club-site';

export const metadata: Metadata = { title: 'Check and book', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <ConfirmBooking club={await loadClubSite((await params).slug)} />;
}
