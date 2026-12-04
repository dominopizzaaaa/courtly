import type { Metadata } from 'next';
import { PlayersPage } from '@/components/manage-money/players-page';

export const metadata: Metadata = { title: 'Players' };

export default function Page() {
  return <PlayersPage />;
}
