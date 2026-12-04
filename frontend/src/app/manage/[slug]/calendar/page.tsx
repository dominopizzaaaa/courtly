import type { Metadata } from 'next';
import { Suspense } from 'react';
import { CalendarPage } from '@/components/calendar/calendar-page';
import { Loading } from '@/components/ui/surface';

export const metadata: Metadata = { title: 'Calendar' };

export default function Page() {
  return <Suspense fallback={<Loading />}><CalendarPage /></Suspense>;
}
