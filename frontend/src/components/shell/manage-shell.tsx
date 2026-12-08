'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, EyeOff, X } from 'lucide-react';
import { CourtlyLogo } from '@/components/courtly-logo';
import { Button } from '@/components/ui/button';
import { EmptyState, Loading, PageHeader } from '@/components/ui/surface';
import type { Me, MyClubRole } from '@/lib/contract';
import { clubWorkspaceHref, coachingHref, may, runsAClub, usesClubTools, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { AccountMenu } from './account-menu';
import { ClubMenu } from './club-menu';
import { itemAt, visible } from './club-nav';
import { ClubSwitcher } from './club-switcher';
import { ClubTabBar } from './club-tab-bar';
import { RequireSignIn } from './require-sign-in';
import { SkipLink } from './skip-link';

const RoleContext = createContext<MyClubRole | null>(null);
/** Gives club screens a role outside the club tools, as the Coaching page does. */
export const ClubRoleProvider = RoleContext.Provider;
/** The signed-in person's role at the club in the address bar. */
export function useClubRole() {
  const role = useContext(RoleContext);
  if (!role) throw new Error('useClubRole only works inside /manage/[slug]');
  return role;
}

/**
 * The club workspace: a professional tool, not the player site (owner decision, 2026-12-08).
 * A wide screen has an ink sidebar with the club, its menu and the account; a phone has an ink
 * bar on top and the daily tools at the bottom, with More for the whole menu.
 */
export function ManageShell({ slug, children }: { slug: string; children: ReactNode }) {
  return <RequireSignIn><Shell slug={slug}>{children}</Shell></RequireSignIn>;
}

function Shell({ slug, children }: { slug: string; children: ReactNode }) {
  const { me } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const backToMore = useRef(false);
  // Closed with Escape or its own button, the menu gives the focus back to More once More shows again.
  const closeMenu = () => { backToMore.current = true; setOpen(false); };
  useEffect(() => {
    if (open) closeButton.current?.focus();
    else if (backToMore.current) moreButton.current?.focus();
    backToMore.current = false;
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') closeMenu(); };
    // On a wide screen the menu is always beside the page, so nothing may stay
    // switched off behind it when a phone is turned or a window made wider.
    const wide = window.matchMedia('(min-width: 64rem)');
    const widened = () => { if (wide.matches) setOpen(false); };
    document.addEventListener('keydown', close); wide.addEventListener('change', widened);
    return () => { document.removeEventListener('keydown', close); wide.removeEventListener('change', widened); };
  }, [open]);
  const base = `/manage/${slug}`;
  const role = me?.clubs.find(club => club.slug === slug);
  // Someone who only coaches works from the Coaching page; links and emails still say /manage.
  const coachOnly = role !== undefined && !usesClubTools(role);
  useEffect(() => {
    if (coachOnly) router.replace(coachingHref(slug, pathname.slice(base.length), window.location.search));
  }, [coachOnly, router, slug, pathname, base]);
  if (!me || coachOnly) return <Loading />;
  if (!role) return <NotOnTeam me={me} />;
  // Someone can type an address their menu does not show. The API refuses
  // anyway; this says so in words before the page tries.
  const here = itemAt(pathname, base);
  const allowed = !here || visible(role, here);
  const unread = me.unreadNotifications;
  const bell = <Link href="/notifications" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-white">
    <Bell size={20} aria-hidden />{unread > 0 && <span aria-hidden className="absolute right-1.5 top-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-danger px-1 text-[.6875rem] font-bold text-white ring-2 ring-ink">{Math.min(unread, 99)}</span>}
  </Link>;

  return <RoleContext.Provider value={role}>{/* An open menu covers the page and switches it off, so close it first. */}<SkipLink to="club-page-content" onClick={() => setOpen(false)} />
    <div className="min-h-dvh bg-canvas lg:grid lg:grid-cols-[18rem_1fr]">
      <aside aria-label="Club workspace" className="sticky top-0 hidden h-dvh flex-col bg-ink text-white lg:flex">
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-5">
          <Link href={base} aria-label={`Courtly club tools for ${role.name}`} className="mb-5 flex min-h-11 items-center gap-2 rounded-xl px-2 focus-visible:outline-white">
            <CourtlyLogo light /><span aria-hidden className="ml-auto rounded-full border border-white/20 px-2 py-0.5 text-[.6875rem] font-semibold uppercase tracking-wider text-white/70">Club</span>
          </Link>
          <ClubSwitcher role={role} />
          <div className="mt-6"><ClubMenu role={role} pathname={pathname} unread={unread} /></div>
        </div>
        <div className="border-t border-white/10 p-3"><AccountMenu opensUp showName onInk currentSlug={slug} /></div>
      </aside>

      <div className="min-w-0">
        <header inert={open} className="sticky top-0 z-30 flex min-h-14 items-center gap-1 bg-ink px-3 text-white lg:hidden">
          <div className="mr-auto min-w-0 flex-1"><ClubSwitcher role={role} compact /></div>
          {bell}<AccountMenu onInk currentSlug={slug} />
        </header>
        {/* Covered by the open menu, so nobody can press or tab to what they can't see. */}
        <div inert={open} className="pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-0">
          <div className="mx-auto max-w-6xl px-4 sm:px-8">
            {role.status !== 'LIVE' && <NotPublic role={role} base={base} />}
            <main id="club-page-content" tabIndex={-1} className="py-6 outline-none sm:py-8">{allowed ? children : <PageHeader title="Your role at this club doesn’t include this page" description="Ask the club’s owner if you need it." />}</main>
          </div>
        </div>
        <ClubTabBar ref={moreButton} role={role} pathname={pathname} open={open} onMore={() => setOpen(!open)} />
        {/* Over everything on a phone, top bar and bottom bar included. */}
        <div id="club-menu" role="dialog" aria-modal="true" aria-labelledby="club-menu-title" hidden={!open}
          className="fixed inset-0 z-[55] flex flex-col bg-ink text-white lg:hidden">
          <div className="flex min-h-14 shrink-0 items-center gap-2 border-b border-white/10 px-3 pt-[env(safe-area-inset-top)]">
            <h2 id="club-menu-title" className="mr-auto min-w-0 truncate px-1 font-semibold">{role.name}</h2>
            <button ref={closeButton} type="button" onClick={closeMenu} aria-label="Close menu" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-white"><X size={22} aria-hidden /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-5">
            <ClubMenu role={role} pathname={pathname} unread={unread} onNavigate={() => setOpen(false)} />
          </div>
        </div>
      </div>
    </div>
  </RoleContext.Provider>;
}

/** Players can't see the club yet, or not any more. The team still works as usual. */
function NotPublic({ role, base }: { role: MyClubRole; base: string }) {
  const suspended = role.status === 'SUSPENDED';
  const settings = may(role, 'SETTINGS');
  return <div className={cn('mt-4 flex flex-wrap items-start gap-3 rounded-2xl border p-4 text-sm leading-relaxed sm:mt-6', suspended ? 'border-danger/25 bg-danger-soft' : 'border-warning/25 bg-warning-soft')}>
    <span aria-hidden className={cn('grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface', suspended ? 'text-danger' : 'text-warning')}><EyeOff size={18} /></span>
    <div className="min-w-[min(100%,12rem)] flex-1 text-ink">
      <p className="font-semibold">{suspended ? 'Your club is hidden from players' : 'Your club isn’t public yet'}</p>
      <p className="text-muted">{suspended ? 'Your team can still use every tool here.' : !settings ? 'Its owner is still setting it up. You can already look around.' : 'Finish setting up, then publish your club.'}</p>
    </div>
    {settings && <Button asChild size="sm" variant="outline" className="shrink-0 self-center"><Link href={`${base}/settings`}>{suspended ? 'See why' : 'Finish setting up'}</Link></Button>}
  </div>;
}

function NotOnTeam({ me }: { me: Me }) {
  return <main id="club-page-content" tabIndex={-1} className="mx-auto max-w-xl px-4 py-16 outline-none">
    <Link href="/" aria-label="Courtly home" className="mb-8 inline-flex min-h-11 items-center"><CourtlyLogo /></Link>
    <EmptyState title="You’re not on this club’s team" action={runsAClub(me)
      ? <Button asChild><Link href={clubWorkspaceHref(me)}>Go to your club tools</Link></Button>
      : <Link href="/clubs" className="font-semibold underline">See clubs</Link>}>Ask the club owner to invite {me.user.email}.</EmptyState>
  </main>;
}
