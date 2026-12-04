'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useClubRole } from '@/components/shell/manage-shell';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { Loading, LoadError, Notice, PageHeader } from '@/components/ui/surface';
import { query } from '@/lib/api';
import { closureLabel } from '@/lib/closures';
import type { BookingOptions, CalendarRange } from '@/lib/contract';
import { may } from '@/lib/session';
import { useApi } from '@/lib/use-api';
import { addDaysKey, cn, dateKey, monthLabelForKey, shortDateKey } from '@/lib/utils';
import { lookKey } from './booking-block';
import { BookingDialog } from './booking-dialog';
import { BookingDrawer } from './booking-drawer';
import { DayGrid } from './day-grid';
import { isOnDate, minuteOn, SLOT, type NewBooking } from './shared';
import { Agenda, WeekView } from './week-view';
import { WithOptions } from './with-options';

export const CalendarPage = () => <WithOptions>{options => <Calendar options={options} />}</WithOptions>;

/** The date, view and filters live in the address, so links to a booking work
 * and the back button does what people expect. */
function Calendar({ options }: { options: BookingOptions }) {
  const role = useClubRole();
  const router = useRouter(); const pathname = usePathname(); const search = useSearchParams();
  const { timezone } = options;
  const today = dateKey(new Date(), timezone);
  const asked = search.get('date') ?? '';
  const date = /^\d{4}-\d{2}-\d{2}$/u.test(asked) && Number.isFinite(Date.parse(asked)) ? asked : today;
  const view = search.get('view') === 'week' ? 'week' : 'day';
  const outletId = options.outlets.find(outlet => outlet.id === search.get('outlet'))?.id ?? options.outlets[0].id;
  const coachId = options.coaches.find(coach => coach.memberId === search.get('coach'))?.memberId ?? '';
  const openId = search.get('booking');
  const [draft, setDraft] = useState<NewBooking | null>(null);
  const go = (change: Record<string, string | null>) => {
    const next = new URLSearchParams(search);
    for (const [key, value] of Object.entries(change)) if (value) next.set(key, value); else next.delete(key);
    router.replace(`${pathname}${next.size ? `?${next}` : ''}`, { scroll: false });
  };

  const desk = may(role, 'BOOKINGS');
  const mayCreate = desk || role.isCoach;
  const monday = addDaysKey(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  const dates = view === 'week' ? Array.from({ length: 7 }, (_, index) => addDaysKey(monday, index)) : [date];
  const { data, error, loading, reload } = useApi<CalendarRange>(
    `/clubs/${role.slug}/manage/calendar${query({ from: dates[0], to: dates.at(-1), outletId, memberId: coachId })}`, { refreshMs: 120_000 });
  const bookings = data?.bookings ?? [];
  /** The next half hour today, otherwise 10 am. */
  const usualMinute = (day: string) => day === today ? Math.min(1410, Math.ceil(minuteOn(new Date().toISOString(), today, timezone) / SLOT) * SLOT) : 600;
  const create = (day: string, minute = usualMinute(day), tableIds: string[] = []) => setDraft({ outletId, date: day, minute, tableIds });
  const step = view === 'week' ? 7 : 1;

  return <>
    <PageHeader title="Calendar" actions={mayCreate && <Button onClick={() => create(date)}><Plus size={18} aria-hidden />{desk ? 'New booking' : 'Book a 1-1'}</Button>} />
    <div className="mb-4 flex flex-wrap items-end gap-3">
      <div className="flex items-center gap-1"><Button variant="outline" size="icon" aria-label={view === 'week' ? 'Earlier week' : 'Earlier day'} onClick={() => go({ date: addDaysKey(date, -step) })}><ChevronLeft size={18} aria-hidden /></Button>
        <input type="date" aria-label="Date" className="!w-40" value={date} onChange={event => { if (event.target.value) go({ date: event.target.value }); }} />
        <Button variant="outline" size="icon" aria-label={view === 'week' ? 'Later week' : 'Later day'} onClick={() => go({ date: addDaysKey(date, step) })}><ChevronRight size={18} aria-hidden /></Button>
        {date !== today && <Button variant="ghost" onClick={() => go({ date: null })}>Today</Button>}</div>
      <Segmented label="View" value={view} options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }]} onChange={value => go({ view: value === 'week' ? 'week' : null })} />
      {options.outlets.length > 1 && <select aria-label="Outlet" className="!w-auto" value={outletId} onChange={event => go({ outlet: event.target.value })}>{options.outlets.map(outlet => <option key={outlet.id} value={outlet.id}>{outlet.name}</option>)}</select>}
      {options.coaches.length > 0 && <select aria-label="Coach" className="!w-auto" value={coachId} onChange={event => go({ coach: event.target.value || null })}><option value="">Every booking</option>{options.coaches.map(coach => <option key={coach.memberId} value={coach.memberId}>{coach.memberId === role.memberId ? 'My sessions' : `With ${coach.name}`}</option>)}</select>}
    </div>
    <p className="mb-3 font-semibold" aria-live="polite">{view === 'week' ? `${shortDateKey(dates[0])} to ${shortDateKey(dates[6])}` : `${shortDateKey(date)} ${monthLabelForKey(date).split(' ')[1]}`}</p>
    {error && data && <Notice tone="warning" className="mb-3">{error} This may be out of date.</Notice>}
    {data && data.closures.length > 0 && <Notice tone="warning" title="Closed to players" className="mb-3"><ul>{data.closures.map(closure => <li key={closure.id}>{closureLabel(closure, timezone)}{closure.reason && ` · ${closure.reason}`}</li>)}</ul></Notice>}
    {!data ? (error && !loading ? <LoadError message={error} retry={() => void reload()} /> : <Loading />) : <>
      <div className="lg:hidden"><Agenda options={options} dates={dates} bookings={bookings} onOpen={id => go({ booking: id })} /></div>
      <div className="hidden lg:block">{view === 'week'
        ? <WeekView options={options} dates={dates} today={today} bookings={bookings} onOpen={id => go({ booking: id })} onDay={day => go({ date: day, view: null })} onCreate={mayCreate ? create : undefined} />
        : <DayGrid key={`${outletId}:${date}`} options={options} outletId={outletId} date={date} bookings={bookings} closures={data.closures} onOpen={id => go({ booking: id })} onCreate={mayCreate ? (tableId, minute) => create(date, minute, [tableId]) : undefined} />}
        <ul aria-label="Colours" className="mt-3 flex flex-wrap gap-4 text-sm text-muted">{lookKey.map(({ label, look }) => <li key={label} className="flex items-center gap-1.5"><span aria-hidden className={cn('size-4 rounded border-2', look)} />{label}</li>)}</ul></div>
      {data.cancelled.length > 0 && <details className="mt-6 max-w-xl"><summary className="cursor-pointer py-2.5 font-semibold">Cancelled ({data.cancelled.length})</summary>
        <p className="mb-2 text-sm text-muted">Their tables are free again. Open one to give credits back after a late cancellation.</p>
        <Agenda options={options} dates={dates.filter(day => data.cancelled.some(booking => isOnDate(booking, day, timezone)))} bookings={data.cancelled} onOpen={id => go({ booking: id })} /></details>}
    </>}
    {draft && <BookingDialog options={options} start={draft} onClose={() => setDraft(null)} onBooked={booked => { setDraft(null); if (!dates.includes(dateKey(booked[0].startAt, timezone))) go({ date: dateKey(booked[0].startAt, timezone) }); void reload(); }} />}
    {openId && <BookingDrawer key={openId} bookingId={openId} options={options} onClose={() => go({ booking: null })} onChanged={() => void reload()} />}
  </>;
}
