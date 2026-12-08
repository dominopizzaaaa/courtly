import type { Metadata } from 'next';
import { ClubSignup } from '@/components/club-auth/club-signup';

export const metadata: Metadata = { title: 'Set up your club', description: 'Put your table tennis club on Courtly: create your account and your club, add tables and prices, then publish.' };

export default function Page() { return <ClubSignup />; }
