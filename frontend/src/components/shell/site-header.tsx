'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeft, Bell, CalendarDays, Search, UserRound, Wallet } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { CourtlyLogo, CourtlyMark } from '@/components/courtly-logo';
import { Button } from '@/components/ui/button';
import { signInHref } from '@/lib/account-security';
import type { Wallet as ClubWallet } from '@/lib/contract';
import type { Me } from '@/lib/contract';
import { clubWorkspaceHref, runsAClub, usesClubTools, useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { cn, credits } from '@/lib/utils';
import { AccountMenu } from './account-menu';
import { SkipLink } from './skip-link';

const playerLinks = [
  { href: '/clubs', label: 'Clubs', icon: Search },
  { href: '/bookings', label: 'My bookings', icon: CalendarDays },
  { href: '/wallet', label: 'Credits', icon: Wallet },
  { href: '/account', label: 'Account', icon: UserRound },
];
/** Short windows, and any window zoomed in a lot, need the whole height for the page. */
const scrollsAway = '[@media(max-height:30rem)]:static';
const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The player side: a top bar, plus a bottom bar on phones when signed in. Someone who runs a club
 * sees none of the player menus here, only the way back to their club tools (owner decision, 2026-12-08). */
export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { me } = useSession();
  // Until we know who this is, show no menu at all rather than the player's to a club.
  if (me === undefined) return <><SkipLink to="content" /><header className={cn('sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur', scrollsAway)}>
    <div className="mx-auto flex h-16 max-w-6xl items-center px-4 sm:px-6"><Link href="/" aria-label="Courtly home" className="flex min-h-11 shrink-0 items-center"><CourtlyLogo /></Link></div>
  </header></>;
  if (me && runsAClub(me)) return <ClubAccountHeader me={me} />;
  const clubSlug = /^\/c\/([^/]+)/u.exec(pathname)?.[1];
  // Account settings live in the account menu at the top, the same menu club tools have.
  const coaches = me?.clubs.some(club => club.isCoach) ?? false;
  const links = me ? [...playerLinks.slice(0, 3), ...(coaches ? [{ href: '/coaching', label: 'Coaching' }] : [])] : playerLinks.slice(0, 1);
  // Nobody here runs a club: someone who only coaches has the Coaching page instead of club tools.
  // Phones keep four tabs: Coaching opens from Account, so Account stays lit there.
  const tabActive = (href: string) => isActive(pathname, href) || (href === '/account' && isActive(pathname, '/coaching'));
  return <>
    <SkipLink to="content" />
    <header className={cn('sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur', scrollsAway)}>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Link href="/" aria-label="Courtly home" className="mr-auto flex min-h-11 shrink-0 items-center"><CourtlyLogo /></Link>
        <nav aria-label="Main" className={cn('min-w-0 items-center gap-1', me ? 'hidden md:flex' : 'flex')}>
          {links.map(link => <Link key={link.href} href={link.href} aria-current={isActive(pathname, link.href) ? 'page' : undefined}
            className={cn('inline-flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-lg px-3 text-sm font-medium hover:bg-sunken pointer-coarse:min-h-11', isActive(pathname, link.href) ? 'bg-sunken text-ink' : 'text-muted')}>{link.label}</Link>)}
        </nav>
        {me && clubSlug && <ClubCredits key={`${me.user.id}:${clubSlug}`} slug={clubSlug} pathname={pathname} />}
        {me ? <><Link href="/notifications" aria-label={me.unreadNotifications ? `Notifications, ${me.unreadNotifications} unread` : 'Notifications'} className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-sunken">
          <Bell size={20} aria-hidden />{me.unreadNotifications > 0 && <span aria-hidden className="absolute right-1.5 top-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-danger px-1 text-[.6875rem] font-bold text-white">{Math.min(me.unreadNotifications, 99)}</span>}
        </Link>{/* Phones reach the same from Account in the bottom bar. */}<AccountMenu className="hidden md:block" /></>
          : me === null && <Button asChild size="sm"><Link href={pathname === '/' ? '/login' : signInHref(pathname)} onClick={event => {
            // Choices live in the query string, and they must survive signing in.
            if (!window.location.search || event.metaKey || event.ctrlKey) return;
            event.preventDefault(); router.push(signInHref(pathname + window.location.search));
          }}>Sign in</Link></Button>}
      </div>
    </header>
    {me && <nav aria-label="Main" className={cn('fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] keyboard-away md:hidden', scrollsAway)}><ul className="grid grid-cols-4">
      {playerLinks.map(({ href, label, icon: Icon }) => <li key={href}><Link href={href} aria-current={isActive(pathname, href) ? 'page' : undefined}
        className={cn('flex min-h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-center text-xs font-medium', tabActive(href) ? 'text-brand' : 'text-muted')}><Icon size={20} aria-hidden className="shrink-0" /><span className="max-w-full wrap-anywhere">{label}</span></Link></li>)}
    </ul></nav>}
  </>;
}

/** A club account on a player page, such as its own club page: back to work, its alerts and its account. */
function ClubAccountHeader({ me }: { me: Me }) {
  const clubs = me.clubs.filter(usesClubTools);
  const label = clubs.length === 1 ? `Back to ${clubs[0]!.name}` : 'Your club tools';
  return <>
    <SkipLink to="content" />
    <header className={cn('sticky top-0 z-40 border-b border-white/10 bg-ink text-white', scrollsAway)}>
      <div className="mx-auto flex min-h-16 max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Link href={clubWorkspaceHref(me)} aria-label="Courtly club tools" className="mr-auto flex min-h-11 shrink-0 items-center rounded-xl focus-visible:outline-white">
          {/* A phone keeps the room for the way back. */}<span className="sm:hidden"><CourtlyMark light /></span><span className="hidden sm:inline-flex"><CourtlyLogo light /></span></Link>
        <Link href={clubWorkspaceHref(me)} title={label} className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-xl bg-white px-3 text-sm font-semibold text-ink shadow-sm transition-colors hover:bg-white/90 focus-visible:outline-white">
          <ArrowLeft size={16} aria-hidden className="shrink-0" /><span className="truncate">{label}</span>
        </Link>
        <Link href="/notifications" aria-label={me.unreadNotifications ? `Notifications, ${me.unreadNotifications} unread` : 'Notifications'} className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-white">
          <Bell size={20} aria-hidden />{me.unreadNotifications > 0 && <span aria-hidden className="absolute right-1.5 top-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-danger px-1 text-[.6875rem] font-bold text-white ring-2 ring-ink">{Math.min(me.unreadNotifications, 99)}</span>}
        </Link>
        <AccountMenu onInk />
      </div>
    </header>
  </>;
}

function ClubCredits({ slug, pathname }: { slug: string; pathname: string }) {
  const { data, error, reload } = useApi<ClubWallet>(`/clubs/${slug}/wallet`);
  const previousPath = useRef(pathname);
  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    void reload();
  }, [pathname, reload]);

  if (!data || error) return null;
  return <Link href="/wallet" className="inline-flex min-h-11 min-w-0 items-center rounded-xl bg-sunken px-2 text-sm font-semibold text-ink hover:underline">
    <span className="wrap-anywhere">{credits(data.balance)}<span className="sr-only"> at {data.club.name}. View wallet</span></span>
  </Link>;
}
