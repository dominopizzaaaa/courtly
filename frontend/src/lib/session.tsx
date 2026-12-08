'use client';

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, errorMessage } from './api';
import { forgetSignedOutDrafts, loadMe, logoutAccount } from './account-api';
import type { ClubPermission, Me, MyClubRole } from './contract';
import { askToSignIn, finishSignIn, isAskingToSignIn } from './sign-in-coordinator';

type Session = {
  /** undefined while loading, null when signed out. */
  me: Me | null | undefined;
  /** Why we can't tell yet who is signed in. Only ever set while `me` is undefined. */
  problem: string | null;
  setMe: (me: Me | null) => void; refresh: () => Promise<void>; signOut: () => Promise<void>;
};
const SessionContext = createContext<Session | null>(null);
const PersonContext = createContext(0);

/** What the open tabs tell each other: who is signed in now, or null. */
const detailsOf = (me: Me | null | undefined) => me ? JSON.stringify(me.user) : null;

/**
 * Who is signed in, for the whole site. Only a 401 means nobody is. When a
 * session ends on an open page, the person stays shown and is asked to sign in
 * over the page, so what they typed is still there (sign-in-again.tsx).
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, show] = useState<Me | null | undefined>(undefined);
  const [problem, setProblem] = useState<{ message: string } | null>(null);
  const [personTurn, setPersonTurn] = useState(0);
  const known = useRef<Me | null | undefined>(undefined);
  const lastPerson = useRef<string | null>(null);
  const turn = useRef(0);
  const tries = useRef(0);
  const tabs = useRef<BroadcastChannel | null>(null);

  const apply = useCallback((next: Me | null, how: 'here' | 'elsewhere', explicitSignOut = false) => {
    const somebodyElse = next !== null && lastPerson.current !== null && lastPerson.current !== next.user.id;
    if (explicitSignOut || somebodyElse) forgetSignedOutDrafts(lastPerson.current ?? undefined);
    if (next) lastPerson.current = next.user.id;
    if (somebodyElse) setPersonTurn(current => current + 1);
    const news = detailsOf(next) !== detailsOf(known.current) || (next !== null && isAskingToSignIn());
    tries.current = 0;
    known.current = next; show(next); setProblem(null);
    if ((next !== null && news) || explicitSignOut) tabs.current?.postMessage(detailsOf(next));
    if (isAskingToSignIn()) finishSignIn(!next || somebodyElse ? 'someone-else' : how);
  }, []);
  const setMe = useCallback((next: Me | null) => { turn.current += 1; apply(next, 'here', next === null); }, [apply]);

  const check = useCallback(async (whenEnded: () => void) => {
    const current = ++turn.current;
    try {
      const next = await loadMe();
      if (current === turn.current) apply(next, 'elsewhere');
    } catch (cause) {
      if (current !== turn.current) return;
      if (cause instanceof ApiError && cause.status === 401) { if (known.current) whenEnded(); else if (known.current === undefined) apply(null, 'elsewhere'); return; }
      // An outage is not a sign-out: keep whoever was there, and ask again when nobody is known yet.
      if (known.current === undefined) setProblem({ message: errorMessage(cause) });
    }
  }, [apply]);
  const refresh = useCallback(() => check(() => { void askToSignIn(); }), [check]);
  const signOut = useCallback(async () => { await logoutAccount(); setMe(null); window.location.assign('/'); }, [setMe]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    if (!problem) return;
    const again = () => { if (document.visibilityState === 'visible') void refresh(); };
    const timer = setInterval(again, Math.min(2_000 * 2 ** tries.current++, 60_000));
    window.addEventListener('online', again); document.addEventListener('visibilitychange', again);
    return () => { clearInterval(timer); window.removeEventListener('online', again); document.removeEventListener('visibilitychange', again); };
  }, [problem, refresh]);
  useEffect(() => {
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('courtly:session');
    tabs.current = channel;
    channel?.addEventListener('message', ({ data }: MessageEvent<string | null>) => {
      // Null is an explicit sign-out, even while this tab is asking to sign
      // in again. It cancels pending retries and removes this tab's drafts.
      if (data === null) {
        turn.current += 1;
        // Do not echo sign-outs: they are commands, not a failed session check.
        forgetSignedOutDrafts(lastPerson.current ?? undefined);
        apply(null, 'elsewhere');
      }
      else if (isAskingToSignIn() || data !== detailsOf(known.current)) void refresh();
    });
    // The browser's Back button can bring back a page from before someone signed out.
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) void check(() => { if (!isAskingToSignIn()) apply(null, 'elsewhere'); }); };
    window.addEventListener('pageshow', onShow);
    return () => { tabs.current = null; channel?.close(); window.removeEventListener('pageshow', onShow); };
  }, [apply, check, refresh]);

  const value = useMemo(() => ({ me, problem: problem?.message ?? null, setMe, refresh, signOut }), [me, problem, setMe, refresh, signOut]);
  return <SessionContext.Provider value={value}><PersonContext.Provider value={personTurn}>{children}</PersonContext.Provider></SessionContext.Provider>;
}
/** Starts everything inside again when a different person signs in, so nothing
 * one person typed or opened is left for the next one to see or send. */
export const PerPerson = ({ children }: { children: ReactNode }) => <Fragment key={useContext(PersonContext)}>{children}</Fragment>;

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('SessionProvider is missing');
  return session;
}
/** Whether this role opens the club tools. Someone who only coaches has the Coaching page
 * (`/coaching`) instead, which holds everything a coach does. */
export const usesClubTools = (role: MyClubRole) => role.isOwner || role.permissions.length > 0;
/** A club account: someone who runs at least one club, as its owner or staff. They work in the
 * club workspace and never see the player site's menus (owner decision, 2026-12-08). Someone who
 * only coaches is a player with a Coaching page. */
export const runsAClub = (me: Me | null | undefined) => me?.clubs.some(usesClubTools) ?? false;
/** Where a club account starts: its one club's tools, or the list of its clubs. */
export function clubWorkspaceHref(me: Me) {
  const clubs = me.clubs.filter(usesClubTools);
  return clubs.length === 1 ? `/manage/${clubs[0]!.slug}` : '/manage';
}
/** Where a coach's club-tools address lives on the Coaching page, so old links and emails still land. */
export function coachingHref(slug: string, path: string, search = '') {
  const tab = ({ '/calendar': 'calendar', '/my-pay': 'pay', '/my-coach-page': 'card' } as Record<string, string>)[path];
  const params = new URLSearchParams(tab === 'calendar' ? search : '');
  params.delete('club'); params.delete('tab');
  return `/coaching?${new URLSearchParams([['club', slug], ...(tab ? [['tab', tab]] : []), ...params])}`;
}
/** What the screen may offer. The API decides again on every request. */
export const may = (role: MyClubRole, ...permissions: ClubPermission[]) => permissions.some(permission => role.permissions.includes(permission));
