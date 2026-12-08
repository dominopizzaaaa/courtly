'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarPage } from '@/components/calendar/calendar-page';
import { TodayPage } from '@/components/calendar/today-page';
import { MyPayPage } from '@/components/manage-money/coach-pay-detail';
import { MyCoachPageForm } from '@/components/setup/team/my-coach-page';
import { ClubRoleProvider } from '@/components/shell/manage-shell';
import { EmptyState, Loading, PageHeader } from '@/components/ui/surface';
import { useSession } from '@/lib/session';
import { cn } from '@/lib/utils';

const tabs = [
  { key: 'today', label: 'Today', Page: TodayPage },
  { key: 'calendar', label: 'Calendar', Page: CalendarPage },
  { key: 'pay', label: 'My pay', Page: MyPayPage },
  { key: 'card', label: 'Coach card', Page: MyCoachPageForm },
] as const;

/**
 * Everything a coach does, on the player side: requests to answer, sessions, booking a
 * player, pay and their coach card. The same screens as the club tools, given the coach's
 * role at the club chosen in the address. Club tools are for owners and staff.
 */
export function CoachingPage() {
  const { me } = useSession();
  const router = useRouter();
  const search = useSearchParams();
  if (!me) return <Loading />;
  const clubs = me.clubs.filter(club => club.isCoach);
  if (!clubs.length) {
    return <><PageHeader title="Coaching" /><EmptyState title="You don’t coach at a club yet" action={<Link href="/clubs" className="font-semibold underline tap-around">Find a club</Link>}>
      Open a club’s page and press Ask to coach here. Once the club accepts, your requests, sessions, pay and coach card are here.</EmptyState></>;
  }
  const role = clubs.find(club => club.slug === search.get('club')) ?? clubs[0];
  const tab = tabs.find(item => item.key === search.get('tab')) ?? tabs[0];
  const href = (key: string, slug = role.slug) => `/coaching?${new URLSearchParams({ club: slug, ...(key !== 'today' && { tab: key }) })}`;
  return <>
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      {clubs.length > 1
        ? <label className="flex items-center gap-2 text-sm font-semibold text-muted">Coaching at
          <select className="!w-auto max-w-full text-ink" value={role.slug} onChange={event => router.push(href(tab.key, event.target.value))}>
            {clubs.map(club => <option key={club.slug} value={club.slug}>{club.name}</option>)}</select></label>
        : <p className="text-sm font-semibold text-muted">Coaching at <span className="text-ink wrap-anywhere">{role.name}</span></p>}
      {clubs.length === 1 && role.status === 'LIVE' && <Link href={`/c/${role.slug}`} className="text-sm font-semibold underline tap-around">See club page</Link>}
    </div>
    {/* Four equal tabs that all fit a 320px phone, so none hides off the edge; with enlarged
        text they wrap onto two rows instead of scrolling sideways. */}
    <nav aria-label="Coaching" className="mb-6 border-b border-line">
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,4.25rem),1fr))] sm:flex sm:gap-1">{tabs.map(item => <li key={item.key}>
        <Link href={href(item.key)} aria-current={item.key === tab.key ? 'page' : undefined}
          className={cn('-mb-px flex min-h-11 items-center justify-center border-b-2 px-1.5 py-1 text-center text-sm leading-tight font-semibold sm:inline-flex sm:px-3', item.key === tab.key ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink')}>{item.label}</Link>
      </li>)}</ul>
    </nav>
    {/* A new club starts its screens afresh. */}
    <ClubRoleProvider key={role.slug} value={role}><tab.Page /></ClubRoleProvider>
  </>;
}
