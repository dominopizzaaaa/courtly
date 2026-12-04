import type { Metadata } from 'next';
import { PaymentsPage } from '@/components/manage-money/payments-page';

export const metadata: Metadata = { title: 'Online payment' };

export default function Page() {
  return <PaymentsPage />;
}
