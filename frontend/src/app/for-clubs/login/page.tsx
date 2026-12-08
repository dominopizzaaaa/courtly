import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ClubAuthShell } from '@/components/club-auth/club-auth-shell';
import { ClubLogin } from '@/components/club-auth/club-login';

export const metadata: Metadata = { title: 'Club sign in', description: 'Sign in to run your table tennis club on Courtly: calendar, tables, players and money.' };

export default function Page() {
  return <Suspense fallback={<ClubAuthShell title="Sign in to your club" />}><ClubLogin /></Suspense>;
}
