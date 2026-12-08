import type { MyClubRole } from '@/lib/contract';
import { cn, initials } from '@/lib/utils';
import { statusTone, statusWord } from './club-nav';

/** A club's logo, or its initials on a tile when it has none. Decorative: its name is always beside it. */
export function ClubMark({ club, size = 'md' }: { club: Pick<MyClubRole, 'name' | 'logoUrl'>; size?: 'sm' | 'md' | 'lg' }) {
  const box = { sm: 'h-8 w-8 rounded-lg text-xs', md: 'h-10 w-10 rounded-xl text-sm', lg: 'h-14 w-14 rounded-2xl text-lg' }[size];
  return club.logoUrl
    ? <img src={club.logoUrl} alt="" className={cn('shrink-0 bg-surface object-cover', box)} />
    : <span aria-hidden className={cn('grid shrink-0 place-items-center bg-brand-soft font-bold text-ink', box)}>{initials(club.name)}</span>;
}

const pill = { success: 'bg-success-soft text-success', warning: 'bg-warning-soft text-warning', danger: 'bg-danger-soft text-danger' } as const;
const dot = { success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger' } as const;
/** Whether players can see the club: Live, Not public yet or Hidden. Readable on ink and on white. */
export function StatusPill({ status, className }: { status: MyClubRole['status']; className?: string }) {
  const tone = statusTone(status);
  return <span className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold', pill[tone], className)}>
    <span aria-hidden className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dot[tone])} />{statusWord(status)}
  </span>;
}
