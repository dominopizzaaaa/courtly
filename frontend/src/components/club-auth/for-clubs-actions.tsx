'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { onInkPrimary, onInkQuiet } from './on-ink';
import { CLUB_LOGIN_PATH, CLUB_SIGNUP_PATH } from '@/lib/club-paths';
import { clubWorkspaceHref, runsAClub, useSession } from '@/lib/session';

/** The top bar's actions: someone who already runs a club goes back to it. */
export function ForClubsActions() {
  const { me } = useSession();
  if (me && runsAClub(me)) return <Button asChild variant="outline" className={onInkPrimary}><Link href={clubWorkspaceHref(me)}>Open your club</Link></Button>;
  return <div className="flex items-center gap-2">
    <Button asChild variant="ghost" className={onInkQuiet}><Link href={CLUB_LOGIN_PATH}>Sign in</Link></Button>
    <Button asChild variant="outline" className={`${onInkPrimary} max-sm:hidden`}><Link href={CLUB_SIGNUP_PATH}>Set up your club</Link></Button>
  </div>;
}
