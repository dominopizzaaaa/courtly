'use client';

import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { Badge, EmptyState, Loading, LoadError } from '@/components/ui/surface';
import { query } from '@/lib/api';
import { confirmHref, isBookableDate, lastDate } from '@/lib/booking/choices';
import { useChoices } from '@/lib/booking/use-choices';
import type { ClassSession, ClubSite } from '@/lib/contract';
import { useApi } from '@/lib/use-api';
import { addDaysKey, dateKey, money, shortDateKey, timeRange } from '@/lib/utils';

const PAGE_DAYS = 14;
const mine = { CONFIRMED: 'You’re booked', REQUESTED: 'Waiting for the club', AWAITING_PAYMENT: 'Not paid yet', CANCELLED: null } as const;

/** Every class date for two weeks, day by day. */
export function ClassTimetable({ club, today }: { club: ClubSite; today: string }) {
  const [params, set] = useChoices();
  const asked = params.get('from');
  const from = asked && /^\d{4}-\d{2}-\d{2}$/u.test(asked) && isBookableDate(club, today, asked) ? asked : today;
  const type = club.classTypes.some(item => item.id === params.get('class')) ? params.get('class')! : '';
  // Said once for the class on screen, not again for every date.
  const about = (club.classTypes.length === 1 ? club.classTypes[0] : club.classTypes.find(item => item.id === type))?.description;
  const sessions = useApi<ClassSession[]>(`/public/clubs/${club.slug}/classes${query({ from, days: PAGE_DAYS })}`);
  const shown = (sessions.data ?? []).filter(session => !type || session.classTypeId === type);
  const days = [...new Set(shown.map(session => dateKey(session.startAt, club.timezone)))].sort();
  const end = addDaysKey(from, PAGE_DAYS - 1);
  const later = addDaysKey(from, PAGE_DAYS);
  const earlier = addDaysKey(from, -PAGE_DAYS) < today ? today : addDaysKey(from, -PAGE_DAYS);
  return <div>
    {club.classTypes.length > 1 && <Segmented label="Class" className="mb-5" value={type} options={[{ value: '', label: 'All classes' }, ...club.classTypes.map(item => ({ value: item.id, label: item.name }))]} onChange={id => set({ class: id || null })} />}
    {about && <p className="-mt-1 mb-6 max-w-2xl whitespace-pre-line text-muted">{about}</p>}
    <div className="mb-4 flex items-center justify-between gap-3">
      <h2 aria-live="polite" className="text-lg font-semibold tracking-tight">{shortDateKey(from)} to {shortDateKey(end)}</h2>
      <div className="flex gap-1">
        <Button variant="outline" size="icon" aria-label="Earlier classes" disabled={from <= today} onClick={() => set({ from: earlier === today ? null : earlier })}><ChevronLeft size={18} aria-hidden /></Button>
        <Button variant="outline" size="icon" aria-label="Later classes" disabled={later > lastDate(club, today)} onClick={() => set({ from: later })}><ChevronRight size={18} aria-hidden /></Button>
      </div>
    </div>
    {sessions.loading ? <Loading label="Loading classes…" /> : sessions.error && !sessions.data ? <LoadError message={sessions.error} retry={() => void sessions.reload()} />
      : !days.length ? <EmptyState title="No classes in these two weeks" action={later <= lastDate(club, today) && <Button variant="outline" onClick={() => set({ from: later })}>See the next two weeks</Button>}>{type ? 'Try another class or later dates.' : 'The club hasn’t added any dates here.'}</EmptyState>
        : <div className="space-y-8">{days.map(day => <section key={day} aria-labelledby={`day-${day}`}>
          <h3 id={`day-${day}`} className="mb-2 text-sm font-semibold text-muted">{shortDateKey(day)}</h3>
          <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">{shown.filter(session => dateKey(session.startAt, club.timezone) === day).map(session =>
            <Session key={session.bookingId} club={club} session={session} day={day} />)}</ul>
        </section>)}</div>}
  </div>;
}

function Session({ club, session, day }: { club: ClubSite; session: ClassSession; day: string }) {
  const type = club.classTypes.find(item => item.id === session.classTypeId);
  const state = session.myPlaceStatus && mine[session.myPlaceStatus];
  const name = type?.name ?? 'Class';
  const range = timeRange(session.startAt, session.endAt, club.timezone);
  return <li className="grid gap-x-5 gap-y-3 p-4 sm:grid-cols-[11rem_1fr_auto] sm:items-center sm:px-5">
    <p className="font-semibold tabular-nums">{range}</p>
    <div className="min-w-0">
      <p className="font-semibold">{name}</p>
      <p className="text-sm text-muted">{[type?.level, type?.ageGroup, session.coach && `with ${session.coach.name}`, club.outlets.length > 1 && session.outletName].filter(Boolean).join(' · ')}</p>
      {session.requiresApproval && !state && <p className="text-sm text-muted">The club approves each booking</p>}
      {(state || session.myGuests.length > 0) && <p className="mt-2 flex flex-wrap gap-1.5">{state && <Badge tone="brand">{state}</Badge>}{session.myGuests.map(name => <Badge key={name} tone="brand">{name} has a place</Badge>)}</p>}
    </div>
    <div className="flex items-center justify-between gap-4 sm:justify-end">
      <div className="sm:text-right"><p className="font-semibold">{money(session.price, club.currency)}</p>
        <p className="text-sm text-muted">{session.placesLeft === 0 ? 'Full' : session.placesLeft === 1 ? '1 place left' : `${session.placesLeft} places left`}</p></div>
      {session.placesLeft > 0
        ? <Button asChild variant={state ? 'outline' : 'default'}><Link href={confirmHref(club.slug, { kind: 'CLASS', bookingId: session.bookingId }, day)} aria-label={`${state ? 'Add someone to' : 'Book'} ${name}, ${shortDateKey(day)}, ${range}`}>{state ? 'Add someone' : 'Book'}</Link></Button>
        : !state && <Button disabled>Full</Button>}
    </div>
  </li>;
}
