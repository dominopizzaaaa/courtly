import type { Metadata } from 'next';
import { SalesPage } from '@/components/manage-money/sales-page';

export const metadata: Metadata = { title: 'Sales' };

export default function Page() {
  return <SalesPage />;
}
