import type { Metadata } from 'next';
import { ClubPicker } from '@/components/shell/club-picker';

export const metadata: Metadata = { title: 'Your clubs', robots: { index: false, follow: false } };

export default function Page() {
  return <ClubPicker />;
}
