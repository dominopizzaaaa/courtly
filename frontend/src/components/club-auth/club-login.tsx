'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ClubAuthShell } from './club-auth-shell';
import { textLink } from '@/components/auth/auth-shell';
import { LoginFields, useLogin } from '@/components/auth/use-login';
import { Button } from '@/components/ui/button';
import { Loading } from '@/components/ui/surface';
import { signInHref, signInReturnPath } from '@/lib/account-security';
import { clubSignInDestination } from '@/lib/club-auth';
import { CLUB_SIGNUP_PATH } from '@/lib/club-paths';
import type { Me } from '@/lib/contract';
import { useSession } from '@/lib/session';

/** Sign in to a club: straight to its workspace, or a plain word when the account runs none. */
export function ClubLogin() {
  const router = useRouter();
  const { me } = useSession();
  const next = signInReturnPath(useSearchParams().get('next'));
  // Pressed sign in here, so the answer is for this page, not the effect below.
  const [signedInHere, setSignedInHere] = useState(false);
  const leave = (account: Me) => {
    const destination = clubSignInDestination(next, account);
    if (destination) router.replace(destination);
    return destination !== null;
  };
  const login = useLogin(next, account => { setSignedInHere(true); return leave(account); });
  const destination = me ? clubSignInDestination(next, me) : null;
  // Someone already signed in who runs a club goes straight to it.
  useEffect(() => { if (destination && !login.busy && !signedInHere) router.replace(destination); }, [destination, login.busy, signedInHere, router]);

  if (me && !destination) return <ClubAuthShell title="This account doesn’t run a club yet"
    description={<p>You’re signed in as <span className="break-all font-semibold text-ink">{me.user.email}</span>. Set up a club with this account, or carry on as a player.</p>}>
    <div className="grid gap-3">
      <Button asChild size="lg" className="w-full"><Link href={CLUB_SIGNUP_PATH}>Set up a club</Link></Button>
      <Button asChild size="lg" variant="outline" className="w-full"><Link href="/">Go to the player site</Link></Button>
    </div>
    <p className="mt-6 text-sm leading-relaxed text-muted">On a club’s team already? Its owner invites you by email. Open that invitation while signed in with the address it was sent to.</p>
  </ClubAuthShell>;
  if (me) return <ClubAuthShell title="Opening your club"><Loading label="One moment…" /></ClubAuthShell>;

  return <ClubAuthShell title="Sign in to your club" description="Your calendar, tables, players and money are waiting.">
    <LoginFields login={login} />
    <div className="mt-6 space-y-2 text-sm">
      <p><Link href={signInHref(next, '/forgot-password')} className={`${textLink} tap`}>Forgot your password?</Link></p>
      <p className="text-muted">New to Courtly? <Link href={CLUB_SIGNUP_PATH} className={`${textLink} tap-around text-ink`}>Set up your club</Link></p>
    </div>
    <p className="mt-8 border-t border-line pt-5 text-sm text-muted">Playing, not running a club? <Link href={signInHref(next)} className={`${textLink} tap-around text-ink`}>Player sign in</Link></p>
  </ClubAuthShell>;
}
