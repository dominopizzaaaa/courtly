'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { textLink } from './auth-shell';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { useUnsaved } from '@/components/shell/unsaved-guard';
import { Notice } from '@/components/ui/surface';
import { registerAccount } from '@/lib/account-api';
import { ApiError, errorCode, errorMessage } from '@/lib/api';
import type { Me } from '@/lib/contract';
import { POLICY_PATHS } from '@/lib/policies';
import { useSession } from '@/lib/session';
import { emptySignup, signupErrors, signupInput, type SignupErrors, type SignupValues } from '@/lib/signup';

/** One Courtly account: the player and the club sign-up ask the same and send the same. */
export function useSignup(onCreated: (me: Me, values: SignupValues) => void) {
  const { setMe } = useSession();
  const [values, setValues] = useState<SignupValues>(emptySignup);
  const [accepted, setAccepted] = useState(false);
  const [errors, setErrors] = useState<SignupErrors>({});
  const [failure, setFailure] = useState<{ message: string; exists: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const bind = (key: keyof SignupValues) => ({ value: values[key], onChange: (event: { target: { value: string } }) => { setValues(current => ({ ...current, [key]: event.target.value })); setErrors(current => ({ ...current, [key]: undefined })); } });
  const accept = (value: boolean) => { setAccepted(value); setErrors(current => ({ ...current, accepted: undefined })); };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const found = signupErrors(values, accepted);
    setErrors(found); setFailure(null);
    const first = Object.keys(found)[0];
    if (first) { form.querySelector<HTMLInputElement>(`[name=${first}]`)?.focus(); return; }
    setBusy(true);
    try {
      const me = await registerAccount(signupInput(values));
      setMe(me);
      onCreated(me, values);
    } catch (cause) {
      setBusy(false);
      const changed = errorCode(cause) === 'LEGAL_DOCUMENTS_CHANGED';
      setFailure({ exists: cause instanceof ApiError && cause.status === 409 && !changed, message: changed ? 'Our Terms or Privacy Notice just changed. Reload this page, read them and try again.' : errorMessage(cause) });
    }
  }
  return { values, setValues, accepted, accept, errors, failure, busy, setBusy, bind, submit };
}

/** The sign-up fields, the one tick box and the button. `signIn` is where an existing account goes. */
export function SignupFields({ signup, signIn, submitLabel }: { signup: ReturnType<typeof useSignup>; signIn: string; submitLabel: string }) {
  const { bind, errors, values } = signup;
  // A swipe back on a phone is easy to make by mistake. The email alone may come from an invitation.
  useUnsaved(!signup.busy && Boolean(values.name.trim() || values.phone.trim() || values.password));
  return <form onSubmit={event => void signup.submit(event)} noValidate className="space-y-5">
    <p className="text-sm text-muted">All fields are required.</p>
    <Field label="Name" error={errors.name}><input name="name" required autoComplete="name" autoCapitalize="words" maxLength={120} {...bind('name')} /></Field>
    <Field label="Email" error={errors.email}><input name="email" required type="email" autoComplete="email" maxLength={254} {...bind('email')} /></Field>
    <Field label="Phone" error={errors.phone}><input name="phone" required type="tel" autoComplete="tel" maxLength={40} {...bind('phone')} /></Field>
    <Field label="Password" hint="At least 8 characters" error={errors.password}><input name="password" required type="password" autoComplete="new-password" maxLength={72} {...bind('password')} /></Field>
    <div><label className="flex items-start gap-3 font-medium leading-relaxed">
      <input name="accepted" required type="checkbox" className="mt-0.5" checked={signup.accepted} aria-invalid={errors.accepted ? true : undefined} aria-describedby={errors.accepted ? 'accepted-error' : undefined} onChange={event => signup.accept(event.target.checked)} />
      <span>I’m 13 or older and I agree to the <Link href={POLICY_PATHS.terms} target="_blank" className={textLink}>Terms</Link> and <Link href={POLICY_PATHS.privacy} target="_blank" className={textLink}>Privacy Notice</Link></span></label>
      {errors.accepted && <p id="accepted-error" role="alert" className="mt-1.5 text-sm text-danger">{errors.accepted}</p>}</div>
    {signup.failure && <Notice tone="danger">{signup.failure.exists ? <>An account with this email already exists. <Link href={signIn} className={`${textLink} tap-around`}>Sign in</Link></> : signup.failure.message}</Notice>}
    <Button type="submit" size="lg" className="w-full" busy={signup.busy}>{submitLabel}</Button>
  </form>;
}
