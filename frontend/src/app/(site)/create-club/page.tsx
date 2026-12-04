import type { Metadata } from 'next';
import { CreateClub } from '@/components/setup/create-club';
import { RequireSignIn } from '@/components/shell/require-sign-in';

export const metadata: Metadata = { title: 'Create your club', description: 'Set up your table tennis club on Courtly.', robots: { index: false, follow: false } };
export default function Page() { return <RequireSignIn><CreateClub /></RequireSignIn>; }
