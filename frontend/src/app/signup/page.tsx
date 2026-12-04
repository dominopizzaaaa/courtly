import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/auth-shell';
import { SignupForm } from '@/components/auth/signup-form';

export const metadata: Metadata = { title: 'Create an account', description: 'One Courtly account books at every table tennis club here.' };

export default function Page() {
  return <Suspense fallback={<AuthShell title="Create your account" />}><SignupForm /></Suspense>;
}
