'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Loading } from '@/components/ui/surface';
import { signInHref } from '@/lib/account-security';
import { useSession } from '@/lib/session';

/** Pages for signed-in people. Anyone else signs in and comes straight back. */
export function RequireSignIn({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => { if (me === null) router.replace(signInHref(pathname + window.location.search)); }, [me, pathname, router]);
  return me ? children : <Loading />;
}
