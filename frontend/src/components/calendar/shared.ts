import type { BookingOptions, CalendarBooking, ManagePlace, MapTable, PlaceStatus, StaffBookingPreview } from '@/lib/contract';
import type { Tone } from '@/components/ui/surface';
import { tableText } from '@/lib/booking/words';
import { atClubMinute, credits, dateKey, duration, money, shortDate, time } from '@/lib/utils';

/** Small facts about bookings that every staff screen words the same way. */

export const SLOT = 30;
export type TableOption = MapTable & { tierName: string; color: string; floorName: string };
export const tablesOf = (options: BookingOptions, outletId: string): TableOption[] => {
  const outlet = options.outlets.find(candidate => candidate.id === outletId);
  return (outlet?.floors ?? []).flatMap(floor => floor.tables.map(table => {
    const tier = options.tiers.find(candidate => candidate.id === table.tierId);
    return { ...table, tierName: tier?.name ?? '', color: tier?.color ?? '#566459', floorName: floor.name };
  })).sort((a, b) => a.number - b.number);
};
/** "Normal Table 3 and Premium Table 5", as everywhere else. */
export const tableList = (booking: Pick<CalendarBooking, 'tables'>) => tableText(booking.tables) ?? 'No table';
/** Only for a calendar block too small for the full names. */
export const tableShort = (booking: Pick<CalendarBooking, 'tables'>) => booking.tables.length
  ? `${booking.tables.length > 1 ? 'Tables' : 'Table'} ${[...booking.tables].sort((a, b) => a.number - b.number).map(table => table.number).join(', ')}` : 'No table';

export const personName = (place: ManagePlace) => place.guestName ? `${place.guestName} (booked by ${place.name})` : place.name;
const people = (booking: CalendarBooking) => booking.places.filter(place => place.status !== 'CANCELLED');
/** The short name on a calendar block: who it is for, or what it is. */
export const bookingLabel = (booking: CalendarBooking) => {
  if (booking.detailsHidden || booking.kind === 'BLOCK' || booking.kind === 'CLASS') return booking.title;
  const first = people(booking)[0] ?? booking.places[0];
  return first ? first.guestName || first.name : booking.title;
};
export const bookingNote = (booking: CalendarBooking) => booking.detailsHidden || booking.kind === 'BLOCK' ? '' : booking.cancelled ? `${booking.title}, ${booking.places.some(place => place.lateCancel) ? 'cancelled late' : 'cancelled'}`
  : booking.kind === 'CLASS' ? `${people(booking).length} of ${booking.capacity} places` : booking.kind === 'COACHING' ? `${booking.title} with ${booking.coach?.name ?? 'a coach'}` : 'Table booking';

/** Requests still waiting for an answer, and moves asked for. A request whose
 * hold has run out stopped counting at once, before any sweep ends it, as on the
 * server (`isWaiting`); a lapsed move already comes without its time. */
export const waitingPlaces = (booking: CalendarBooking, now = Date.now()) => booking.places.filter(place =>
  (place.status === 'REQUESTED' && (!place.holdExpiresAt || Date.parse(place.holdExpiresAt) > now)) || (place.moveToStartAt && place.status === 'CONFIRMED'));
export const statusText: Record<PlaceStatus, { label: string; tone: Tone }> = {
  REQUESTED: { label: 'Waiting for an answer', tone: 'warning' }, AWAITING_PAYMENT: { label: 'Waiting for payment', tone: 'warning' },
  CONFIRMED: { label: 'Confirmed', tone: 'success' }, CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};
export const paidText = (place: ManagePlace, currency: string) => place.method === 'CREDITS' ? credits(place.price) : place.method === 'CARD' ? `${money(place.price, currency)} by card`
  : place.method === 'COUNTER' ? `${money(place.price, currency)} at the counter` : place.method === 'PASS' ? 'Membership' : place.method === 'BUNDLE' ? 'Prepaid 1-1 hours' : 'Free';

/** Minutes after the start of that club day. A booking from the evening before
 * starts below zero and one into the next day ends above 1440. */
