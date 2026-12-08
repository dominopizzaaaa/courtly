'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SecondStep, checkedCode } from './second-step';
import { AuthShell, textLink } from '@/components/auth/auth-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Loading, Notice } from '@/components/ui/surface';
import { ApiError, errorCode, errorMessage } from '@/lib/api';
import { completeMfaLogin, confirmAccountEmailChange, isAccountEmailAvailable, requestPasswordReset, resetAccountPassword } from '@/lib/account-api';
import {
  authDestination, clearMfaLoginChallenge, consumeWindowFragmentToken, readMfaLoginChallenge, readMfaReturnPath, readResetReturn, releaseWindowFragmentToken, rememberResetReturn, signInHref, signInReturnPath,
} from '@/lib/account-security';
import type { MfaMethod } from '@/lib/account-types';
import { forgetLinkForSignIn, keepLinkForSignIn, takeLinkAfterSignIn } from '@/lib/email-verification';
import { COURTLY_CONTACT_EMAIL } from '@/lib/policies';
import { useSession } from '@/lib/session';

/** The secret in an emailed link, once the browser has it, and no longer in the
 * address bar. Next.js writes the address again while the page first draws, so it
 * is taken out right after that. Null until then. */
function useLinkToken() {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    const value = consumeWindowFragmentToken();
    setToken(current => current ?? value);
    const timer = setTimeout(() => releaseWindowFragmentToken(value));
    return () => clearTimeout(timer);
  }, []);
  return token;
}

export function ForgotPasswordPage() {
  const { me } = useSession();
  const next = signInReturnPath(useSearchParams().get('next'));
  const [typed, setEmail] = useState<string | null>(null);
  const email = typed ?? me?.user.email ?? '';
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    let current = true;
    void isAccountEmailAvailable().then(value => { if (current) setAvailable(value); });
    return () => { current = false; };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/u.test(email.trim())) { setError('Type the email address you sign in with.'); return; }
    setBusy(true); setError(null);
    try { await requestPasswordReset(email.trim().toLowerCase()); rememberResetReturn(next); setSent(true); }
    catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }
  if (!available) return <AuthShell title="Reset your password" home="/login" description="Courtly can’t send password emails yet.">
    <p>Write to <a className={`${textLink} tap-around wrap-anywhere`} href={`mailto:${COURTLY_CONTACT_EMAIL}`}>{COURTLY_CONTACT_EMAIL}</a> from the email address you sign in with and we’ll help. Never send us your password.</p>
  </AuthShell>;
  if (sent) return <AuthShell title="Check your email" home="/login">
    <p role="status" className="leading-relaxed">If there is an account for <strong className="break-all">{email.trim()}</strong>, a link to set a new password is on its way. It works once.</p>
    <Button asChild size="lg" className="mt-6 w-full"><Link href={signInHref(next)}>Back to sign in</Link></Button>
  </AuthShell>;
  return <AuthShell title="Reset your password" home="/login" description="We’ll email you a link to set a new one.">
    <form className="space-y-5" onSubmit={event => void submit(event)} noValidate>
      <Field label="Email" error={error}><input type="email" autoComplete="email" maxLength={254} value={email} onChange={event => { setEmail(event.target.value); setError(null); }} /></Field>
      <Button type="submit" size="lg" className="w-full" busy={busy}>Send link</Button>
    </form>
    <p className="mt-6 text-sm"><Link href={signInHref(next)} className={`${textLink} tap`}>Back to sign in</Link></p>
  </AuthShell>;
}

function resetError(cause: unknown) {
  if (errorCode(cause) === 'PASSWORD_RESET_EXPIRED') return 'This link has expired or was already used. Ask for a new one.';
  if (cause instanceof ApiError && cause.status === 404) return 'This link doesn’t work any more. Ask for a new one.';
  return errorMessage(cause);
}

export function ResetPasswordPage() {
  const { setMe } = useSession();
  const token = useLinkToken();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => { setNext(readResetReturn()); }, []);
  const [errors, setErrors] = useState<{ password?: string; confirmation?: string; form?: string }>({});
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!token || busy) return;
    if (password.length < 8) { setErrors({ password: 'Use at least 8 characters.' }); return; }
    if (password !== confirmation) { setErrors({ confirmation: 'The two passwords are different.' }); return; }
    setBusy(true); setErrors({});
    try { await resetAccountPassword(token, password); setMe(null); setNext(readResetReturn() ?? next); rememberResetReturn(null); setComplete(true); setPassword(''); setConfirmation(''); }
    catch (cause) { setErrors({ form: resetError(cause) }); }
    finally { setBusy(false); }
  }
  if (complete) return <AuthShell title="Your password is changed" home="/login" description={next?.includes('/confirm?') ? 'Sign in with it. Your booking is waiting for you.' : 'Sign in again on each device you use.'}>
    <Button asChild size="lg" className="w-full"><Link href={signInHref(next)}>Sign in</Link></Button>
  </AuthShell>;
  return <AuthShell title="Set a new password" home="/login" description="Use one you don’t use anywhere else.">
    {token === '' ? <><Notice tone="danger">This link is incomplete. Open it again from the email, or ask for a new one.</Notice><Button asChild size="lg" className="mt-5 w-full"><Link href={signInHref(next, '/forgot-password')}>Ask for a new link</Link></Button></>
      : <form className="space-y-5" onSubmit={event => void submit(event)} noValidate>
        <Field label="New password" hint="At least 8 characters" error={errors.password}><input type="password" autoComplete="new-password" maxLength={72} value={password} onChange={event => { setPassword(event.target.value); setErrors({}); }} /></Field>
        <Field label="Type it again" error={errors.confirmation}><input type="password" autoComplete="new-password" maxLength={72} value={confirmation} onChange={event => { setConfirmation(event.target.value); setErrors({}); }} /></Field>
        {errors.form && <Notice tone="danger">{errors.form} <Link href={signInHref(next, '/forgot-password')} className={`${textLink} tap-around`}>Ask for a new link</Link></Notice>}
        <Button type="submit" size="lg" className="w-full" busy={busy}>Save password</Button>
      </form>}
  </AuthShell>;
}

