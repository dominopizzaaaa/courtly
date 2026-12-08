'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { toast } from 'sonner';
import { AuthShell, textLink } from './auth-shell';
import { useLeaveWhenSignedIn } from './login-form';
import { SignupFields, useSignup } from './use-signup';
import { isAccountEmailAvailable } from '@/lib/account-api';
import { authDestination, signInHref, signInReturnPath } from '@/lib/account-security';
import { api } from '@/lib/api';
import { CLUB_SIGNUP_PATH } from '@/lib/club-paths';
import type { InvitePreview } from '@/lib/contract';

export function SignupForm() {
  const router = useRouter();
  const next = signInReturnPath(useSearchParams().get('next'));
  const signup = useSignup((_me, values) => {
    router.replace(authDestination(next));
    const email = values.email.trim();
    void isAccountEmailAvailable().then(available => { if (available) toast.success('Your account is ready', { description: `We sent an email to ${email}. Open its link to confirm the address.` }); });
  });
  const { setValues } = signup;
  useLeaveWhenSignedIn(next, signup.busy);
  // An invitation only works for the address it was sent to, so start with it.
  const inviteToken = /^\/invite\/([\w-]+)$/u.exec(next ?? '')?.[1];
  useEffect(() => {
    if (inviteToken) api<InvitePreview>(`/public/invites/${inviteToken}`).then(invite => setValues(current => current.email ? current : { ...current, email: invite.email }), () => undefined);
  }, [inviteToken, setValues]);
  const signIn = signInHref(next);
  return <AuthShell title="Create your account" description="One account for every club on Courtly.">
    <SignupFields signup={signup} signIn={signIn} submitLabel="Create account" />
    <p className="mt-6 text-sm text-muted">Already have an account? <Link href={signIn} className={`${textLink} text-ink`}>Sign in</Link></p>
    {!inviteToken && <p className="mt-2 text-sm text-muted">Setting up a club? <Link href={CLUB_SIGNUP_PATH} className={`${textLink} tap-around text-ink`}>Start here</Link></p>}
  </AuthShell>;
}
