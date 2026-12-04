import type { Metadata } from 'next';
import { TodayPage } from '@/components/calendar/today-page';

export const metadata: Metadata = { title: 'Today' };

export default function Page() {
  return <TodayPage />;
}
