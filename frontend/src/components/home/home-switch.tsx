'use client';

import type { ReactNode } from 'react';
import { MyHome } from './my-home';
import { SessionLoading } from '@/components/shell/require-sign-in';
import { useSession } from '@/lib/session';

/** Which home to show. `expect` is what to paint before the session is known. */
export function HomeSwitch({ expect, children }: { expect: 'visitor' | 'person'; children: ReactNode }) {
  const { me } = useSession();
  if (me) return <MyHome me={me} />;
  return me === undefined && expect === 'person' ? <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6"><SessionLoading /></main> : children;
}
