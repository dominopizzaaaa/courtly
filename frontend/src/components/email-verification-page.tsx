'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthShell, textLink } from '@/components/auth/auth-shell';
import { Button } from '@/components/ui/button';
import { Loading, Notice } from '@/components/ui/surface';
import { ApiError, errorCode, errorMessage } from '@/lib/api';
import { signInHref } from '@/lib/account-security';
import { resendAccountEmailVerification, verifyAccountEmail } from '@/lib/account-api';
import {
  clubWaitsForEmail, consumeWindowVerificationToken, forgetLinkForSignIn, keepLinkForSignIn, releaseWindowVerificationToken, takeLinkAfterSignIn,
} from '@/lib/email-verification';
import { CLUB_LOGIN_PATH, CLUB_SIGNUP_PATH } from '@/lib/club-paths';
import { COURTLY_CONTACT_EMAIL } from '@/lib/policies';
import { useSession } from '@/lib/session';

function verificationError(cause: unknown) {
  if (errorCode(cause) === 'EMAIL_VERIFICATION_EXPIRED') return 'This link has expired or was already used.';
  if (errorCode(cause) === 'EMAIL_VERIFICATION_NOT_FOUND' || (cause instanceof ApiError && cause.status === 404)) return 'This link doesn’t work any more.';
  return errorMessage(cause);
}

const PAGE = '/account/verify-email';

export function EmailVerificationPage() {
  const { me, refresh } = useSession();
  const attempted = useRef<string | null>(null);
  // Null until the link has been read from the address, or kept from before signing in.
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'sign-in' | 'verified' | 'failed'>('loading');
  const [forClub, setForClub] = useState(false);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState('');

  const verify = useCallback(async (value: string) => {
    setState('loading');
    try { await verifyAccountEmail(value); forgetLinkForSignIn(); setForClub(clubWaitsForEmail()); setState('verified'); void refresh(); }
    catch (cause) {
      // The link proves the mailbox; the account's own session proves the rest.
      if (cause instanceof ApiError && cause.status === 401) { keepLinkForSignIn(PAGE, value); setState('sign-in'); return; }
      forgetLinkForSignIn(); setError(verificationError(cause)); setState('failed');
    }
  }, [refresh]);
  useEffect(() => {
    const value = consumeWindowVerificationToken();
    releaseWindowVerificationToken(value);
    setToken(current => current ?? (value || takeLinkAfterSignIn(PAGE)));
  }, []);
  useEffect(() => {
    if (token === null || me === undefined) return;
    if (!token) { setError('This link is incomplete. Open it again from the email.'); setState('failed'); return; }
    if (me === null) { keepLinkForSignIn(PAGE, token); setState('sign-in'); return; }
    if (attempted.current === token) return;
    attempted.current = token;
    void verify(token);
  }, [token, me, verify]);
  async function resend() {
    setSending(true); setSent('');
    try { setSent((await resendAccountEmailVerification()).alreadyVerified ? 'Your email is already confirmed.' : 'Sent. Open the newest email.'); }
    catch (cause) { setSent(cause instanceof ApiError && cause.status === 401 ? 'Sign in first, then ask for a new link.' : verificationError(cause)); }
    finally { setSending(false); }
  }
  // Opening the link a second time fails, but there is nothing left to do.
  const confirmed = state === 'verified' || (state === 'failed' && me?.user.emailVerified);
  // The club sign-up keeps what was typed in its own tab; here they finish it with one press.
  if (confirmed && forClub) return <AuthShell title="Your email is confirmed" description="Now you can finish setting up your club."><div className="grid gap-2">
    <Button asChild size="lg" className="w-full"><Link href={me ? CLUB_SIGNUP_PATH : CLUB_LOGIN_PATH}>{me ? 'Finish setting up your club' : 'Sign in to set up your club'}</Link></Button>
    {me && <Button asChild size="lg" variant="outline" className="w-full"><Link href="/">Not now</Link></Button>}</div></AuthShell>;
  if (confirmed) return <AuthShell title="Your email is confirmed" description="Thanks. That’s all we needed."><Button asChild size="lg" className="w-full"><Link href={me ? '/' : '/login'}>{me ? 'Go to Courtly' : 'Sign in'}</Link></Button></AuthShell>;
  if (state === 'sign-in') return <AuthShell title="Sign in to confirm your email" description="The link shows the email is yours. Signing in shows the account is yours too. Then we confirm it straight away.">
    <div className="grid gap-2">
      <Button asChild size="lg" className="w-full"><Link href={signInHref(PAGE)}>Sign in</Link></Button>
      <Button asChild size="lg" variant="outline" className="w-full"><Link href={signInHref(PAGE, '/forgot-password')}>Forgot your password?</Link></Button>
    </div>
    <p className="mt-5 text-sm text-muted">Didn’t make a Courtly account with this email? Someone else may have used it. Choose “Forgot your password?” to take it back: their settings are removed.</p>
  </AuthShell>;
  if (state === 'loading') return <AuthShell title="Confirming your email"><Loading label="One moment…" /></AuthShell>;
  return <AuthShell title="That link didn’t work">
    <Notice tone="danger">{error}</Notice>
    <div className="mt-5 grid gap-2"><Button size="lg" busy={sending} onClick={() => void resend()}>Send a new link</Button>{token && <Button size="lg" variant="outline" onClick={() => void verify(token)}>Try this one again</Button>}</div>
    <p role="status" className={sent ? 'mt-4 font-semibold' : 'sr-only'}>{sent}</p>
    <p className="mt-5 text-sm text-muted">Still stuck? Email <a className={`${textLink} tap-around wrap-anywhere`} href={`mailto:${COURTLY_CONTACT_EMAIL}`}>{COURTLY_CONTACT_EMAIL}</a>. Don’t forward the link.</p>
  </AuthShell>;
}
