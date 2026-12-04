'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Badge, Card, Loading, LoadError, Notice, PageHeader } from '@/components/ui/surface';
import { checkedCode } from './second-step';
import {
  confirmTotpEnrollment, disableAccountMfa, loadAccountSecurity, regenerateMfaRecoveryCodes, requestAccountEmailChange, revokeAccountSecuritySession, revokeOtherAccountSecuritySessions, startTotpEnrollment,
} from '@/lib/account-api';
import type { AccountSecurity, AccountSecuritySession, TotpEnrollment } from '@/lib/account-types';
import { signInHref } from '@/lib/account-security';
import { errorCode, errorMessage } from '@/lib/api';
import { forgetGuest } from '@/lib/booking/guest';
import { useSession } from '@/lib/session';

const when = (value: string) => new Intl.DateTimeFormat('en-SG', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
function deviceName(session: AccountSecuritySession) {
  if (session.deviceLabel?.trim()) return session.deviceLabel;
  const agent = session.userAgent ?? '';
  const browser = /Firefox/iu.test(agent) ? 'Firefox' : /Edg/iu.test(agent) ? 'Edge' : /Chrome/iu.test(agent) ? 'Chrome' : /Safari/iu.test(agent) ? 'Safari' : 'A browser';
  const platform = /iPhone|iPad/iu.test(agent) ? 'iPhone or iPad' : /Android/iu.test(agent) ? 'Android' : /Mac/iu.test(agent) ? 'Mac' : /Windows/iu.test(agent) ? 'Windows' : '';
  return platform ? `${browser} on ${platform}` : browser;
}
type Question = { title: string; text: string; action: string; run: () => Promise<void> };

/** Sign-in email, password, second step and devices. Anything sensitive asks for
 * the password again; api.ts does that by itself and then carries on. */
export function SecurityCenter() {
  const { setMe } = useSession();
  const [security, setSecurity] = useState<AccountSecurity | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [question, setQuestion] = useState<Question | null>(null);
  const load = useCallback(async () => {
    try { setSecurity(await loadAccountSecurity()); setLoadError(null); } catch (cause) { setLoadError(errorMessage(cause)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(key: string, action: () => Promise<string | null>) {
    if (busy) return;
    setBusy(key); setMessage(null);
    try { const text = await action(); if (text) setMessage({ tone: 'success', text }); }
    catch (cause) { if (errorCode(cause) !== 'RECENT_AUTH_CANCELLED') setMessage({ tone: 'danger', text: errorMessage(cause) }); }
    finally { setBusy(null); }
  }
  const ask = (key: string, title: string, text: string, action: string, work: () => Promise<string | null>) => setQuestion({ title, text, action, run: () => run(key, work) });
  const patchMfa = (mfa: Partial<AccountSecurity['mfa']>) => setSecurity(current => current && { ...current, mfa: { ...current.mfa, ...mfa } });
  const copy = (value: string) => run('copy', async () => { try { await navigator.clipboard.writeText(value); return 'Copied.'; } catch { throw new Error('Copying didn’t work. Select the text and copy it yourself.'); } });

  function changeEmail(event: FormEvent) {
    event.preventDefault();
    const next = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/u.test(next) || next === security?.email?.toLowerCase()) { setMessage({ tone: 'danger', text: 'Type a different email address.' }); return; }
    void run('email', async () => { await requestAccountEmailChange(next); setEmail(''); return `We sent a link to ${next}. Your email changes when you open it.`; });
  }
  function confirmEnrollment(event: FormEvent) {
    event.preventDefault();
    const answer = checkedCode('TOTP', code);
    setCodeError(answer.error);
    if (!enrollment || answer.error) return;
    void run('confirm', async () => {
      const result = await confirmTotpEnrollment(enrollment.enrollmentId, answer.code).catch(cause => {
        // Said at the field: the message at the top can be off the screen.
        if (errorCode(cause) !== 'MFA_CODE_INVALID') throw cause;
        setCodeError(errorMessage(cause));
        return null;
      });
      if (!result) return null;
      setRecoveryCodes(result.recoveryCodes); setEnrollment(null); setCode('');
      patchMfa({ enabled: true, verifiedAt: new Date().toISOString(), recoveryCodesRemaining: result.recoveryCodes.length });
      return 'Two-step sign-in is on. Save your recovery codes before you leave this page.';
    });
  }
  const signOutDevice = (session: AccountSecuritySession) => ask(session.id, session.current ? 'Sign out on this device?' : `Sign out ${deviceName(session)}?`, 'It will need your password to sign in again.', 'Sign out', async () => {
    await revokeAccountSecuritySession(session.id);
    if (session.current) { forgetGuest(); setMe(null); return null; }
    setSecurity(current => current && { ...current, sessions: current.sessions.filter(item => item.id !== session.id) });
    return 'That device is signed out.';
  });

  return <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
    <Link href="/account" className="mb-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft size={17} aria-hidden />Your account</Link>
    <PageHeader title="Security" />
    <div aria-live="polite">{message && <Notice tone={message.tone} className="mb-4">{message.text}</Notice>}</div>
    {!security ? loadError ? <LoadError message={loadError} retry={() => void load()} /> : <Loading /> : <div className="space-y-4">
      <Section title="Email you sign in with" aside={<Badge tone={security.emailVerified ? 'success' : 'warning'}>{security.emailVerified ? 'Confirmed' : 'Not confirmed'}</Badge>}>
        <p className="break-all font-semibold">{security.email}</p>
        <form onSubmit={changeEmail} noValidate className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end"><Field label="New email"><input type="email" autoComplete="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></Field><Button type="submit" variant="outline" busy={busy === 'email'}>Change email</Button></form>
        <p className="mt-2 text-sm text-muted">We send a link to the new address first.</p>
      </Section>
      <Section title="Password"><p className="text-muted">We email you a link to set a new one. Every device is signed out when you do.</p><Button asChild variant="outline" className="mt-4"><Link href={signInHref('/account/security', '/forgot-password')}>Change password</Link></Button></Section>
      <Section title="Two-step sign-in" aside={<Badge tone={security.mfa.enabled ? 'success' : 'neutral'}>{security.mfa.enabled ? 'On' : 'Off'}</Badge>}>
        <p className="text-muted">{security.mfa.enabled ? `After your password, you type a code from your authenticator app. ${security.mfa.recoveryCodesRemaining} recovery ${security.mfa.recoveryCodesRemaining === 1 ? 'code' : 'codes'} left.` : 'Ask for a code from an authenticator app after your password. It keeps others out even if they know it.'}</p>
        {!security.mfa.enabled && !enrollment && <Button className="mt-4" busy={busy === 'enroll'} onClick={() => void run('enroll', async () => { setEnrollment(await startTotpEnrollment()); setCode(''); setCodeError(null); return null; })}>Set it up</Button>}
        {enrollment && <div className="mt-4 rounded-xl bg-sunken p-4">
          <ol className="list-decimal space-y-3 pl-5"><li>On this phone, <a href={enrollment.otpauthUri} className="font-semibold underline underline-offset-4">open your authenticator app</a>. On another device, add an account and type this key:
            <span className="mt-2 flex items-center gap-2 rounded-lg bg-surface px-3 py-1"><code className="min-w-0 flex-1 break-all">{enrollment.secret}</code><Button variant="ghost" size="icon" aria-label="Copy key" onClick={() => void copy(enrollment.secret)}><Copy size={17} aria-hidden /></Button></span></li><li>Type the 6 digits it shows.</li></ol>
          <form className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_auto] sm:items-end" onSubmit={confirmEnrollment} noValidate><Field label="6-digit code" error={codeError}><input value={code} onChange={event => { setCode(event.target.value); setCodeError(null); }} inputMode="numeric" autoComplete="one-time-code" maxLength={8} /></Field>
            <Button type="submit" busy={busy === 'confirm'}>Turn on</Button><Button variant="ghost" onClick={() => setEnrollment(null)}>Not now</Button></form></div>}
        {security.mfa.enabled && <div className="mt-4 flex flex-wrap gap-2">
          <Button variant="outline" busy={busy === 'codes'} onClick={() => ask('codes', 'Get new recovery codes?', 'Your old codes stop working at once.', 'Get new codes', async () => { const result = await regenerateMfaRecoveryCodes(); setRecoveryCodes(result.recoveryCodes); patchMfa({ recoveryCodesRemaining: result.recoveryCodes.length }); return 'Here are your new codes. The old ones no longer work.'; })}>New recovery codes</Button>
          <Button variant="destructive" busy={busy === 'off'} onClick={() => ask('off', 'Turn off two-step sign-in?', 'Your password alone will be enough to sign in.', 'Turn off', async () => { await disableAccountMfa(); setRecoveryCodes([]); patchMfa({ enabled: false, verifiedAt: null, recoveryCodesRemaining: 0 }); return 'Two-step sign-in is off.'; })}>Turn off</Button></div>}
        {recoveryCodes.length > 0 && <Notice tone="warning" title="Save these recovery codes now" className="mt-4"><p>Each works once if you lose your phone. They aren’t shown again.</p><ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-ink">{recoveryCodes.map(item => <li key={item}>{item}</li>)}</ul><Button variant="outline" size="sm" className="mt-4" onClick={() => void copy(recoveryCodes.join('\n'))}><Copy size={15} aria-hidden />Copy all</Button></Notice>}
      </Section>
      <Section title="Where you’re signed in" aside={security.sessions.some(session => !session.current) && <Button variant="outline" size="sm" busy={busy === 'others'} onClick={() => ask('others', 'Sign out everywhere else?', 'Only this device stays signed in.', 'Sign out others', async () => { await revokeOtherAccountSecuritySessions(); setSecurity(current => current && { ...current, sessions: current.sessions.filter(item => item.current) }); return 'Every other device is signed out.'; })}>Sign out others</Button>}>
        <ul className="divide-y divide-line">{security.sessions.map(session => <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"><div className="min-w-0"><p className="font-semibold">{deviceName(session)}{session.current && <span className="font-normal text-muted"> (this device)</span>}</p><p className="text-sm text-muted">Last used {when(session.lastSeenAt)}</p></div>
          <Button variant="outline" size="sm" className="min-h-11" busy={busy === session.id} aria-label={`Sign out ${deviceName(session)}`} onClick={() => signOutDevice(session)}>Sign out</Button></li>)}</ul>
      </Section>
    </div>}
    <Dialog open={question !== null} onOpenChange={open => { if (!open) setQuestion(null); }}><DialogContent>
      <DialogTitle className="text-xl font-semibold tracking-tight">{question?.title}</DialogTitle><DialogDescription className="mt-2 text-muted">{question?.text}</DialogDescription>
      <div className="mt-6 grid gap-2 sm:flex sm:justify-end"><Button variant="outline" onClick={() => setQuestion(null)}>Keep as it is</Button><Button variant="destructive" onClick={() => { const action = question; setQuestion(null); void action?.run(); }}>{question?.action}</Button></div>
    </DialogContent></Dialog>
  </main>;
}

const Section = ({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) => <Card className="sm:p-6"><div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold tracking-tight">{title}</h2>{aside}</div>{children}</Card>;
