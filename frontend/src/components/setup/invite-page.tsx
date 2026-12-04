'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Loading, Notice } from '@/components/ui/surface';
import { signInHref } from '@/lib/account-security';
import { apiPost } from '@/lib/api';
import type { InvitePreview, Me } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { shortDate } from '@/lib/utils';
import { permissionCopy } from './team/permissions';
import { useSave } from './use-save';

/** What someone is being asked to join, readable before they have an account. */
export function InvitePage({ token }: { token: string }) {
  const { me, setMe, signOut } = useSession();
  const router = useRouter();
  const save = useSave();
  // Wait for the session: an invitation opened from an alert needs it.
  const invite = useApi<InvitePreview>(me === undefined ? null : `/public/invites/${encodeURIComponent(token)}`);
  const here = `/invite/${encodeURIComponent(token)}`;
  if (me === undefined || invite.loading) return <Loading />;
  if (!invite.data) return <main className="mx-auto max-w-xl px-4 py-12"><EmptyState title="This invitation can’t be opened" action={me ? <Button asChild variant="outline"><Link href="/bookings">Go to my bookings</Link></Button> : <Button asChild><Link href={signInHref(here)}>Sign in</Link></Button>}>{invite.error}</EmptyState></main>;
  const { clubName, email, isCoach, permissions, expiresAt } = invite.data;
  const access = permissionCopy.filter(item => permissions.includes(item.value));
  const wrongPerson = me && me.user.email !== email;
  const accept = () => save.run(async () => {
    const before = new Set(me?.clubs.map(club => club.slug));
    const next = await apiPost<Me>(`/invites/${encodeURIComponent(token)}/accept`);
    setMe(next);
    const joined = next.clubs.find(club => !before.has(club.slug)) ?? next.clubs.find(club => club.name === clubName);
    router.replace(joined ? `/manage/${joined.slug}` : '/bookings');
  }, `You’ve joined ${clubName}`);
  return <main className="mx-auto max-w-xl px-4 py-8 sm:py-12"><Card className="p-6 sm:p-8">
    <p className="text-sm font-semibold text-muted">Invitation</p><h1 className="mt-1 text-2xl font-semibold tracking-tight">Join {clubName} as {isCoach ? 'a coach' : 'staff'}</h1>
    <div className="mt-5 space-y-3">{isCoach && <p>You’ll have a coach card on the club’s page. Players can book you, and you see your own sessions and pay.</p>}
      {access.length > 0 && <div><p className="font-medium">{isCoach ? 'You can also manage:' : 'You can manage:'}</p><ul className="mt-2 space-y-2">{access.map(item => <li key={item.value} className="text-sm"><span className="font-medium">{item.label}.</span> <span className="text-muted">{item.hint.split('. ')[0]}.</span></li>)}</ul></div>}</div>
    <p className="mt-5 text-sm text-muted">For {email}, until {shortDate(expiresAt)}. You keep playing and booking with the same account.</p>
    {save.error && <Notice tone="danger" className="mt-5">{save.error}</Notice>}
    <div className="mt-6 space-y-3">
      {!me ? <><Button asChild size="lg" className="w-full"><Link href={signInHref(here)}>Sign in to accept</Link></Button><Button asChild size="lg" variant="outline" className="w-full"><Link href={signInHref(here, '/signup')}>Create an account</Link></Button><p className="text-center text-sm text-muted">Use {email}. You’ll come straight back here.</p></>
        : wrongPerson ? <><Notice tone="warning" title="This is for another email address">You’re signed in as {me.user.email}. Sign out, then open this link again and use {email}. Or ask the club to invite {me.user.email}.</Notice><Button variant="outline" className="w-full" onClick={() => void signOut()}>Sign out</Button></>
          : <Button size="lg" className="w-full" busy={save.busy} onClick={() => void accept()}>Join {clubName}</Button>}
    </div></Card></main>;
}
