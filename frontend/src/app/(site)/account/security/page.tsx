import type { Metadata } from 'next';
import { SecurityCenter } from '@/components/account-security/security-center';
import { RequireSignIn } from '@/components/shell/require-sign-in';

export const metadata: Metadata = { title: 'Security', description: 'Sign-in security and devices.', robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function Page() { return <RequireSignIn><SecurityCenter /></RequireSignIn>; }
