'use client';

import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { TotpEnrollment } from '@/lib/account-types';

/** Three ways to put the same key in an authenticator app: scan it, open the app
 * on this device, or type it. Nobody is left without one that works for them. */
export function SetupKey({ enrollment, onCopy }: { enrollment: TotpEnrollment; onCopy: (key: string) => void }) {
  return <>
    Scan this with your authenticator app, or <a href={enrollment.otpauthUri} className="font-semibold underline underline-offset-4">open the app on this device</a>.
    <QrPicture text={enrollment.otpauthUri} />
    Can’t scan it? Add an account in the app and type this key:
    <span className="mt-2 flex items-center gap-2 rounded-lg bg-surface px-3 py-1"><code className="min-w-0 flex-1 break-all">{enrollment.secret}</code><Button variant="ghost" size="icon" aria-label="Copy key" onClick={() => onCopy(enrollment.secret)}><Copy size={17} aria-hidden /></Button></span>
  </>;
}

function QrPicture({ text }: { text: string }) {
  const [code, setCode] = useState<{ size: number; path: string } | 'failed' | null>(null);
  useEffect(() => {
    let current = true;
    // Few people ever open this, so the drawing code loads only here.
    import('@/lib/qr-code').then(({ qrCode }) => { if (current) setCode(qrCode(text)); }).catch(() => { if (current) setCode('failed'); });
    return () => { current = false; };
  }, [text]);
  if (code === 'failed') return <p className="my-3 text-sm text-muted">The picture to scan didn’t load. The key below does the same.</p>;
  // Black on white whatever the colours around it: many apps can't read it the
  // other way round, and "only light" stops a phone from turning it dark.
  return <div className="my-3 aspect-square w-full max-w-56 overflow-hidden rounded-lg bg-white" style={{ colorScheme: 'only light' }}>
    {code && <svg role="img" aria-label="QR code with the key below, to scan with your authenticator app" viewBox={`0 0 ${code.size} ${code.size}`} shapeRendering="crispEdges" className="block h-full w-full"><path fill="#fff" d={`M0 0h${code.size}v${code.size}H0z`} /><path fill="#000" d={code.path} /></svg>}
  </div>;
}
