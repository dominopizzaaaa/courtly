'use client';

import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { errorMessage } from '@/lib/api';

/** Run one change at a time, say when it worked, and keep the reason when it
 * did not. `run` answers whether it worked, so a form knows to close. */
export function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const run = useCallback(async (work: () => Promise<unknown>, done?: string) => {
    if (running.current) return false;
    running.current = true; setBusy(true); setError(null);
    try { await work(); if (done) toast.success(done); return true; }
    catch (cause) { setError(errorMessage(cause)); return false; }
    finally { running.current = false; setBusy(false); }
  }, []);
  return { busy, error, run, setError };
}
