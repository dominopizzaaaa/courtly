'use client';

import { Field, Segmented } from '@/components/ui/form';
import type { MfaMethod } from '@/lib/account-types';

const names: Record<MfaMethod, string> = { TOTP: 'Authenticator app', RECOVERY_CODE: 'Recovery code' };

/** The code as the API wants it, or what is wrong with it. */
export function checkedCode(method: MfaMethod, typed: string): { code: string; error: string | null } {
  const code = method === 'TOTP' ? typed.replace(/\s/gu, '') : typed.trim();
  if (method === 'TOTP') return { code, error: /^\d{6}$/u.test(code) ? null : 'Type the 6 digits from your authenticator app.' };
  return { code, error: code.length >= 6 ? null : 'Type one of your unused recovery codes.' };
}

/** The second step of signing in or of confirming something sensitive. */
export function SecondStep({ methods, method, code, error, disabled, autoFocus, onMethod, onCode }: {
  methods: MfaMethod[]; method: MfaMethod; code: string; error?: string | null; disabled?: boolean; autoFocus?: boolean; onMethod: (method: MfaMethod) => void; onCode: (code: string) => void;
}) {
  return <>{methods.length > 1 && <Segmented label="Second step" value={method} options={methods.map(value => ({ value, label: names[value] }))} onChange={onMethod} />}
    <Field label={method === 'TOTP' ? '6-digit code' : 'Recovery code'} hint={method === 'TOTP' ? 'From your authenticator app' : undefined} error={error}>
      <input value={code} onChange={event => onCode(event.target.value)} autoComplete="one-time-code" inputMode={method === 'TOTP' ? 'numeric' : 'text'} maxLength={method === 'TOTP' ? 8 : 100} disabled={disabled} autoFocus={autoFocus} /></Field></>;
}
