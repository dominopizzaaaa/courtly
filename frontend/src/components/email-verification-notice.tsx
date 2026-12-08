'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/surface';
import { isAccountEmailAvailable, resendAccountEmailVerification } from '@/lib/account-api';
import { errorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';

/** The emailed link opens in another tab or on a phone. Look again when they come back. */
export function useLookAgainOnReturn() {
  const { refresh } = useSession();
  useEffect(() => {
    let looking = false;
    const look = () => { if (looking || document.visibilityState !== 'visible') return; looking = true; void refresh().finally(() => { looking = false; }); };
    window.addEventListener('focus', look); document.addEventListener('visibilitychange', look);
    return () => { window.removeEventListener('focus', look); document.removeEventListener('visibilitychange', look); };
  }, [refresh]);
}

/** `forClub`: shown where a club is created, which needs a confirmed email. */
export function EmailVerificationNotice({ email, forClub = false }: { email: string; forClub?: boolean }) {
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; failed: boolean } | null>(null);
  const [available, setAvailable] = useState(true);
  useEffect(() => {
    let current = true;
    void isAccountEmailAvailable().then(value => { if (current) setAvailable(value); });
    return () => { current = false; };
  }, []);
  useLookAgainOnReturn();
  async function resend() {
    setBusy(true); setResult(null);
    try {
      const { alreadyVerified } = await resendAccountEmailVerification();
      setResult({ failed: false, text: alreadyVerified ? 'It’s already confirmed.' : 'Sent. Open the newest email and follow the link.' });
      if (alreadyVerified) await refresh();
    } catch (cause) { setResult({ failed: true, text: errorMessage(cause) }); }
    finally { setBusy(false); }
  }
  if (!available) return <Notice tone="warning" title="Keep your password safe">Courtly can’t send account emails yet, so a forgotten password can’t be reset online. Check that <span className="break-all font-semibold">{email}</span> is right.</Notice>;
  return <Notice tone="warning" title={forClub ? 'Confirm your email to create a club' : 'Confirm your email'}>
    <p>Open the link we sent to <span className="break-all font-semibold">{email}</span>. {forClub ? 'Then come back here. Messages about your club go to this address.' : 'It lets us help you if you lose your password.'}</p>
    <Button variant="outline" className="mt-3" busy={busy} onClick={() => void resend()}>Send it again</Button>
    <p role={result?.failed ? 'alert' : 'status'} className={result ? 'mt-3 font-semibold' : 'sr-only'}>{result?.text}</p>
  </Notice>;
}
