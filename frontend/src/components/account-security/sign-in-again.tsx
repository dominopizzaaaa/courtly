'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { checkedCode, SecondStep } from './second-step';
import { textLink } from '@/components/auth/auth-shell';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { completeMfaLogin, isMfaRequired, loginAccount } from '@/lib/account-api';
import { signInHref } from '@/lib/account-security';
import type { MfaMethod } from '@/lib/account-types';
import { errorCode, errorMessage } from '@/lib/api';
import type { MfaRequired } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { registerSignInPrompt } from '@/lib/sign-in-coordinator';

/** Asks someone whose session has ended to sign in again, over the page they are
 * on. What they typed stays, and what they pressed goes on afterwards. */
export function SignInAgain() {
  const { me } = useSession();
  const [asking, setAsking] = useState(false);
  const known = Boolean(me);
  useEffect(() => known ? registerSignInPrompt(setAsking) : undefined, [known]);
  // It can't be closed by a stray tap or Escape: the page behind it needs someone signed in.
  return <Dialog open={asking && known}><DialogContent closable={false}>
    <DialogTitle className="text-xl font-semibold tracking-tight">Sign in again to go on</DialogTitle>
    <DialogDescription className="mt-2 text-muted">You’ve been signed out, for example because you were away for 12 hours. What you typed on this page is still here.</DialogDescription>
    {me && <SignInAgainForm email={me.user.email} />}
  </DialogContent></Dialog>;
}

function SignInAgainForm({ email: known }: { email: string }) {
  const { setMe } = useSession();
  const [email, setEmail] = useState(known);
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<MfaRequired | null>(null);
  const [method, setMethod] = useState<MfaMethod>('TOTP');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const step = checkedCode(method, code);
    if (challenge && step.error) { setError(step.error); return; }
    if (!challenge && (!email.trim() || !password)) { setError('Type your email and password.'); return; }
    setBusy(true); setError(null);
    try {
      const result = challenge ? await completeMfaLogin(challenge.challengeId, method, step.code) : await loginAccount({ email: email.trim(), password });
      if (!isMfaRequired(result)) { setMe(result); return; }
      setChallenge(result); setMethod(result.methods[0] ?? 'TOTP'); setCode('');
    } catch (cause) {
      if (errorCode(cause) === 'MFA_CHALLENGE_INVALID') { setChallenge(null); setPassword(''); }
      setError(errorMessage(cause));
    }
    setBusy(false);
  }
  return <form className="mt-5 space-y-4" onSubmit={event => void submit(event)} noValidate>
    {challenge ? <SecondStep autoFocus methods={challenge.methods} method={method} code={code} disabled={busy} onMethod={value => { setMethod(value); setCode(''); setError(null); }} onCode={value => { setCode(value); setError(null); }} />
      : <><Field label="Email"><input type="email" autoComplete="username" maxLength={254} value={email} onChange={event => { setEmail(event.target.value); setError(null); }} /></Field>
        <Field label="Password"><input type="password" autoComplete="current-password" autoFocus maxLength={72} value={password} onChange={event => { setPassword(event.target.value); setError(null); }} /></Field></>}
    {error && <Notice tone="danger">{error}</Notice>}
    <Button type="submit" size="lg" className="w-full" busy={busy}>Sign in</Button>
    <div className="flex flex-wrap justify-between gap-x-4 text-sm">
      {/* In a new tab, so this page and what was typed stay. */}
      <a href={signInHref(window.location.pathname + window.location.search, '/forgot-password')} target="_blank" className={`${textLink} inline-flex min-h-11 items-center`}>Forgot your password?</a>
      <button type="button" className={`${textLink} min-h-11`} onClick={() => window.location.assign('/')}>Leave this page</button>
    </div>
  </form>;
}
