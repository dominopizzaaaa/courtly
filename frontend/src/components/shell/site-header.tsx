'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Bell, CalendarDays, Search, UserRound, Wallet } from 'lucide-react';
import { CourtlyLogo } from '@/components/courtly-logo';
import { Button } from '@/components/ui/button';
import { signInHref } from '@/lib/account-security';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

const playerLinks = [
  { href: '/clubs', label: 'Clubs', icon: Search },
  { href: '/bookings', label: 'My bookings', icon: CalendarDays },
  { href: '/wallet', label: 'Credits', icon: Wallet },
  { href: '/account', label: 'Account', icon: UserRound },
];
/** Short windows, and any window zoomed in a lot, need the whole height for the page. */
const scrollsAway = '[@media(max-height:30rem)]:static';
const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The player side: a top bar, plus a bottom bar on phones when signed in. */
export function SiteHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { me } = useSession();
  const links = me ? playerLinks : playerLinks.slice(0, 1);
  return <>
    <a href="#content" className="sr-only fixed left-3 top-3 z-50 rounded-lg bg-surface px-4 py-3 font-semibold shadow-lg focus:not-sr-only focus:fixed focus:px-4 focus:py-3">Skip to content</a>
    <header className={cn('sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur', scrollsAway)}>
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:px-6">
        <Link href="/" aria-label="Courtly home" className="mr-auto shrink-0"><CourtlyLogo /></Link>
        <nav aria-label="Main" className={cn('min-w-0 items-center gap-1', me ? 'hidden md:flex' : 'flex')}>
          {links.map(link => <Link key={link.href} href={link.href} aria-current={isActive(pathname, link.href) ? 'page' : undefined}
            className={cn('shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium hover:bg-sunken', isActive(pathname, link.href) ? 'bg-sunken text-ink' : 'text-muted')}>{link.label}</Link>)}
          {me?.clubs.map(club => <Link key={club.slug} href={`/manage/${club.slug}`} title={club.name} className="min-w-12 max-w-56 truncate rounded-lg bg-brand-soft px-3 py-2 text-sm font-semibold">{club.name}</Link>)}
        </nav>
        {me ? <Link href="/notifications" aria-label={me.unreadNotifications ? `Notifications, ${me.unreadNotifications} unread` : 'Notifications'} className="relative grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted hover:bg-sunken">
          <Bell size={20} aria-hidden />{me.unreadNotifications > 0 && <span aria-hidden className="absolute right-1.5 top-1.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-danger px-1 text-[.6875rem] font-bold text-white">{Math.min(me.unreadNotifications, 99)}</span>}
        </Link>
          : me === null && <Button asChild size="sm"><Link href={pathname === '/' ? '/login' : signInHref(pathname)} onClick={event => {
            // Choices live in the query string, and they must survive signing in.
            if (!window.location.search || event.metaKey || event.ctrlKey) return;
            event.preventDefault(); router.push(signInHref(pathname + window.location.search));
          }}>Sign in</Link></Button>}
      </div>
    </header>
    {me && <nav aria-label="Main" className={cn('fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden', scrollsAway)}><ul className="grid grid-cols-4">
      {playerLinks.map(({ href, label, icon: Icon }) => <li key={href}><Link href={href} aria-current={isActive(pathname, href) ? 'page' : undefined}
        className={cn('flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium', isActive(pathname, href) ? 'text-brand' : 'text-muted')}><Icon size={20} aria-hidden />{label}</Link></li>)}
    </ul></nav>}
  </>;
}
