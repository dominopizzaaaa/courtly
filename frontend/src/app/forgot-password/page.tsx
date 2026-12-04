import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/auth-shell';
import { ForgotPasswordPage } from '@/components/account-security/public-security-pages';

export const metadata: Metadata = {
  title: 'Forgot password', description: 'Request a secure Courtly password reset.',
  robots: { index: false, follow: false }, referrer: 'no-referrer',
};

export default function Page() { return <Suspense fallback={<AuthShell title="Reset your password" home="/login" />}><ForgotPasswordPage /></Suspense>; }
