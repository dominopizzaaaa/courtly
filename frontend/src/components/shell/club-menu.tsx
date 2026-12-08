'use client';

import Link from 'next/link';
import { Bell, ExternalLink } from 'lucide-react';
import type { MyClubRole } from '@/lib/contract';
import { cn } from '@/lib/utils';
import { groupsFor, isAt } from './club-nav';

/** One line of the menu on the ink panel. The focus ring is white there: the club's colour would vanish. */
export const inkRow = 'flex min-h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:outline-white pointer-coarse:min-h-11';

/** The club tools menu, grouped, on the ink panel: the sidebar on a wide screen and More on a phone. */
export function ClubMenu({ role, pathname, unread, onNavigate }: { role: MyClubRole; pathname: string; unread: number; onNavigate?: () => void }) {
  const base = `/manage/${role.slug}`;
  return <nav aria-label="Club tools" className="space-y-6" onClick={onNavigate}>
    {groupsFor(role).map(group => <div key={group.label}>
      <p className="px-3 text-xs font-semibold uppercase tracking-wider text-white/60">{group.label}</p>
      <ul className="mt-2 space-y-0.5">{group.items.map(({ path, label, icon: Icon }) => {
        const active = isAt(pathname, base, path);
        return <li key={path}><Link href={base + path} aria-current={active ? 'page' : undefined}
          className={cn(inkRow, 'relative', active ? 'bg-white text-ink shadow-sm' : 'text-white/80 hover:bg-white/10 hover:text-white')}>
          <Icon size={18} aria-hidden className={cn('shrink-0', active ? 'text-ink' : 'text-white/60')} /><span className="min-w-0 wrap-anywhere">{label}</span>
        </Link></li>;
      })}</ul>
    </div>)}
    <div className="border-t border-white/10 pt-4"><ul className="space-y-0.5">
      <li><Link href={`/c/${role.slug}`} className={cn(inkRow, 'text-white/80 hover:bg-white/10 hover:text-white')}><ExternalLink size={18} aria-hidden className="shrink-0 text-white/60" />View club page</Link></li>
      <li><Link href="/notifications" className={cn(inkRow, 'text-white/80 hover:bg-white/10 hover:text-white')}><Bell size={18} aria-hidden className="shrink-0 text-white/60" /><span className="flex-1">Notifications</span>
        {unread > 0 && <span className="rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-white">{unread > 99 ? '99+' : unread}<span className="sr-only"> new</span></span>}</Link></li>
    </ul></div>
  </nav>;
}
