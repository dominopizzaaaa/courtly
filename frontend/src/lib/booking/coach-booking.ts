import type { BookingOptions } from '../contract';
import { atClubMinute, dateKey } from '../utils';

/**
 * A coach who books a table to coach a player books it as a 1-1 instead, with
 * the table included (owner decision, 2026-12-08). The club's table flow hands
 * what was picked to the coach's booking form on the Coaching page through the
 * address, so it survives signing in:
 *
 * /coaching?club=<slug>&tab=calendar&date=<club date>&outlet=<id>&book=1&start=<ISO>&minutes=<n>&table=<id>
 *
 * `date` and `outlet` are the calendar's own choices, so it opens on that day.
 */
export type CoachChoice = { outletId: string; startAt: string; minutes: number; tableId: string | null };

export function coachBookingHref(slug: string, choice: CoachChoice, timezone: string) {
  const params = new URLSearchParams({
    club: slug, tab: 'calendar', date: dateKey(choice.startAt, timezone), outlet: choice.outletId,
    book: '1', start: new Date(choice.startAt).toISOString(), minutes: String(choice.minutes), ...(choice.tableId && { table: choice.tableId }),
  });
  return `/coaching?${params}`;
}

/** The address keys of the prefilled form, dropped once it closes. */
export const coachBookingKeys = ['book', 'start', 'minutes', 'table'] as const;

/** What the booking form opens with, or null when the address asks for nothing
 * or no longer fits the club. A table that is gone is simply left out. */
export function readCoachBooking(params: Pick<URLSearchParams, 'get'>, options: Pick<BookingOptions, 'outlets' | 'timezone'>) {
  if (params.get('book') !== '1') return null;
  const start = params.get('start') ?? '';
  const at = Date.parse(start);
  const minutes = Number(params.get('minutes'));
  const outlet = options.outlets.find(item => item.id === params.get('outlet'));
  if (!Number.isFinite(at) || !outlet || !Number.isInteger(minutes) || minutes < 30 || minutes > 24 * 60 || minutes % 30) return null;
  const date = dateKey(new Date(at), options.timezone);
  if (date < '2000-01-01' || date >= '2200-01-01') return null;
  const minute = Math.round((at - atClubMinute(date, 0, options.timezone).getTime()) / 60_000);
  // The form starts on the half hour, like everything a player can pick.
  if (minute < 0 || minute >= 24 * 60 || minute % 30) return null;
  const table = outlet.floors.flatMap(floor => floor.tables).find(item => item.id === params.get('table'));
  return { kind: 'COACHING' as const, outletId: outlet.id, date, minute, minutes, tableIds: table ? [table.id] : [] };
}
