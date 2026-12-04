import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/auth-shell';
import { LoginForm } from '@/components/auth/login-form';

export const metadata: Metadata = { title: 'Sign in', description: 'Sign in to book tables, classes and coaching.' };

export default function Page() {
  return <Suspense fallback={<AuthShell title="Sign in" />}><LoginForm /></Suspense>;
}