export function MfaChallengePage() {
  const router = useRouter();
  const { setMe } = useSession();
  const [challenge, setChallenge] = useState<ReturnType<typeof readMfaLoginChallenge> | undefined>(undefined);
  const [next, setNext] = useState<string | null>(null);
  const [method, setMethod] = useState<MfaMethod>('TOTP');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const stored = readMfaLoginChallenge();
    setChallenge(stored); setNext(readMfaReturnPath());
    if (stored?.methods[0]) setMethod(stored.methods[0]);
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!challenge || busy) return;
    const answer = checkedCode(method, code);
    if (answer.error) { setError(answer.error); return; }
    setBusy(true); setError(null);
    try {
      setMe(await completeMfaLogin(challenge.challengeId, method, answer.code));
      clearMfaLoginChallenge();
      router.replace(authDestination(challenge.returnTo));
    } catch (cause) {
      // Too many wrong codes, or too slow: no code can work on this step any more.
      if (errorCode(cause) === 'MFA_CHALLENGE_INVALID') { clearMfaLoginChallenge(); setChallenge(null); }
      setError(errorMessage(cause)); setBusy(false);
    }
  }
  return <AuthShell title="Confirm it’s you" home="/login" description={challenge ? 'Your password is right. One more step.' : undefined}>
    {challenge === undefined ? <Loading /> : !challenge ? <><div role="status"><Notice tone="warning">This step has expired. Sign in again to get a new one.</Notice></div><Button asChild size="lg" className="mt-5 w-full"><Link href={signInHref(next)}>Start again</Link></Button></>
      : <form className="space-y-5" onSubmit={event => void submit(event)} noValidate>
        <SecondStep methods={challenge.methods} method={method} code={code} error={error} disabled={busy} onMethod={value => { setMethod(value); setCode(''); setError(null); }} onCode={value => { setCode(value); setError(null); }} />
        <Button type="submit" size="lg" className="w-full" busy={busy}>Sign in</Button>
        <div className="space-y-2 text-sm"><p><Link href={signInHref(next)} onClick={() => clearMfaLoginChallenge()} className={`${textLink} tap`}>Use another account</Link></p>
          <p className="text-muted">No phone and no recovery codes left? Write to <a className={`${textLink} tap-around wrap-anywhere`} href={`mailto:${COURTLY_CONTACT_EMAIL}`}>{COURTLY_CONTACT_EMAIL}</a> from the email address you sign in with. Never send us your password.</p></div>
      </form>}
  </AuthShell>;
}

const CONFIRM_EMAIL_PAGE = '/account/confirm-email';
export function ConfirmEmailChangePage() {
  const { me, setMe } = useSession();
  const linked = useLinkToken();
  // A link opened while signed out waits in this tab while the person signs in.
  const [kept, setKept] = useState<string | null>(null);
  useEffect(() => { setKept(current => current ?? takeLinkAfterSignIn(CONFIRM_EMAIL_PAGE)); }, []);
  const token = linked === null || kept === null ? null : linked || kept;
  const attempted = useRef<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState(false);
  useEffect(() => {
    if (token === null || me === undefined || email) return;
    if (!token) { setError('This link is incomplete. Open it again from the email.'); return; }
    // The link proves the new mailbox; the session proves it is the account that asked.
    if (me === null) { keepLinkForSignIn(CONFIRM_EMAIL_PAGE, token); setSignIn(true); return; }
    if (attempted.current === token) return;
    attempted.current = token; setSignIn(false);
    confirmAccountEmailChange(token).then(result => { forgetLinkForSignIn(); setEmail(result.email); setMe(null); }, cause => {
      if (cause instanceof ApiError && cause.status === 401) { keepLinkForSignIn(CONFIRM_EMAIL_PAGE, token); attempted.current = null; setSignIn(true); return; }
      forgetLinkForSignIn(); setError(errorMessage(cause));
    });
  }, [token, me, email, setMe]);
  if (email) return <AuthShell title="Your email is changed" description={<>You now sign in with <span className="break-all font-semibold text-ink">{email}</span>.</>}><Button asChild size="lg" className="w-full"><Link href="/login">Sign in</Link></Button></AuthShell>;
  if (signIn) return <AuthShell title="Sign in to change your email" description="Sign in with the email you use now. Then we change it straight away.">
    <Button asChild size="lg" className="w-full"><Link href={signInHref(CONFIRM_EMAIL_PAGE)}>Sign in</Link></Button>
  </AuthShell>;
  return <AuthShell title={error ? 'That didn’t work' : 'Changing your email'}>
    {error ? <><Notice tone="danger">{error}</Notice><Button asChild variant="outline" size="lg" className="mt-5 w-full"><Link href="/account/security">Go to Security</Link></Button></> : <Loading label="One moment…" />}
  </AuthShell>;
}
