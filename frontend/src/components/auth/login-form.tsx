'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { AuthShell, textLink } from './auth-shell';
import { LoginFields, useLogin } from './use-login';
import { authDestination, signInHref, signInReturnPath } from '@/lib/account-security';
import { CLUB_LOGIN_PATH } from '@/lib/club-paths';
import { useSession } from '@/lib/session';

/** Where sign-up and sign-in send someone who is already in. */
export function useLeaveWhenSignedIn(next: string | null, busy: boolean) {
  const { me } = useSession();
  const router = useRouter();
  useEffect(() => { if (me && !busy) router.replace(authDestination(next)); }, [me, busy, next, router]);
}

export function LoginForm() {
  const router = useRouter();
  const next = signInReturnPath(useSearchParams().get('next'));
  const login = useLogin(next, () => { router.replace(authDestination(next)); return true; });
  useLeaveWhenSignedIn(next, login.busy);
  return <AuthShell title="Sign in" description={next?.includes('/confirm?') ? 'Your booking is waiting for you on the next page.' : undefined}>
    <LoginFields login={login} />
    <div className="mt-6 space-y-2 text-sm pointer-coarse:space-y-0"><p><Link href={signInHref(next, '/forgot-password')} className={`${textLink} tap`}>Forgot your password?</Link></p>
      <p className="text-muted">New to Courtly? <Link href={signInHref(next, '/signup')} className={`${textLink} tap text-ink`}>Create an account</Link></p>
      <p className="text-muted">Run a club? <Link href={CLUB_LOGIN_PATH} className={`${textLink} tap text-ink`}>Club sign in</Link></p></div>
  </AuthShell>;
}
