import type { Metadata } from 'next';
import { AuthForm } from '@/components/auth-form';

export const metadata: Metadata = {
  title: 'Create an account', description: 'Create a Courtly account for your club, your coaching, or your own and your family’s classes.', alternates: { canonical: '/signup' },
};

export default function SignupPage() {
  return <AuthForm mode="signup" />;
}
