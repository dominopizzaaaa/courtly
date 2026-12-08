'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { Notice } from '@/components/ui/surface';
import { isMfaRequired, loginAccount } from '@/lib/account-api';
import { storeMfaLoginChallenge } from '@/lib/account-security';
import { errorMessage } from '@/lib/api';
import type { Me } from '@/lib/contract';
import { useSession } from '@/lib/session';

/**
 * Email and password, then the second step when the account has one. The player
 * and the club sign-in share it; only where they go afterwards differs.
 * `onSignedIn` answers whether the page is leaving, which keeps the button busy.
 */
export function useLogin(next: string | null, onSignedIn: (me: Me) => boolean) {
  const { setMe } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const result = await loginAccount({ email: email.trim(), password });
      if (isMfaRequired(result)) { storeMfaLoginChallenge(result, next); router.push('/auth/mfa'); return; }
      setMe(result);
      if (!onSignedIn(result)) setBusy(false);
    } catch (cause) { setError(errorMessage(cause)); setBusy(false); }
  }
  return { email, setEmail, password, setPassword, busy, error, submit };
}

export function LoginFields({ login, submitLabel = 'Sign in' }: { login: ReturnType<typeof useLogin>; submitLabel?: string }) {
  return <form onSubmit={event => void login.submit(event)} className="space-y-5">
    <Field label="Email"><input type="email" autoComplete="email" required maxLength={254} value={login.email} onChange={event => login.setEmail(event.target.value)} /></Field>
    <Field label="Password"><input type="password" autoComplete="current-password" required minLength={8} maxLength={72} value={login.password} onChange={event => login.setPassword(event.target.value)} /></Field>
    {login.error && <Notice tone="danger">{login.error}</Notice>}
    <Button type="submit" size="lg" className="w-full" busy={login.busy}>{submitLabel}</Button>
  </form>;
}
