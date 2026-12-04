'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { LoadError, Loading } from '@/components/ui/surface';
import { signInHref } from '@/lib/account-security';
import { useSession } from '@/lib/session';

/** While we find out who is signed in, or why we can't. It keeps trying by itself. */
export function SessionLoading() {
  const { problem, refresh } = useSession();
  return problem ? <LoadError message={problem} retry={() => void refresh()} /> : <Loading />;
}

/** Pages for signed-in people. Anyone else signs in and comes straight back. */
export function RequireSignIn({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => { if (me === null) router.replace(signInHref(pathname + window.location.search)); }, [me, pathname, router]);
  return me ? children : <SessionLoading />;
}
