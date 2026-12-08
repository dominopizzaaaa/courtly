'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { Loading, LoadError, Notice, PageHeader } from '@/components/ui/surface';
import { query } from '@/lib/api';
import { coachBookingKeys, readCoachBooking } from '@/lib/booking/coach-booking';
import { closureLabel } from '@/lib/closures';
import type { BookingOptions, CalendarRange } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { addDaysKey, cn, dateKey, monthLabelForKey, shortDateKey } from '@/lib/utils';
import { lookKey } from './booking-block';
import { BookingDialog } from './booking-dialog';
import { BookingDrawer } from './booking-drawer';
import { DateInput } from './date-input';
import { DayGrid } from './day-grid';
import { MoveConfirm } from './move-confirm';
import { NoTables } from './no-tables';
import { isOnDate, mayReschedule, minuteOn, SLOT, tablesOf, type NewBooking, type Reschedule } from './shared';
import { Agenda, WeekView } from './week-view';
import { WithOptions } from './with-options';

const isDate = (text: string) => /^\d{4}-\d{2}-\d{2}$/u.test(text) && Number.isFinite(Date.parse(text));
export const CalendarPage = () => <WithOptions>{options => <Calendar options={options} />}</WithOptions>;

/** The date, view and filters live in the address, so links to a booking work
 * and the back button does what people expect. */
