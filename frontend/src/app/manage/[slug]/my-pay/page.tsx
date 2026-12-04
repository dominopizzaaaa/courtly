import type { Metadata } from 'next';
import { MyPayPage } from '@/components/manage-money/coach-pay-detail';

export const metadata: Metadata = { title: 'My pay' };

export default function Page() {
  return <MyPayPage />;
}
