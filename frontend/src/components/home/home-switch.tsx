'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { MyHome } from './my-home';
import { SessionLoading } from '@/components/shell/require-sign-in';
import { clubWorkspaceHref, runsAClub, useSession } from '@/lib/session';

/** Which home to show. `expect` is what to paint before the session is known. Someone who runs a
 * club starts in their club tools instead (owner decision, 2026-12-08). */
export function HomeSwitch({ expect, children }: { expect: 'visitor' | 'person'; children: ReactNode }) {
  const { me } = useSession();
  const router = useRouter();
  const workspace = me && runsAClub(me) ? clubWorkspaceHref(me) : null;
  useEffect(() => { if (workspace) router.replace(workspace); }, [router, workspace]);
  if (workspace) return <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6"><SessionLoading /></main>;
  if (me) return <MyHome me={me} />;
  return me === undefined && expect === 'person' ? <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6"><SessionLoading /></main> : children;
}
