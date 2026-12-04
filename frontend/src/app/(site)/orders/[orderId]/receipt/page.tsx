import type { Metadata } from 'next';
import { ReceiptPage } from '@/components/money/receipt-page';
import { RequireSignIn } from '@/components/shell/require-sign-in';

export const metadata: Metadata = { title: 'Receipt', robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  return <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6"><RequireSignIn><ReceiptPage orderId={orderId} /></RequireSignIn></main>;
}
