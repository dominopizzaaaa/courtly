import type { Metadata } from 'next';
import { PlayerPage } from '@/components/manage-money/player-page';

export const metadata: Metadata = { title: 'Player' };

export default async function Page({ params }: { params: Promise<{ userId: string }> }) {
  return <PlayerPage userId={(await params).userId} />;
}
