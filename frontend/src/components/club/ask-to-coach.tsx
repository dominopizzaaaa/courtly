'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { FormDialog } from '@/components/setup/form-dialog';
import { useSave } from '@/components/setup/use-save';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/form';
import { signInHref } from '@/lib/account-security';
import { apiDelete, apiPost } from '@/lib/api';
import type { MyCoachRequest } from '@/lib/contract';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { shortDate } from '@/lib/utils';

/**
 * "Coach here?" at the foot of a club's page. Asking never makes anyone a coach:
 * the club's team accepts or declines it on Coaches and staff.
 */
export function AskToCoach({ slug, clubName }: { slug: string; clubName: string }) {
  const { me } = useSession();
  const pathname = usePathname();
  const role = me?.clubs.find(club => club.slug === slug);
  // The club's own team, and anyone still loading, sees nothing here.
  const asks = me && !role;
  const path = `/clubs/${slug}/coach-request`;
  const request = useApi<MyCoachRequest | null>(asks ? path : null);
  const [asking, setAsking] = useState(false);
  const withdraw = useSave();

  if (me === undefined || (me && role && !role.isCoach) || (asks && request.loading)) return null;
  const box = (body: ReactNode) => <section aria-labelledby="coach-here" className="rounded-2xl border border-line bg-surface p-5">
    <h2 id="coach-here" className="font-semibold">Coach table tennis?</h2>{body}</section>;

  if (me === null) return box(<p className="mt-1 text-sm text-muted"><Link href={signInHref(pathname)} className="font-semibold text-ink underline tap-around">Sign in</Link> to ask {clubName} to add you as a coach.</p>);
  if (role?.isCoach) return box(<p className="mt-1 text-sm text-muted">You coach here. <Link href={`/coaching?club=${slug}&tab=card`} className="font-semibold text-ink underline tap-around">Edit your coach card</Link></p>);
  // A page the club's team previews before it is live has nothing to ask yet.
  if (request.error) return null;
  const mine = request.data;
  if (mine?.status === 'PENDING') {
    return box(<><p className="mt-1 text-sm text-muted">You asked {clubName} on {shortDate(mine.createdAt)}. They’ll let you know, here and by email.</p>
      {withdraw.error && <p role="alert" className="mt-2 text-sm text-danger">{withdraw.error}</p>}
      <Button variant="outline" size="sm" className="mt-4" busy={withdraw.busy} onClick={() => void withdraw.run(async () => request.setData(await apiDelete<MyCoachRequest>(path)), 'Request taken back')}>Take back my request</Button></>);
  }
  if (mine?.status === 'DECLINED' && mine.askAgainFrom) {
    return box(<p className="mt-1 text-sm text-muted">{clubName} isn’t taking on coaches from your request right now. You can ask again from {shortDate(mine.askAgainFrom)}.</p>);
  }
  return box(<>
    <p className="mt-1 text-sm text-muted">Ask {clubName} to add you as a coach. If they accept, players can book you once the club sets your price, and you get your own coach card and pay.</p>
    {!me.user.emailVerified && <p className="mt-2 text-sm text-muted">First confirm your email address from your <Link href="/account" className="font-semibold text-ink underline tap-around">account</Link>, so the club can reach you.</p>}
    <Button className="mt-4" disabled={!me.user.emailVerified} onClick={() => setAsking(true)}>Ask to coach here</Button>
    {asking && <AskDialog path={path} clubName={clubName} onClose={() => setAsking(false)} onAsked={asked => { setAsking(false); request.setData(asked); }} />}
  </>);
}

function AskDialog({ path, clubName, onClose, onAsked }: { path: string; clubName: string; onClose: () => void; onAsked: (asked: MyCoachRequest) => void }) {
  const [message, setMessage] = useState('');
  const save = useSave();
  return <FormDialog open onClose={onClose} title={`Ask to coach at ${clubName}`} description="The club sees your name, email address and this note, and decides." saveLabel="Send request" save={save}
    onSave={() => void save.run(async () => onAsked(await apiPost<MyCoachRequest>(path, { message })), 'Request sent')}>
    <Field label="A note for the club" optional hint="Your experience, who you teach, languages, when you’re free">
      <textarea rows={5} value={message} onChange={event => setMessage(event.target.value)} maxLength={500} />
    </Field>
  </FormDialog>;
}
