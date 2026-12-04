import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MyBookings } from '@/components/booking/my-bookings';
import { RequireSignIn } from '@/components/shell/require-sign-in';
import { Loading, PageHeader } from '@/components/ui/surface';

export const metadata: Metadata = { title: 'My bookings', robots: { index: false, follow: false } };

export default function Page() {
  return <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6"><PageHeader title="My bookings" /><RequireSignIn><Suspense fallback={<Loading />}><MyBookings /></Suspense></RequireSignIn></main>;
}
