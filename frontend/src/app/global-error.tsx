'use client';

import { useEffect } from 'react';
import '@fontsource-variable/dm-sans';
import './globals.css';
import { StatusPage, statusPrimaryAction, statusSecondaryAction } from '@/components/status-page';

// Replaces the root layout when the layout itself fails, so it brings its own document and styles.
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return <html lang="en"><body>
    <title>Courtly stopped working | Courtly</title>
    <StatusPage
      eyebrow="Something broke"
      title="Courtly stopped working."
      actions={<><button type="button" onClick={reset} className={statusPrimaryAction}>Try again</button><a href="/" className={statusSecondaryAction}>Reload Courtly</a></>}
    >
      <p>If you were booking or paying, check whether it was saved before you repeat it.</p>
      {error.digest && <p className="!mt-3 text-xs">Reference: {error.digest}</p>}
    </StatusPage>
  </body></html>;
}
