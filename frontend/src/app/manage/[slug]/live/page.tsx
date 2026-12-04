import type { Metadata } from 'next';
import { LivePage } from '@/components/calendar/live-page';

export const metadata: Metadata = { title: 'Tables now' };

export default function Page() {
  return <LivePage />;
}
