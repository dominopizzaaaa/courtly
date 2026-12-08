'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { BadgeCheck, CalendarDays, ChevronDown, GraduationCap, LogOut, Search, UserRound, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { errorMessage } from '@/lib/api';
import type { MyClubRole } from '@/lib/contract';
import { usesClubTools, useSession } from '@/lib/session';
import { cn, initials } from '@/lib/utils';

const playing = [
  { href: '/clubs', label: 'Find a club', icon: Search },
  { href: '/bookings', label: 'My bookings', icon: CalendarDays },
  { href: '/wallet', label: 'Credits', icon: Wallet },
  { href: '/account', label: 'Account settings', icon: UserRound },
];
const roleWord = (club: MyClubRole) => (club.isOwner ? 'Owner' : club.isCoach ? 'Coach and staff' : 'Staff');
const row = 'flex min-h-10 w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left text-sm font-medium hover:bg-sunken pointer-coarse:min-h-11';

/**
 * The same menu in the corner of every page, player side and club tools alike: who is
 * signed in, every club they work at, their own bookings and credits, and signing out.
 * A disclosure rather than an ARIA menu, because it holds ordinary links.
 */
export function AccountMenu({ opensUp = false, showName = false, currentSlug, className }: {
  /** At the foot of the club tools' sidebar. */ opensUp?: boolean; showName?: boolean; currentSlug?: string; className?: string;
}) {
  const { me, signOut } = useSession();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    // Pressing or tabbing anywhere else puts it away.
    const away = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('focusin', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); };
  }, [open]);
  if (!me) return null;
  const runs = me.clubs.filter(usesClubTools);
  const coaches = me.clubs.some(club => club.isCoach);
  const close = () => setOpen(false);
  async function leave() {
    setLeaving(true);
    try { await signOut(); } catch (cause) { toast.error(errorMessage(cause)); setLeaving(false); }
  }
  return <div ref={root} className={cn('relative', opensUp ? 'w-full' : 'shrink-0', className)}
    onKeyDown={event => { if (event.key !== 'Escape' || !open) return; event.stopPropagation(); close(); button.current?.focus(); }}>
    <button ref={button} type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}
      className={cn('flex min-h-11 max-w-full items-center gap-2 rounded-xl px-1.5 text-sm font-semibold hover:bg-sunken', opensUp && 'w-full px-3')}>
      <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-bold text-ink">{initials(me.user.name)}</span>
      {showName && <span aria-hidden className="min-w-0 flex-1 truncate text-left">{me.user.name}</span>}
      <span className="sr-only">Your account: {me.user.name}</span>
      <ChevronDown size={16} aria-hidden className={cn('shrink-0 text-muted transition-transform', open !== opensUp && 'rotate-180')} />
    </button>
    <div id={panelId} hidden={!open} className={cn('absolute z-50 max-h-[min(32rem,calc(100dvh-5rem))] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-2 shadow-lg',
      opensUp ? 'inset-x-0 bottom-full mb-2' : 'right-0 top-full mt-2 w-72 max-w-[calc(100vw-2rem)]')}>
      <div className="px-3 pb-2 pt-1"><p className="wrap-anywhere font-semibold">{me.user.name}</p><p className="break-all text-sm text-muted">{me.user.email}</p></div>
      {runs.length > 0 && <Group label="Club tools">{runs.map(club => <li key={club.slug}>
        <Link href={`/manage/${club.slug}`} onClick={close} aria-current={club.slug === currentSlug ? 'page' : undefined} className={cn(row, club.slug === currentSlug && 'bg-sunken')}>
          <BadgeCheck size={18} aria-hidden className="shrink-0 text-muted" /><span className="min-w-0"><span className="block wrap-anywhere">{club.name}</span><span className="block text-xs font-normal text-muted">{roleWord(club)}</span></span>
        </Link></li>)}</Group>}
      {coaches && <Group label="Coaching"><li><Link href="/coaching" onClick={close} className={row}><GraduationCap size={18} aria-hidden className="shrink-0 text-muted" />Requests, sessions and pay</Link></li></Group>}
      <Group label="Playing">{playing.map(({ href, label, icon: Icon }) => <li key={href}>
        <Link href={href} onClick={close} className={row}><Icon size={18} aria-hidden className="shrink-0 text-muted" />{label}</Link></li>)}</Group>
      <div className="mt-1 border-t border-line pt-1">
        <button type="button" disabled={leaving} onClick={() => void leave()} className={cn(row, 'disabled:opacity-60')}><LogOut size={18} aria-hidden className="shrink-0 text-muted" />{leaving ? 'Signing out…' : 'Sign out'}</button>
      </div>
    </div>
  </div>;
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return <div className="mt-1 border-t border-line pt-2"><p id={id} className="px-3 pb-1 text-xs font-semibold text-muted">{label}</p><ul aria-labelledby={id} className="space-y-0.5">{children}</ul></div>;
}
