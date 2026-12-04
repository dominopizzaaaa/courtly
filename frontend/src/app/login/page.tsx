import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth-form';

export const metadata: Metadata = {
  title: 'Sign in', description: 'Sign in to Courtly as a club, coach, player or parent.', alternates: { canonical: '/login' },
};

export default function LoginPage() {
  return <AuthForm mode="login" />;
}