function Calendar({ options }: { options: BookingOptions }) {
  const role = useClubRole();
  const router = useRouter(); const pathname = usePathname(); const search = useSearchParams();
  const { timezone } = options;
  const today = dateKey(new Date(), timezone);
  const asked = search.get('date') ?? '';
  const date = isDate(asked) ? asked : today;
  const view = search.get('view') === 'week' ? 'week' : 'day';
  const outletId = options.outlets.find(outlet => outlet.id === search.get('outlet'))?.id ?? options.outlets[0].id;
  const coachId = options.coaches.find(coach => coach.memberId === search.get('coach'))?.memberId ?? '';
  const openId = search.get('booking');
  const desk = may(role, 'BOOKINGS');
  const mayCreate = desk || role.isCoach;
  // A coach who picked a table to coach a player on the club's page lands here
  // with the booking form open on what they picked (lib/booking/coach-booking.ts).
  const [draft, setDraft] = useState<NewBooking | null>(() => mayCreate ? readCoachBooking(search, options) : null);
  const [dropped, setDropped] = useState<Reschedule | null>(null);
  // The address follows a moment later. A second press starts from the first.
  const latest = useRef(new URLSearchParams(search));
  useEffect(() => { latest.current = new URLSearchParams(search); }, [search]);
  const go = (change: Record<string, string | null>) => {
    const next = new URLSearchParams(latest.current);
    for (const [key, value] of Object.entries(change)) if (value) next.set(key, value); else next.delete(key);
    latest.current = next;
    router.replace(`${pathname}${next.size ? `?${next}` : ''}`, { scroll: false });
  };

  const monday = addDaysKey(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  const dates = view === 'week' ? Array.from({ length: 7 }, (_, index) => addDaysKey(monday, index)) : [date];
  const { data, error, loading, reload } = useApi<CalendarRange>(
    `/clubs/${role.slug}/manage/calendar${query({ from: dates[0], to: dates.at(-1), outletId, memberId: coachId })}`, { refreshMs: 120_000 });
  const bookings = data?.bookings ?? [];
  /** The next half hour today, otherwise 10 am. */
  const usualMinute = (day: string) => day === today ? Math.min(1410, Math.ceil(minuteOn(new Date().toISOString(), today, timezone) / SLOT) * SLOT) : 600;
  const create = (day: string, minute = usualMinute(day), tableIds: string[] = []) => setDraft({ outletId, date: day, minute, tableIds });
  const step = (direction: 1 | -1) => { const from = latest.current.get('date') ?? ''; go({ date: addDaysKey(isDate(from) ? from : today, direction * (view === 'week' ? 7 : 1)) }); };
  // Back or a reload never opens the form again once it was closed.
  const closeDraft = () => { if (latest.current.has('book')) go(Object.fromEntries(coachBookingKeys.map(key => [key, null]))); };
  const show = (startAt: string) => { const day = dateKey(startAt, timezone); if (!dates.includes(day)) go({ date: day }); };

  return <>
    <PageHeader title="Calendar" actions={mayCreate && <Button onClick={() => create(date)}><Plus size={18} aria-hidden />{desk ? 'New booking' : 'Book a 1-1'}</Button>} />
    {/* On a phone the day arrows and the date fill one row and the view and filters the next, so the
        bookings start high on the screen; `Today` then sits beside the date it brings back. */}
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <div className="flex w-full flex-wrap items-center gap-1 sm:w-auto"><Button variant="outline" size="icon" aria-label={view === 'week' ? 'Earlier week' : 'Earlier day'} onClick={() => step(-1)}><ChevronLeft size={18} aria-hidden /></Button>
        <DateInput aria-label="Date" className="min-w-0 flex-1 basis-32 sm:!w-40 sm:flex-none" value={date} wait={700} onChange={day => go({ date: day })} />
        <Button variant="outline" size="icon" aria-label={view === 'week' ? 'Later week' : 'Later day'} onClick={() => step(1)}><ChevronRight size={18} aria-hidden /></Button>
        {date !== today && <Button variant="ghost" className="hidden sm:inline-flex" onClick={() => go({ date: null })}>Today</Button>}</div>
      <div className="flex w-full flex-wrap items-end gap-3 sm:contents">
        <Segmented label="View" value={view} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]} onChange={value => go({ view: value === 'week' ? 'week' : null })} />
        {options.outlets.length > 1 && <select aria-label="Outlet" className="min-w-[min(100%,10rem)] flex-1 sm:!w-auto sm:max-w-full sm:flex-none" value={outletId} onChange={event => go({ outlet: event.target.value })}>{options.outlets.map(outlet => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}</select>}
        {options.coaches.length > 0 && <select aria-label="Coach" className="min-w-[min(100%,10rem)] flex-1 sm:!w-auto sm:max-w-full sm:flex-none" value={coachId} onChange={event => go({ coach: event.target.value || null })}><option value="">Every booking</option>{options.coaches.map(coach => <option key={coach.memberId} value={coach.memberId}>{coach.memberId === role.memberId ? 'My sessions' : `With ${coach.name}`}</option>)}</select>}
      </div>
    </div>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3">
      <p className="font-semibold" aria-live="polite">{view === 'week' ? `${shortDateKey(dates[0])} to ${shortDateKey(dates[6])}` : `${shortDateKey(date)} ${monthLabelForKey(date).split(' ')[1]}`}</p>
      {date !== today && <Button variant="ghost" size="sm" className="sm:hidden" onClick={() => go({ date: null })}>Today</Button>}
    </div>
    {error && data && <Notice tone="warning" className="mb-3">{error} This may be out of date.</Notice>}
    {data && data.closures.length > 0 && <Notice tone="warning" title="Closed to players" className="mb-3"><ul>{data.closures.map(closure => <li key={closure.id}>{closureLabel(closure, timezone)}{closure.reason && ` · ${closure.reason}`}</li>)}</ul></Notice>}
    {!data ? (error && !loading ? <LoadError message={error} retry={() => void reload()} /> : <Loading />) : <>
      {/* Tables taken off the map can still have old bookings. */}
      {!tablesOf(options, outletId).length ? <><NoTables />{bookings.length > 0 && <div className="mt-6"><Agenda options={options} dates={dates} bookings={bookings} onOpen={id => go({ booking: id })} /></div>}</> : <><div className="lg:hidden"><Agenda options={options} dates={dates} bookings={bookings} onOpen={id => go({ booking: id })} /></div>
      <div className="hidden lg:block">{view === 'week'
        ? <WeekView options={options} dates={dates} today={today} bookings={bookings} onOpen={id => go({ booking: id })} onDay={day => go({ date: day, view: null })} onCreate={mayCreate ? create : undefined} />
        : <DayGrid key={`${outletId}:${date}`} options={options} outletId={outletId} date={date} bookings={bookings} closures={data.closures} onOpen={id => go({ booking: id })} onCreate={mayCreate ? (tableId, minute) => create(date, minute, [tableId]) : undefined}
          mayDrag={booking => mayReschedule(booking, { desk, memberId: role.memberId })} onReschedule={setDropped} />}
        <ul aria-label="Colours" className="mt-3 flex flex-wrap gap-4 text-sm text-muted">{lookKey.map(({ label, look }) => <li key={label} className="flex items-center gap-1.5"><span aria-hidden className={cn('size-4 rounded border-2', look)} />{label}</li>)}</ul></div></>}
      {data.cancelled.length > 0 && <details className="mt-6 max-w-xl"><summary className="cursor-pointer py-2.5 font-semibold pointer-coarse:py-3">Cancelled ({data.cancelled.length})</summary>
        <p className="mb-2 text-sm text-muted">Their tables are free again. Open one to give credits back after a late cancellation.</p>
        <Agenda options={options} dates={dates.filter(day => data.cancelled.some(booking => isOnDate(booking, day, timezone)))} bookings={data.cancelled} onOpen={id => go({ booking: id })} /></details>}
    </>}
    {draft && <BookingDialog options={options} start={draft} onClose={() => { setDraft(null); closeDraft(); }} onBooked={booked => { setDraft(null); closeDraft(); show(booked[0].startAt); void reload(); }} />}
    {dropped && <MoveConfirm options={options} change={dropped} onClose={() => setDropped(null)} onSettled={() => { setDropped(current => current === dropped ? null : current); void reload(); }} />}
    {openId && <BookingDrawer key={openId} bookingId={openId} options={options} onClose={() => go({ booking: null })} onChanged={(now, before) => { if (now.startAt !== before.startAt) show(now.startAt); void reload(); }} />}
  </>;
}
