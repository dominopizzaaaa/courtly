'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AuthShell, textLink } from '@/components/auth/auth-shell';
import { Button } from '@/components/ui/button';
import { Loading, Notice } from '@/components/ui/surface';
import { ApiError, errorCode, errorMessage } from '@/lib/api';
import { signInHref } from '@/lib/account-security';
import { resendAccountEmailVerification, verifyAccountEmail } from '@/lib/account-api';
import { clubWaitsForEmail, consumeWindowVerificationToken, releaseWindowVerificationToken } from '@/lib/email-verification';
import { COURTLY_CONTACT_EMAIL } from '@/lib/policies';
import { useSession } from '@/lib/session';

function verificationError(cause: unknown) {
  if (errorCode(cause) === 'EMAIL_VERIFICATION_EXPIRED') return 'This link has expired or was already used.';
  if (errorCode(cause) === 'EMAIL_VERIFICATION_NOT_FOUND' || (cause instanceof ApiError && cause.status === 404)) return 'This link doesn’t work any more.';
  return errorMessage(cause);
}

export function EmailVerificationPage() {
  const { me, refresh } = useSession();
  const attempted = useRef(false);
  const [token, setToken] = useState('');
  const [state, setState] = useState<'loading' | 'verified' | 'failed'>('loading');
  const [forClub, setForClub] = useState(false);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState('');

  const verify = useCallback(async (value: string) => {
    if (!value) { setError('This link is incomplete. Open it again from the email.'); setState('failed'); return; }
    setState('loading');
    try { await verifyAccountEmail(value); setForClub(clubWaitsForEmail()); setState('verified'); void refresh(); }
    catch (cause) { setError(verificationError(cause)); setState('failed'); }
  }, [refresh]);
  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    const value = consumeWindowVerificationToken();
    releaseWindowVerificationToken(value);
    setToken(value); void verify(value);
  }, [verify]);
  async function resend() {
    setSending(true); setSent('');
    try { setSent((await resendAccountEmailVerification()).alreadyVerified ? 'Your email is already confirmed.' : 'Sent. Open the newest email.'); }
    catch (cause) { setSent(cause instanceof ApiError && cause.status === 401 ? 'Sign in first, then ask for a new link.' : verificationError(cause)); }
    finally { setSending(false); }
  }
  // Opening the link a second time fails, but there is nothing left to do.
  const confirmed = state === 'verified' || (state === 'failed' && me?.user.emailVerified);
  if (confirmed && forClub) return <AuthShell title="Your email is confirmed" description="Now you can create your club."><div className="grid gap-2">
    <Button asChild size="lg" className="w-full"><Link href={me ? '/create-club' : signInHref('/create-club')}>{me ? 'Create your club' : 'Sign in to create your club'}</Link></Button>
    {me && <Button asChild size="lg" variant="outline" className="w-full"><Link href="/">Not now</Link></Button>}</div></AuthShell>;
  if (confirmed) return <AuthShell title="Your email is confirmed" description="Thanks. That’s all we needed."><Button asChild size="lg" className="w-full"><Link href={me ? '/' : '/login'}>{me ? 'Go to Courtly' : 'Sign in'}</Link></Button></AuthShell>;
  if (state === 'loading') return <AuthShell title="Confirming your email"><Loading label="One moment…" /></AuthShell>;
  return <AuthShell title="That link didn’t work">
    <Notice tone="danger">{error}</Notice>
    <div className="mt-5 grid gap-2"><Button size="lg" busy={sending} onClick={() => void resend()}>Send a new link</Button>{token && <Button size="lg" variant="outline" onClick={() => void verify(token)}>Try this one again</Button>}</div>
    <p role="status" className={sent ? 'mt-4 font-semibold' : 'sr-only'}>{sent}</p>
    <p className="mt-5 text-sm text-muted">Still stuck? Email <a className={textLink} href={`mailto:${COURTLY_CONTACT_EMAIL}`}>{COURTLY_CONTACT_EMAIL}</a>. Don’t forward the link.</p>
  </AuthShell>;
}
