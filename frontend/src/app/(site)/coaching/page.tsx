import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CoachingPage } from '@/components/coaching/coaching-page';
import { RequireSignIn } from '@/components/shell/require-sign-in';
import { Loading } from '@/components/ui/surface';

export const metadata: Metadata = { title: 'Coaching', robots: { index: false, follow: false } };

export default function Page() {
  return <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><RequireSignIn><Suspense fallback={<Loading />}><CoachingPage /></Suspense></RequireSignIn></main>;
}
