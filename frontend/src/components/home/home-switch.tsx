'use client';

import type { ReactNode } from 'react';
import { MyHome } from './my-home';
import { Loading } from '@/components/ui/surface';
import { useSession } from '@/lib/session';

/** Which home to show. `expect` is what to paint before the session is known. */
export function HomeSwitch({ expect, children }: { expect: 'visitor' | 'person'; children: ReactNode }) {
  const { me } = useSession();
  if (me) return <MyHome me={me} />;
  return me === undefined && expect === 'person' ? <main><Loading /></main> : children;
}
