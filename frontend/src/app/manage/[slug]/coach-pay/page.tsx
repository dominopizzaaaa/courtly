import type { Metadata } from 'next';
import { CoachPayPage } from '@/components/manage-money/coach-pay-page';

export const metadata: Metadata = { title: 'Coach pay' };

export default function Page() {
  return <CoachPayPage />;
}
