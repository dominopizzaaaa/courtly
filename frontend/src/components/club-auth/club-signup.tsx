'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ClubAuthShell } from './club-auth-shell';
import { ClubSteps } from './club-steps';
import { textLink } from '@/components/auth/auth-shell';
import { SignupFields, useSignup } from '@/components/auth/use-signup';
import { useLookAgainOnReturn } from '@/components/email-verification-notice';
import { ClubFields, useCreateClub, type NewClub } from '@/components/setup/create-club';
import { SessionLoading } from '@/components/shell/require-sign-in';
import { useUnsaved } from '@/components/shell/unsaved-guard';
import { Button } from '@/components/ui/button';
import { Loading, Notice } from '@/components/ui/surface';
import { isAccountEmailAvailable, resendAccountEmailVerification } from '@/lib/account-api';
import { errorMessage } from '@/lib/api';
import { keepClubDraft, ownedClubMembershipIds, readClubDraft, type ClubDraft } from '@/lib/club-draft';
import { CLUB_LOGIN_PATH } from '@/lib/club-paths';
import type { Me } from '@/lib/contract';
import { setClubWaitsForEmail } from '@/lib/email-verification';
import { useSession } from '@/lib/session';

const EMAIL_FIRST = 'EMAIL_VERIFICATION_REQUIRED';

/** You, your club, and confirming the email when Courtly can send one. Then the setup checklist. */
export function ClubSignup() {
  const { me } = useSession();
  // Assume email works until the API says otherwise, as the rest of the site does.
  const [emailAvailable, setEmailAvailable] = useState(true);
  useEffect(() => {
    let current = true;
    void isAccountEmailAvailable().then(value => { if (current) setEmailAvailable(value); });
    return () => { current = false; };
  }, []);
  if (me === undefined) return <ClubAuthShell title="Set up your club"><SessionLoading /></ClubAuthShell>;
  if (me === null) return <YouStep withEmail={emailAvailable} />;
  return <ClubStep key={me.user.id} me={me} emailAvailable={emailAvailable} />;
}

function YouStep({ withEmail }: { withEmail: boolean }) {
  // Signing up sets the session; the page then moves on to the club by itself.
  const signup = useSignup(() => undefined);
  return <ClubAuthShell title="Set up your club" above={<ClubSteps current="you" withEmail={withEmail} />}
    description="First, you. One Courtly account runs your club, and books tables as a player too.">
    <SignupFields signup={signup} signIn={CLUB_LOGIN_PATH} submitLabel="Continue" />
    <div className="mt-6 space-y-2 text-sm text-muted">
      <p>Already run a club here? <Link href={CLUB_LOGIN_PATH} className={`${textLink} tap-around text-ink`}>Sign in</Link></p>
      <p>Joining a club’s team? Ask its owner for an invitation instead.</p>
    </div>
  </ClubAuthShell>;
}

function ClubStep({ me, emailAvailable }: { me: Me; emailAvailable: boolean }) {
  const { refresh, signOut } = useSession();
  const userId = me.user.id;
  // A club typed before the email was confirmed waits in this tab for one press.
  const [draft, setDraft] = useState(() => readClubDraft(userId));
  const [club, setClub] = useState<NewClub>(() => draft ? { name: draft.name, address: draft.address } : { name: '', address: '' });
  // A club already made only lacks its address: that is the club step's "Try again".
  const [waiting, setWaiting] = useState(draft !== null && draft.slug === null);
  const keepSlug = useCallback((slug: string, typed: NewClub) => keepClubDraft(userId, { ...typed, slug, ownedMembershipIds: null }), [userId]);
  const creator = useCreateClub(me, draft, keepSlug);
  useLookAgainOnReturn();
  // Only the API knows whether Courtly sends email here, so it alone asks for a confirmed address.
  const mayNeedEmail = emailAvailable && !me.user.emailVerified;
  const step = waiting ? 'email' : 'club';
  useUnsaved(step === 'club' && !creator.busy && creator.slug === null && Boolean(club.name.trim() || club.address.trim()));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await creator.create(club) !== EMAIL_FIRST) return;
    creator.clearFailure();
    const pending: ClubDraft = { ...club, slug: null, ownedMembershipIds: draft?.ownedMembershipIds ?? ownedClubMembershipIds(me) };
    keepClubDraft(userId, pending); setDraft(pending); setClubWaitsForEmail(userId); setWaiting(true);
    void refresh();
  }
  const edit = () => { setWaiting(false); creator.clearFailure(); };
  const steps = <>
    <p className="mb-6 flex flex-wrap items-baseline gap-x-2 text-sm text-muted"><span>Signed in as <span className="font-semibold text-ink wrap-anywhere">{me.user.name}</span>.</span>
      <button type="button" className={`${textLink} tap-around`} onClick={() => void signOut()}>Not you?</button></p>
    <ClubSteps current={step} withEmail={mayNeedEmail || step === 'email'} />
  </>;

  if (creator.existingHref) return <ClubAuthShell title="Your club has been created"><Loading label="Opening your club…" /></ClubAuthShell>;
  if (step === 'email') return <EmailStep me={me} club={club} above={steps} creator={creator} onEdit={edit} confirmed={me.user.emailVerified} />;
  return <ClubAuthShell title="Tell us about your club" above={steps}
    description="Its name and where people play. Next you add your tables, prices and opening hours, then publish when you’re ready.">
    <form className="space-y-5" onSubmit={event => void submit(event)}>
      <ClubFields value={club} onChange={setClub} created={creator.slug !== null} />
      {creator.error && <Notice tone="danger">{creator.error}</Notice>}
      <Button type="submit" size="lg" className="w-full" busy={creator.busy}>{creator.slug ? 'Try again' : 'Create my club'}</Button>
    </form>
    <p className="mt-6 text-sm text-muted">Joining a club’s team? Ask its owner for an invitation instead.</p>
  </ClubAuthShell>;
}