export const minuteOn = (at: string, date: string, timezone: string) => Math.round((Date.parse(at) - atClubMinute(date, 0, timezone).getTime()) / 60_000);
export const isOnDate = (booking: CalendarBooking, date: string, timezone: string) => minuteOn(booking.endAt, date, timezone) > 0 && minuteOn(booking.startAt, date, timezone) < 1440;
/** Every half hour of a day for a select, as minutes after midnight. */
export const halfHours = Array.from({ length: 48 }, (_, index) => index * SLOT);
export const lengths = (longest: number) => Array.from({ length: longest / SLOT }, (_, index) => (index + 1) * SLOT);
export const minutesLong = (booking: Pick<CalendarBooking, 'startAt' | 'endAt'>) => (Date.parse(booking.endAt) - Date.parse(booking.startAt)) / 60_000;

/** "7:00 pm", or with the date when it is another day. */
export const until = (at: string, now: string, timezone: string) => dateKey(at, timezone) === dateKey(now, timezone) ? time(at, timezone) : `${time(at, timezone)}, ${shortDate(at, timezone)}`;

/** What the calendar hands to the booking form. */
export type NewBooking = { outletId: string; date: string; minute: number; tableIds: string[]; kind?: 'TABLE' | 'CLASS' | 'COACHING' | 'BLOCK'; /** The length to start from, when it was already picked. */ minutes?: number };

/** A booking dragged on the calendar, before anyone confirms it. */
export type Reschedule = { booking: CalendarBooking; startAt: string; endAt: string; tableIds: string[] };

/** Who may move or resize a booking: the booking desk any one, a coach without
 * it only their own 1-1. Never one that is cancelled or has started. The API
 * decides again; this only offers what would not be refused. */
export const mayReschedule = (booking: CalendarBooking, viewer: { desk: boolean; memberId: string }, now = Date.now()) =>
  !booking.cancelled && !booking.detailsHidden && Date.parse(booking.startAt) > now
  && (viewer.desk || (booking.kind === 'COACHING' && booking.coach?.memberId === viewer.memberId));
/** Whether a player pays for this with prepaid 1-1 hours (or an old bundle session). */
export const paidWithHours = (booking: Pick<CalendarBooking, 'places'>) => booking.places.some(place => place.status !== 'CANCELLED' && place.method === 'BUNDLE');
/** A class keeps the length of its kind of class. A 1-1 paid with prepaid hours
 * changes length by the minute (the hours pay the difference), but one of an old
 * fixed-length session type paid with a bundle session keeps its length. */
export const mayResize = (booking: CalendarBooking) => booking.kind !== 'CLASS'
  && !(booking.coachingTypeId !== null && paidWithHours(booking));
/** What the player's prepaid 1-1 time for this coach holds and what this booking needs.
 * Coaches see this, never the player's credits (owner decision, 2026-12-08). */
export function prepaidStatusText(status: NonNullable<StaffBookingPreview['prepaidStatus']>) {
  const amount = (value: number) => status.unit === 'SESSIONS' ? `${value} session${value === 1 ? '' : 's'}` : duration(value);
  const has = status.left === 0 ? `No ${status.tierName} prepaid time left`
    : `${status.tierName} prepaid time: ${amount(status.left)} left${status.packages > 1 ? ` in ${status.packages} packages, at most ${amount(status.largest)} in one` : ''}`;
  const needs = status.dates > 1 ? `${amount(status.need)} on each of ${status.dates} dates` : amount(status.need);
  return `${has}. This needs ${needs}.`;
}
/** NOT_ENOUGH_HOURS on a move, said the same way wherever staff or a coach meet it. A
 * refused booking shows the API's own sentence, which says what is left. */
export const notEnoughHoursText = () => 'The player’s prepaid hours don’t cover the new length, so nothing changed. Pick a shorter length, or keep it as it was.';
/** The people a 1-1 is for, as a player knows them: "Pat Player and Ann". */
export const playerNames = (booking: CalendarBooking) => {
  const names = [...new Set(people(booking).map(place => place.guestName || place.name).filter(Boolean))];
  return names.length ? new Intl.ListFormat('en-SG').format(names) : 'the player';
};
/** The tick a 1-1 needs before it changes (owner decision, 2026-12-08): the desk
 * names the player, a coach speaks of their student. */
export const agreeLabel = (booking: CalendarBooking | null, desk: boolean, what: 'change' | 'booking') =>
  `I have checked with ${desk && booking ? playerNames(booking) : 'my student'} and they agree to this ${what}`;
