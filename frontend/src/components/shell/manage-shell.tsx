'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Banknote, Bell, CalendarDays, CreditCard, ExternalLink, GraduationCap, LayoutDashboard, Map, Menu, Package, Radio, ReceiptText, Settings, UserCog, UserRound, Users, Wallet, X } from 'lucide-react';
import { CourtlyLogo } from '@/components/courtly-logo';
import { Badge, EmptyState, Loading, Notice, PageHeader } from '@/components/ui/surface';
import { AccountMenu } from './account-menu';
import { RequireSignIn } from './require-sign-in';
import { SkipLink } from './skip-link';
import type { ClubPermission, MyClubRole } from '@/lib/contract';
import { coachingHref, may, usesClubTools, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

type Item = { path: string; label: string; icon: typeof Map; needs?: ClubPermission[]; coach?: boolean };
/** Every club tool, and who sees it in the menu and may open its page. `needs` is any one of the permissions;
 * `coach` also shows it to coaches. No `needs` means everyone on the team. */
const groups: Array<{ label: string; items: Item[] }> = [
  { label: 'Every day', items: [
    { path: '', label: 'Today', icon: LayoutDashboard },
    { path: '/live', label: 'Tables now', icon: Radio, needs: ['BOOKINGS'] },
    { path: '/calendar', label: 'Calendar', icon: CalendarDays },
    { path: '/players', label: 'Players', icon: Users, needs: ['PLAYERS'] },
    { path: '/my-pay', label: 'My pay', icon: Banknote, needs: [], coach: true },
    { path: '/my-coach-page', label: 'My coach page', icon: UserRound, needs: [], coach: true },
  ] },
  { label: 'Money', items: [
    { path: '/orders', label: 'Sales', icon: ReceiptText, needs: ['MONEY'] },
    { path: '/coach-pay', label: 'Coach pay', icon: Wallet, needs: ['MONEY'] },
    { path: '/payments', label: 'Online payment', icon: CreditCard, needs: ['MONEY'] },
  ] },
  { label: 'Set up', items: [
    { path: '/tables', label: 'Outlets and tables', icon: Map, needs: ['CATALOGUE'] },
    { path: '/classes', label: 'Classes and 1-1', icon: GraduationCap, needs: ['CATALOGUE'] },
    { path: '/top-ups', label: 'Credit top-ups and memberships', icon: Package, needs: ['CATALOGUE'] },
    { path: '/team', label: 'Coaches and staff', icon: UserCog, needs: ['TEAM'] },
    { path: '/settings', label: 'Club page and rules', icon: Settings, needs: ['SETTINGS'] },
  ] },
];
const visible = (role: MyClubRole, item: Item) => !item.needs || (item.coach && role.isCoach) || item.needs.some(permission => role.permissions.includes(permission));

const RoleContext = createContext<MyClubRole | null>(null);
/** Gives club screens a role outside the club tools, as the Coaching page does. */
export const ClubRoleProvider = RoleContext.Provider;
/** The signed-in person's role at the club in the address bar. */
export function useClubRole() {
  const role = useContext(RoleContext);
  if (!role) throw new Error('useClubRole only works inside /manage/[slug]');
  return role;
}

export function ManageShell({ slug, children }: { slug: string; children: ReactNode }) {
  return <RequireSignIn><Shell slug={slug}>{children}</Shell></RequireSignIn>;
}

function Shell({ slug, children }: { slug: string; children: ReactNode }) {
  const { me } = useSession();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); menuButton.current?.focus(); } };
    // On a wide screen the menu is always beside the page, so nothing may stay
    // switched off behind it when a phone is turned or a window made wider.
    const wide = window.matchMedia('(min-width: 64rem)');
    const widened = () => { if (wide.matches) setOpen(false); };
    document.addEventListener('keydown', close); wide.addEventListener('change', widened);
    return () => { document.removeEventListener('keydown', close); wide.removeEventListener('change', widened); };
  }, [open]);
  const router = useRouter();
  const base = `/manage/${slug}`;
  const role = me?.clubs.find(club => club.slug === slug);
  // Someone who only coaches works from the Coaching page; links and emails still say /manage.
  const coachOnly = role !== undefined && !usesClubTools(role);
  useEffect(() => {
    if (coachOnly) router.replace(coachingHref(slug, pathname.slice(base.length), window.location.search));
  }, [coachOnly, router, slug, pathname, base]);
  if (!me || coachOnly) return <Loading />;
  if (!role) return <main className="mx-auto max-w-xl px-4 py-16"><EmptyState title="You’re not on this club’s team" action={<Link href="/clubs" className="font-semibold underline">See clubs</Link>}>Ask the club owner to invite {me.user.email}.</EmptyState></main>;
  const isOpen = (path: string) => (path ? pathname === base + path || pathname.startsWith(`${base}${path}/`) : pathname === base);
  // Someone can type an address their menu does not show. The API refuses
  // anyway; this says so in words before the page tries.
  const here = groups.flatMap(group => group.items).find(item => isOpen(item.path));
  const allowed = !here || visible(role, here);
  const nav = <nav aria-label="Club tools" className="space-y-6" onClick={() => setOpen(false)}>
    {groups.map(group => ({ ...group, items: group.items.filter(item => visible(role, item)) })).filter(group => group.items.length).map(group => <div key={group.label}>
      <p className="px-3 text-xs font-semibold text-muted">{group.label}</p>
      <ul className="mt-1.5 space-y-0.5">{group.items.map(({ path, label, icon: Icon }) => {
        const active = isOpen(path);
        return <li key={path}><Link href={base + path} aria-current={active ? 'page' : undefined} className={cn('flex min-h-10 items-center gap-3 rounded-lg px-3 pointer-coarse:min-h-11 text-sm font-medium', active ? 'bg-brand text-brand-ink' : 'hover:bg-sunken')}><Icon size={18} aria-hidden />{label}</Link></li>;
      })}</ul>
    </div>)}
    <div className="border-t border-line pt-4"><ul className="space-y-0.5 text-sm">
      <li><Link href={`/c/${slug}`} className="flex min-h-10 items-center gap-3 rounded-lg px-3 pointer-coarse:min-h-11 text-muted hover:bg-sunken"><ExternalLink size={18} aria-hidden />See club page</Link></li>
      <li><Link href="/notifications" className="flex min-h-10 items-center gap-3 rounded-lg px-3 pointer-coarse:min-h-11 text-muted hover:bg-sunken"><Bell size={18} aria-hidden />Notifications{me.unreadNotifications > 0 && <Badge tone="danger">{me.unreadNotifications} new</Badge>}</Link></li>
    </ul></div>
  </nav>;
  return <RoleContext.Provider value={role}>{/* An open menu covers the page and switches it off, so close it first. */}<SkipLink to="club-page-content" onClick={() => setOpen(false)} /><div className="lg:grid lg:min-h-dvh lg:grid-cols-[17rem_1fr]">
    {/* Every club tools page keeps the account menu at the foot of the menu: the same one the player side has. */}
    <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface lg:flex">
      <div className="min-h-0 flex-1 overflow-y-auto p-4"><Link href="/" aria-label="Courtly home" className="mb-1 block px-3 py-2"><CourtlyLogo /></Link>
        <p className="px-3 text-xs font-semibold text-muted">Club tools</p><p className="mb-6 px-3 font-semibold wrap-anywhere">{role.name}</p>{nav}</div>
      <div className="border-t border-line p-3"><AccountMenu opensUp showName currentSlug={slug} /></div>
    </aside>
    <div className="min-w-0">
      <header className="sticky top-0 z-50 flex h-14 items-center gap-2 border-b border-line bg-surface px-4 lg:hidden"><p className="mr-auto min-w-0 leading-tight"><span className="block text-xs font-semibold text-muted">Club tools</span><span className="block truncate font-semibold">{role.name}</span></p>
        <AccountMenu currentSlug={slug} />
        <button ref={menuButton} type="button" aria-expanded={open} aria-controls="club-menu" onClick={() => setOpen(!open)} className="flex min-h-11 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-semibold hover:bg-sunken">{open ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}Menu</button></header>
      {/* Under the bar that stays on screen, however far down the page someone is. */}
      <div id="club-menu" hidden={!open} className="fixed inset-x-0 bottom-0 top-14 z-40 overflow-y-auto overscroll-contain bg-surface p-4 lg:hidden">{nav}</div>
      {/* Covered by the open menu, so nobody can press or tab to what they can't see. */}
      <div inert={open}>{role.status !== 'LIVE' && <div className="px-4 pt-4 sm:px-8"><Notice tone="warning" title={role.status === 'SUSPENDED' ? 'Your club is hidden from players' : 'Your club isn’t public yet'}>
        {role.status === 'SUSPENDED' && may(role, 'SETTINGS') ? <>Your team can still use every tool here. <Link href={`${base}/settings`} className="font-semibold underline">See why</Link></>
          : role.status === 'SUSPENDED' ? 'Your team can still use every tool here.' : !may(role, 'SETTINGS') ? 'Its owner is still setting it up. You can already look around.' : <>Finish <Link href={`${base}/settings`} className="font-semibold underline">setting up</Link>, then publish your club.</>}</Notice></div>}
      <main id="club-page-content" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-6 outline-none sm:px-8 sm:py-8">{allowed ? children : <PageHeader title="Your role at this club doesn’t include this page" description="Ask the club’s owner if you need it." />}</main></div>
    </div>
  </div></RoleContext.Provider>;
}