function EmailStep({ me, club, above, creator, onEdit, confirmed }: {
  me: Me; club: NewClub; above: ReactNode; creator: ReturnType<typeof useCreateClub>; onEdit: () => void; confirmed: boolean;
}) {
  const { refresh } = useSession();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; failed: boolean } | null>(null);
  async function resend() {
    setBusy(true); setSaid(null);
    try {
      const { alreadyVerified } = await resendAccountEmailVerification();
      setSaid({ failed: false, text: alreadyVerified ? 'It’s already confirmed.' : 'Sent. Open the newest email and follow its link.' });
      if (alreadyVerified) await refresh();
    } catch (cause) { setSaid({ failed: true, text: errorMessage(cause) }); }
    finally { setBusy(false); }
  }
  // Try to finish at once: the API says whether the address is confirmed.
  async function finish() {
    setSaid(null);
    if (await creator.create(club) !== EMAIL_FIRST) return;
    creator.clearFailure();
    setSaid({ failed: false, text: 'Not confirmed yet. Open the newest email from Courtly and press its link.' });
  }
  const summary = <div className="rounded-2xl border border-line bg-surface p-5">
    <p className="text-sm text-muted">Your club</p>
    <p className="mt-1 text-lg font-semibold wrap-anywhere">{club.name}</p>
    <p className="mt-0.5 text-muted wrap-anywhere">{club.address}</p>
    {!creator.slug && <button type="button" onClick={onEdit} className={`${textLink} tap mt-3 text-sm`}>Change these</button>}
  </div>;

  if (confirmed) return <ClubAuthShell title="Your email is confirmed" above={above} description="One press and your club is ready to set up.">
    {summary}
    <div role="status" className="sr-only">Your email is confirmed.</div>
    {creator.error && <Notice tone="danger" className="mt-5">{creator.error}</Notice>}
    <Button size="lg" className="mt-6 w-full" busy={creator.busy} onClick={() => void creator.create(club)}>{creator.slug ? 'Try again' : 'Create my club'}</Button>
  </ClubAuthShell>;

  return <ClubAuthShell title="Check your inbox" above={above}
    description={<p>We sent a link to <span className="break-all font-semibold text-ink">{me.user.email}</span>. Open it to confirm the address, then come back here. Messages about your club go to this address.</p>}>
    {summary}
    {creator.error && <Notice tone="danger" className="mt-5">{creator.error}</Notice>}
    <p className="mt-5 text-sm leading-relaxed text-muted">Your club is kept in this tab while you look, so finishing takes one press.</p>
    <div className="mt-6 grid gap-3">
      <Button size="lg" className="w-full" busy={creator.busy} disabled={busy} onClick={() => void finish()}>I’ve confirmed it</Button>
      <Button size="lg" variant="outline" className="w-full" busy={busy} disabled={creator.busy} onClick={() => void resend()}>Send the email again</Button>
    </div>
    <p role={said?.failed ? 'alert' : 'status'} className={said ? 'mt-4 font-semibold' : 'sr-only'}>{said?.text}</p>
    <p className="mt-6 text-sm text-muted">No email after a few minutes? Look in spam, or check the address in <Link href="/account" className={`${textLink} tap-around text-ink`}>your account</Link>.</p>
  </ClubAuthShell>;
}
