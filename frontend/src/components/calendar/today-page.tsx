'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Loading, LoadError, PageHeader } from '@/components/ui/surface';
import type { BookingOptions, CalendarBooking, ClubToday } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { dateKey, money, shortDate, shortDateKey } from '@/lib/utils';
import { AnswerRequest } from './answer-request';
import { BookingRow } from './booking-block';
import { BookingDialog } from './booking-dialog';
import { BookingDrawer } from './booking-drawer';
import { minuteOn, SLOT, waitingPlaces, type NewBooking } from './shared';
import { WithOptions } from './with-options';

export const TodayPage = () => <WithOptions>{options => <Today options={options} />}</WithOptions>;

/** What needs someone now, then the day ahead. Each part appears only for the
 * people whose role covers it. */
function Today({ options }: { options: BookingOptions }) {
  const role = useClubRole();
  const { timezone, currency } = options;
  const desk = may(role, 'BOOKINGS');
  const { data, error, reload } = useApi<ClubToday>(`/clubs/${role.slug}/manage/today`, { refreshMs: 120_000 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<NewBooking | null>(null);
  const today = dateKey(new Date(), timezone);
  const base = `/manage/${role.slug}`;
  const row = (booking: CalendarBooking) => <BookingRow key={booking.id} booking={booking} timezone={timezone} onOpen={() => setOpenId(booking.id)} />;
  const start = () => setDraft({ outletId: options.outlets[0].id, date: today, minute: Math.min(1410, Math.ceil(minuteOn(new Date().toISOString(), today, timezone) / SLOT) * SLOT), tableIds: [] });

  return <>
    <PageHeader title="Today" description={shortDateKey(today)} actions={(desk || role.isCoach) && <Button onClick={start}><Plus size={18} aria-hidden />{desk ? 'New booking' : 'Book a 1-1'}</Button>} />
    {!data ? (error ? <LoadError message={error} retry={() => void reload()} /> : <Loading />) : <div className="space-y-8">
      {(desk || role.isCoach) && <Section title="Waiting for an answer" count={data.requests.length}>{data.requests.length
        ? <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">{data.requests.flatMap(booking => waitingPlaces(booking).map(place => <li key={place.id} className="rounded-2xl border border-warning bg-surface p-5"><AnswerRequest slug={role.slug} booking={booking} place={place} timezone={timezone} onDone={() => void reload()} /></li>))}</ul>
        : <p className="text-muted">Nothing to answer.</p>}</Section>}
      {(data.takenThisMonth !== null || data.owedToCoaches !== null) && <div className="grid gap-3 sm:grid-cols-2">
        {data.takenThisMonth !== null && <Figure label="Taken this month" value={money(data.takenThisMonth, currency)} href={`${base}/orders`} link="See sales" />}
        {data.owedToCoaches !== null && <Figure label="Owed to coaches" value={money(data.owedToCoaches, currency)} href={`${base}/coach-pay`} link="See coach pay" />}</div>}
      {role.isCoach && <Section title="Your next sessions">{data.mySessions.length ? <ByDay bookings={data.mySessions} today={today} timezone={timezone} row={row} /> : <p className="text-muted">You have no sessions in the next 7 days.</p>}</Section>}
      {desk && <DeskDay sessions={data.sessionsToday} row={row} calendar={`${base}/calendar`} />}
      {!desk && !role.isCoach && data.takenThisMonth === null && <EmptyState title={`Welcome to ${role.name}`}>Use the menu to open the tools you have access to.</EmptyState>}
    </div>}
    {draft && <BookingDialog options={options} start={draft} onClose={() => setDraft(null)} onBooked={() => { setDraft(null); void reload(); }} />}
    {openId && <BookingDrawer key={openId} bookingId={openId} options={options} onClose={() => setOpenId(null)} onChanged={() => void reload()} />}
  </>;
}

const Section = ({ title, count, children, action }: { title: string; count?: number; children: ReactNode; action?: ReactNode }) =>
  <section><div className="mb-3 flex items-baseline justify-between gap-3"><h2 className="text-lg font-semibold">{title}{count ? ` (${count})` : ''}</h2>{action}</div>{children}</section>;
const Figure = ({ label, value, href, link }: { label: string; value: string; href: string; link: string }) =>
  <Card className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-sm text-muted">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p></div><Link href={href} className="-my-2 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-2">{link}</Link></Card>;

function DeskDay({ sessions, row, calendar }: { sessions: CalendarBooking[]; row: (booking: CalendarBooking) => ReactNode; calendar: string }) {
  const [all, setAll] = useState(false);
  const now = Date.now();
  const coached = sessions.filter(booking => booking.kind !== 'TABLE');
  const tables = sessions.filter(booking => booking.kind === 'TABLE');
  const left = tables.filter(booking => Date.parse(booking.endAt) > now);
  const shown = all ? tables : left.slice(0, 8);
  const toCalendar = <Link href={calendar} className="-my-2 inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-2">Open calendar</Link>;
  if (!sessions.length) return <EmptyState title="Nothing booked today" action={toCalendar}>Bookings show up here as they come in.</EmptyState>;
  return <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-2">
    <Section title="Classes and 1-1 today" action={toCalendar}>{coached.length ? <div className="space-y-2">{coached.map(row)}</div> : <p className="text-muted">None today.</p>}</Section>
    <Section title="Table bookings today" count={tables.length}>{shown.length ? <div className="space-y-2">{shown.map(row)}</div> : <p className="text-muted">{tables.length ? 'All finished for today.' : 'None today.'}</p>}
      {shown.length < tables.length && !all && <Button variant="ghost" className="mt-2" onClick={() => setAll(true)}>Show all {tables.length}</Button>}</Section>
  </div>;
}

function ByDay({ bookings, today, timezone, row }: { bookings: CalendarBooking[]; today: string; timezone: string; row: (booking: CalendarBooking) => ReactNode }) {
  const days = [...new Set(bookings.map(booking => dateKey(booking.startAt, timezone)))];
  return <div className="space-y-4">{days.map(day => { const its = bookings.filter(booking => dateKey(booking.startAt, timezone) === day); return <div key={day}><h3 className="mb-2 text-sm font-semibold text-muted">{day === today ? 'Today' : shortDate(its[0].startAt, timezone)}</h3><div className="space-y-2">{its.map(row)}</div></div>; })}</div>;
}
