'use client';

import Link from 'next/link';
import { forwardRef } from 'react';
import { Menu } from 'lucide-react';
import type { MyClubRole } from '@/lib/contract';
import { cn } from '@/lib/utils';
import { dailyTabs, isAt } from './club-nav';

const tab = 'flex min-h-14 flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-center text-xs font-medium focus-visible:outline-white';

/** A phone's bottom bar in the club tools: the daily tools this role may open, then More for everything else. */
export const ClubTabBar = forwardRef<HTMLButtonElement, { role: MyClubRole; pathname: string; open: boolean; onMore: () => void }>(({ role, pathname, open, onMore }, more) => {
  const base = `/manage/${role.slug}`;
  const tabs = dailyTabs(role);
  const onATab = tabs.some(item => isAt(pathname, base, item.path));
  // While More is open it covers this bar, so nobody reaches the same links twice. `inert` takes it out
  // at once; `invisible` alone waits for the delay `keyboard-away` puts on hiding.
  return <nav aria-label="Daily tools" inert={open} className={cn('fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-ink pb-[env(safe-area-inset-bottom)] text-white keyboard-away lg:hidden', open && 'invisible')}>
    <ul className="grid" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
      {tabs.map(({ path, label, icon: Icon }) => {
        const active = isAt(pathname, base, path);
        return <li key={path}><Link href={base + path} aria-current={active ? 'page' : undefined} className={cn(tab, active ? 'text-white' : 'text-white/65')}>
          <span aria-hidden className={cn('grid h-7 w-12 max-w-full place-items-center rounded-full transition-colors', active && 'bg-white/15')}><Icon size={20} /></span>
          <span className="max-w-full wrap-anywhere">{label}</span>
        </Link></li>;
      })}
      <li><button ref={more} type="button" aria-expanded={open} aria-controls="club-menu" onClick={onMore} className={cn(tab, 'w-full', onATab ? 'text-white/65' : 'text-white')}>
        <span aria-hidden className={cn('grid h-7 w-12 max-w-full place-items-center rounded-full transition-colors', !onATab && 'bg-white/15')}><Menu size={20} /></span>More
      </button></li>
    </ul>
  </nav>;
});
ClubTabBar.displayName = 'ClubTabBar';
