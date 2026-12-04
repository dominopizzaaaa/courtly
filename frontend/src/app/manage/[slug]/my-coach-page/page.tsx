import type { Metadata } from 'next';
import { MyCoachPageForm } from '@/components/setup/team/my-coach-page';

export const metadata: Metadata = { title: 'My coach page' };

export default function Page() {
  return <MyCoachPageForm />;
}
