'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronsUpDown, LayoutGrid, Plus } from 'lucide-react';
import type { MyClubRole } from '@/lib/contract';
import { usesClubTools, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { ClubMark, StatusPill } from './club-identity';
import { roleWord } from './club-nav';

const row = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left text-sm font-medium hover:bg-sunken';

/**
 * Which club these tools are for, on the ink panel: its mark, name and whether players can see it.
 * Someone who runs more than one club presses it to switch; a disclosure, because it holds links.
 */
export function ClubSwitcher({ role, compact = false }: { role: MyClubRole; /** The phone's top bar. */ compact?: boolean }) {
  const { me } = useSession();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('focusin', away);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('focusin', away); };
  }, [open]);
  const clubs = me?.clubs.filter(usesClubTools) ?? [];
  const identity = <>
    <ClubMark club={role} size={compact ? 'sm' : 'md'} />
    <span className="min-w-0 flex-1 text-left">
      <span className={cn('block font-semibold leading-snug text-white', compact ? 'truncate text-sm' : 'wrap-anywhere')}>{role.name}</span>
      {!compact && <StatusPill status={role.status} className="mt-1" />}
    </span>
  </>;
  if (clubs.length < 2) return <div className={cn('flex min-w-0 items-center gap-3', compact ? 'py-1' : 'rounded-2xl bg-white/6 p-3')}>{identity}</div>;
  const close = () => setOpen(false);
  return <div ref={root} className="relative min-w-0"
    onKeyDown={event => { if (event.key !== 'Escape' || !open) return; event.stopPropagation(); close(); button.current?.focus(); }}>
    <button ref={button} type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}
      className={cn('flex w-full min-w-0 items-center gap-3 text-white transition-colors hover:bg-white/10 focus-visible:outline-white', compact ? 'min-h-11 rounded-xl px-1.5' : 'rounded-2xl bg-white/6 p-3')}>
      {identity}<span className="sr-only">. Switch club</span>
      <ChevronsUpDown size={16} aria-hidden className="shrink-0 text-white/70" />
    </button>
    <div id={panelId} hidden={!open} className={cn('absolute z-50 mt-2 max-h-[min(28rem,calc(100dvh-6rem))] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-2 text-ink shadow-xl',
      compact ? 'left-0 w-72 max-w-[calc(100vw-2rem)]' : 'inset-x-0')}>
      <p id={`${panelId}-label`} className="px-2.5 pb-1 pt-1.5 text-xs font-semibold text-muted">Your clubs</p>
      <ul aria-labelledby={`${panelId}-label`} className="space-y-0.5">{clubs.map(club => <li key={club.slug}>
        <Link href={`/manage/${club.slug}`} onClick={close} aria-current={club.slug === role.slug ? 'page' : undefined} className={cn(row, club.slug === role.slug && 'bg-sunken')}>
          <ClubMark club={club} size="sm" />
          <span className="min-w-0 flex-1"><span className="block wrap-anywhere font-semibold">{club.name}</span><span className="block text-xs text-muted">{roleWord(club)}</span></span>
          {club.slug === role.slug && <Check size={16} aria-hidden className="shrink-0" />}
        </Link></li>)}</ul>
      <div className="mt-1 space-y-0.5 border-t border-line pt-1">
        <Link href="/manage" onClick={close} className={row}><LayoutGrid size={18} aria-hidden className="shrink-0 text-muted" />All your clubs</Link>
        <Link href="/for-clubs/signup" onClick={close} className={row}><Plus size={18} aria-hidden className="shrink-0 text-muted" />Set up another club</Link>
      </div>
    </div>
  </div>;
}
