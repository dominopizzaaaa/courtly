'use client';

import { useState } from 'react';
import { errorCode } from '@/lib/api';
import type { Say } from '../use-item-form';
import { changedFrom, useEdits } from './use-edits';

/** What someone else saved in this part of the settings since `before`, in the
 * page's own words. */
export const savedSince = <T extends object>(before: T, now: T, say: Say<T>) =>
  (Object.keys(changedFrom(before, now)) as Array<keyof T>).filter(key => say[key]).map(key => ({ label: say[key][0], text: say[key][1](now[key]) }));

/**
 * The edits of one part of the settings, and what to show when saving was
 * refused because someone else had just saved the same part. The page puts what
 * is saved now into `saved`; the boxes keep what this person typed. So the part
 * lists what changed, and offers to drop what was typed in favour of it.
 */
export function useSection<T extends object>(saved: T, say: Say<T>) {
  const edits = useEdits(saved);
  // What this part held when the refused save was sent.
  const [refused, setRefused] = useState<T | null>(null);
  return {
    ...edits,
    async sending(work: () => Promise<unknown>) {
      const was = saved;
      setRefused(null);
      try { await work(); }
      catch (cause) { if (errorCode(cause) === 'CHANGED_SINCE') setRefused(was); throw cause; }
    },
    changedMeanwhile: refused ? { news: savedSince(refused, saved, say), cancel: () => { edits.reset(); setRefused(null); } } : undefined,
  };
}
export type ChangedMeanwhile = ReturnType<typeof useSection>['changedMeanwhile'];
