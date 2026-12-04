'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { checkedCode, SecondStep } from './second-step';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Field } from '@/components/ui/form';
import { Loading, Notice } from '@/components/ui/surface';
import { ApiError } from '@/lib/api';
import {
  loadAccountSecurity, reauthenticateAccount,
} from '@/lib/account-api';
import { registerRecentAuthHandler } from '@/lib/recent-auth-coordinator';
import type { MfaMethod } from '@/lib/account-types';

type PendingPrompt = { resolve: () => void; reject: (reason: Error) => void };

function message(cause: unknown, fallback: string) {
  return cause instanceof Error ? cause.message : fallback;
}

export function RecentAuthProvider({ children }: { children: ReactNode }) {
  const pending = useRef<PendingPrompt | null>(null);
  const mounted = useRef(true);
  const generation = useRef(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [mfaEnabled, setMfaEnabled] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [method, setMethod] = useState<MfaMethod>('TOTP');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  const clear = useCallback(() => {
    setOpen(false); setLoading(false); setSubmitting(false); setMfaEnabled(null);
    setPassword(''); setMethod('TOTP'); setCode(''); setError('');
  }, []);

  const cancel = useCallback(() => {
    generation.current += 1;
    const active = pending.current;
    pending.current = null;
    clear();
    active?.reject(new ApiError('You didn’t confirm it’s you, so nothing was sent.', 428, { code: 'RECENT_AUTH_CANCELLED' }));
  }, [clear]);

  const prompt = useCallback(() => new Promise<void>((resolve, reject) => {
    if (pending.current) {
      reject(new Error('An identity confirmation prompt is already active.'));
      return;
    }
    const currentGeneration = generation.current + 1;
    generation.current = currentGeneration;
    pending.current = { resolve, reject };
    setOpen(true); setLoading(true); setMfaEnabled(null); setError(''); setPassword(''); setCode('');
    void loadAccountSecurity()
      .then(security => {
        if (!mounted.current || generation.current !== currentGeneration) return;
        // Signing in again while this opened has already proved who it is.
        if (Date.parse(security.recentAuth.expiresAt ?? '') > Date.now()) { pending.current = null; clear(); resolve(); return; }
        setMfaEnabled(security.mfa.enabled);
      })
      .catch(cause => { if (mounted.current && generation.current === currentGeneration) setError(message(cause, 'Unable to load your security settings.')); })
      .finally(() => { if (mounted.current && generation.current === currentGeneration) setLoading(false); });
  }), [clear]);

  useEffect(() => {
    mounted.current = true;
    const unregister = registerRecentAuthHandler(prompt);
    return () => {
      mounted.current = false;
      unregister();
      const active = pending.current;
      pending.current = null;
      active?.reject(new Error('Identity confirmation is no longer available.'));
    };
  }, [prompt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pending.current || submitting || mfaEnabled === null) return;
    const step = checkedCode(method, code);
    if (!password) { setError('Type your password.'); return; }
    if (mfaEnabled && step.error) { setError(step.error); return; }
    setSubmitting(true); setError('');
    try {
      await reauthenticateAccount({
        password,
        ...(mfaEnabled ? { method, code: step.code } : {}),
      });
      const active = pending.current;
      pending.current = null;
      clear();
      active?.resolve();
    } catch (cause) {
      setError(message(cause, 'Courtly could not confirm your identity.'));
      setSubmitting(false);
    }
  }

  return <>{children}<Dialog open={open} onOpenChange={next => { if (!next && !submitting) cancel(); }}><DialogContent>
    <DialogTitle className="text-xl font-semibold tracking-tight">Confirm it’s you</DialogTitle>
    <DialogDescription className="mt-2 text-muted">Type your password once more to go on.</DialogDescription>
    {loading ? <Loading /> : <form className="mt-5 space-y-4" onSubmit={submit} noValidate>
      <Field label="Password"><input type="password" autoComplete="current-password" autoFocus value={password} onChange={event => { setPassword(event.target.value); setError(''); }} disabled={submitting} /></Field>
      {mfaEnabled && <SecondStep methods={['TOTP', 'RECOVERY_CODE']} method={method} code={code} disabled={submitting} onMethod={value => { setMethod(value); setCode(''); setError(''); }} onCode={value => { setCode(value); setError(''); }} />}
      {error && <Notice tone="danger">{error}</Notice>}
      <Button type="submit" size="lg" className="w-full" busy={submitting} disabled={mfaEnabled === null}>Continue</Button>
    </form>}
  </DialogContent></Dialog></>;
}
