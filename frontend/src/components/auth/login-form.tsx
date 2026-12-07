'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { AuthShell, textLink } from './auth-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { isMfaRequired, loginAccount } from '@/lib/account-api';
import { authDestination, signInHref, signInReturnPath, storeMfaLoginChallenge } from '@/lib/account-security';
import { errorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';

/** Where sign-up and sign-in send someone who is already in. */
export function useLeaveWhenSignedIn(next: string | null, busy: boolean) {
  const { me } = useSession();
  const router = useRouter();
  useEffect(() => { if (me && !busy) router.replace(authDestination(next)); }, [me, busy, next, router]);
}

export function LoginForm() {
  const { setMe } = useSession();
  const router = useRouter();
  const next = signInReturnPath(useSearchParams().get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLeaveWhenSignedIn(next, busy);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const result = await loginAccount({ email: email.trim(), password });
      if (isMfaRequired(result)) { storeMfaLoginChallenge(result, next); router.push('/auth/mfa'); return; }
      setMe(result); router.replace(authDestination(next));
    } catch (cause) { setError(errorMessage(cause)); setBusy(false); }
  }
  return <AuthShell title="Sign in" description={next?.includes('/confirm?') ? 'Your booking is waiting for you on the next page.' : undefined}>
    <form onSubmit={event => void submit(event)} className="space-y-5">
      <Field label="Email"><input type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></Field>
      <Field label="Password"><input type="password" autoComplete="current-password" required minLength={8} maxLength={72} value={password} onChange={event => setPassword(event.target.value)} /></Field>
      {error && <Notice tone="danger">{error}</Notice>}
      <Button type="submit" size="lg" className="w-full" busy={busy}>Sign in</Button>
    </form>
    <div className="mt-6 space-y-2 text-sm"><p><Link href={signInHref(next, '/forgot-password')} className={`${textLink} tap`}>Forgot your password?</Link></p>
      <p className="text-muted">New to Courtly? <Link href={signInHref(next, '/signup')} className={`${textLink} text-ink`}>Create an account</Link></p></div>
  </AuthShell>;
}
