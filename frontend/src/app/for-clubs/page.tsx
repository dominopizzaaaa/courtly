import type { Metadata } from 'next';
import { ForClubsPage } from '@/components/club-auth/for-clubs-page';

export const metadata: Metadata = {
  title: 'Courtly for clubs',
  description: 'Run your table tennis club on Courtly: a floor map with table prices, a live calendar, classes and 1-1 coaching, credits and memberships, coach pay. Courtly takes no fee.',
};

export default function Page() { return <ForClubsPage />; }
