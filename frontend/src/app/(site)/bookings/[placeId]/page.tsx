import type { Metadata } from 'next';
import { BookingDetail } from '@/components/booking/booking-detail';
import { RequireSignIn } from '@/components/shell/require-sign-in';

export const metadata: Metadata = { title: 'Your booking', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ placeId: string }> }) {
  const { placeId } = await params;
  return <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-8"><RequireSignIn><BookingDetail placeId={placeId} /></RequireSignIn></main>;
}
