'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { AuthShell, textLink } from './auth-shell';
import { useLeaveWhenSignedIn } from './login-form';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { isAccountEmailAvailable, registerAccount } from '@/lib/account-api';
import { authDestination, signInHref, signInReturnPath } from '@/lib/account-security';
import { api, ApiError, errorCode, errorMessage } from '@/lib/api';
import type { InvitePreview } from '@/lib/contract';
import { CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_PRIVACY_NOTICE_VERSION, CURRENT_TERMS_VERSION, POLICY_PATHS } from '@/lib/policies';
import { useSession } from '@/lib/session';

type Errors = Partial<Record<'name' | 'email' | 'phone' | 'password' | 'accepted', string>>;

export function SignupForm() {
  const { setMe } = useSession();
  const router = useRouter();
  const next = signInReturnPath(useSearchParams().get('next'));
  const [values, setValues] = useState({ name: '', email: '', phone: '', password: '' });
  const [accepted, setAccepted] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState<{ message: string; exists: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useLeaveWhenSignedIn(next, busy);
  // An invitation only works for the address it was sent to, so start with it.
  const inviteToken = /^\/invite\/([\w-]+)$/u.exec(next ?? '')?.[1];
  useEffect(() => {
    if (inviteToken) api<InvitePreview>(`/public/invites/${inviteToken}`).then(invite => setValues(current => current.email ? current : { ...current, email: invite.email }), () => undefined);
  }, [inviteToken]);
  const bind = (key: keyof typeof values) => ({ value: values[key], onChange: (event: { target: { value: string } }) => { setValues(current => ({ ...current, [key]: event.target.value })); setErrors(current => ({ ...current, [key]: undefined })); } });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const found: Errors = {
      ...(values.name.trim().length < 2 && { name: 'Type your name.' }),
      ...(!/^\S+@\S+\.\S+$/u.test(values.email.trim()) && { email: 'Type an email address, like name@example.com.' }),
      ...((!/^[+()\d\s-]{6,40}$/u.test(values.phone.trim()) || !/^\d{6,15}$/u.test(values.phone.replace(/\D/gu, ''))) && { phone: 'Type your phone number using digits.' }),
      ...(values.password.length < 8 && { password: 'Use at least 8 characters.' }),
      ...(!accepted && { accepted: 'Tick the box to go on.' }),
    };
    setErrors(found); setFailure(null);
    const first = Object.keys(found)[0];
    if (first) { form.querySelector<HTMLInputElement>(`[name=${first}]`)?.focus(); return; }
    setBusy(true);
    try {
      setMe(await registerAccount({
        name: values.name.trim(), email: values.email.trim(), phone: values.phone.trim(), password: values.password, accepted: true,
        termsVersion: CURRENT_TERMS_VERSION, privacyPolicyVersion: CURRENT_PRIVACY_NOTICE_VERSION, policySetHash: CURRENT_LEGAL_POLICY_SET_HASH,
      }));
      router.replace(authDestination(next));
      const email = values.email.trim();
      void isAccountEmailAvailable().then(available => { if (available) toast.success('Your account is ready', { description: `We sent an email to ${email}. Open its link to confirm the address.` }); });
    } catch (cause) {
      setBusy(false);
      setFailure({ exists: cause instanceof ApiError && cause.status === 409 && errorCode(cause) !== 'LEGAL_DOCUMENTS_CHANGED', message: errorCode(cause) === 'LEGAL_DOCUMENTS_CHANGED' ? 'Our Terms or Privacy Notice just changed. Reload this page, read them and try again.' : errorMessage(cause) });
    }
  }
  const signIn = signInHref(next);
  return <AuthShell title="Create your account" description="One account for every club on Courtly.">
    <form onSubmit={event => void submit(event)} noValidate className="space-y-5">
      <p className="text-sm text-muted">All fields are required.</p>
      <Field label="Name" error={errors.name}><input name="name" required autoComplete="name" maxLength={120} {...bind('name')} /></Field>
      <Field label="Email" error={errors.email}><input name="email" required type="email" autoComplete="email" maxLength={254} {...bind('email')} /></Field>
      <Field label="Phone" error={errors.phone}><input name="phone" required type="tel" autoComplete="tel" maxLength={40} {...bind('phone')} /></Field>
      <Field label="Password" hint="At least 8 characters" error={errors.password}><input name="password" required type="password" autoComplete="new-password" maxLength={72} {...bind('password')} /></Field>
      <div><label className="flex items-start gap-3 font-medium leading-relaxed">
        <input name="accepted" required type="checkbox" className="mt-0.5" checked={accepted} aria-invalid={errors.accepted ? true : undefined} aria-describedby={errors.accepted ? 'accepted-error' : undefined} onChange={event => { setAccepted(event.target.checked); setErrors(current => ({ ...current, accepted: undefined })); }} />
        <span>I’m 13 or older and I agree to the <Link href={POLICY_PATHS.terms} target="_blank" className={textLink}>Terms</Link> and <Link href={POLICY_PATHS.privacy} target="_blank" className={textLink}>Privacy Notice</Link></span></label>
        {errors.accepted && <p id="accepted-error" role="alert" className="mt-1.5 text-sm text-danger">{errors.accepted}</p>}</div>
      {failure && <Notice tone="danger">{failure.exists ? <>An account with this email already exists. <Link href={signIn} className={textLink}>Sign in</Link></> : failure.message}</Notice>}
      <Button type="submit" size="lg" className="w-full" busy={busy}>Create account</Button>
    </form>
    <p className="mt-6 text-sm text-muted">Already have an account? <Link href={signIn} className={`${textLink} text-ink`}>Sign in</Link></p>
  </AuthShell>;
}
