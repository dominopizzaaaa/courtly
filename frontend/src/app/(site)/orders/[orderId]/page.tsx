import type { Metadata } from 'next';
import { Suspense } from 'react';
import { OrderPage } from '@/components/money/order-page';
import { RequireSignIn } from '@/components/shell/require-sign-in';
import { Loading } from '@/components/ui/surface';

export const metadata: Metadata = { title: 'Payment', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  return <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6"><RequireSignIn><Suspense fallback={<Loading />}><OrderPage orderId={orderId} /></Suspense></RequireSignIn></main>;
}
