import type { Metadata } from 'next';
import { TeamPage } from '@/components/setup/team/team-page';

export const metadata: Metadata = { title: 'Coaches and staff' };
export default function Page() { return <TeamPage />; }
