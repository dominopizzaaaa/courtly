'use client';

import { useEffect } from 'react';
import { StatusPage, statusPrimaryAction, statusSecondaryAction } from '@/components/status-page';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return <StatusPage
    eyebrow="Something broke"
    title="This page stopped working."
    actions={<><button type="button" onClick={reset} className={statusPrimaryAction}>Try again</button><a href="/" className={statusSecondaryAction}>Go to Courtly</a></>}
  >
    <p>If you were booking or paying, check whether it was saved before you repeat it.</p>
    {error.digest && <p className="!mt-3 text-xs">Reference: {error.digest}</p>}
  </StatusPage>;
}
