import type { BookingTarget, ClubSite } from '../contract';
import { addDaysKey } from '../utils';

/**
 * What someone has chosen so far lives in the address, so signing in, going
 * back or sending the link to a friend never loses it. Names and notes are
 * never put there. Everything read from an address is checked against the club.
 */

type Params = Pick<URLSearchParams, 'get'>;
const isDate = (value: string | null): value is string => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/u.test(value) || value < '2000-01-01' || value >= '2200-01-01') return false;
  const at = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(at.getTime()) && at.toISOString().startsWith(value);
};
/** Classes have no table-booking advance limit. Only actual calendar dates and
 * the API's supported date range constrain timetable navigation. */
export const classFrom = (asked: string | null, today: string) => isDate(asked) && asked >= today ? asked : today;
const instant = (value: string | null) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null;
export const isBookableDate = (club: Pick<ClubSite, 'rules'>, today: string, date: string) => date >= today && date <= lastDate(club, today);
export const lastDate = (club: Pick<ClubSite, 'rules'>, today: string) => addDaysKey(today, Math.max(0, club.rules.advanceDays));
const dateFrom = (params: Params, club: ClubSite, today: string) => {
  const date = params.get('date');
  return isDate(date) && isBookableDate(club, today, date) ? date : today;
};

/** 1 hour, 1.5 hours … up to the club's longest. */
export function bookingLengths(rules: ClubSite['rules']) {
  const lengths: number[] = [];
  for (let minutes = rules.minBookingMinutes; minutes <= rules.maxBookingMinutes; minutes += 30) lengths.push(minutes);
  return lengths.length ? lengths : [rules.minBookingMinutes];
}
export const outletsWithTables = (club: ClubSite) => club.outlets.filter(outlet => outlet.floors.some(floor => floor.tables.length));

export type TableChoices = { outletId: string; minutes: number; date: string; tierId: string | null; startAt: string | null; tableId: string | null };
export function readTableChoices(params: Params, club: ClubSite, today: string): TableChoices {
  const outlets = outletsWithTables(club);
  const outlet = outlets.find(item => item.id === params.get('outlet')) ?? outlets[0];
  const lengths = bookingLengths(club.rules);
  const minutes = Number(params.get('minutes'));
  const tables = outlet?.floors.flatMap(floor => floor.tables) ?? [];
  return {
    outletId: outlet?.id ?? '', minutes: lengths.includes(minutes) ? minutes : lengths[0]!, date: dateFrom(params, club, today),
    tierId: club.tiers.some(tier => tier.id === params.get('tier')) ? params.get('tier') : null,
    startAt: instant(params.get('start')), tableId: tables.some(table => table.id === params.get('table')) ? params.get('table') : null,
  };
}

export type CoachingChoices = { coachingTypeId: string; memberId: string | null; outletId: string; date: string; startAt: string | null };
export function readCoachingChoices(params: Params, club: ClubSite, today: string): CoachingChoices {
  const outlets = outletsWithTables(club);
  return {
    coachingTypeId: (club.coachingTypes.find(type => type.id === params.get('session')) ?? club.coachingTypes[0])?.id ?? '',
    memberId: club.coaches.find(coach => coach.memberId === params.get('coach'))?.memberId ?? (club.coaches.length === 1 ? club.coaches[0]!.memberId : null),
    outletId: (outlets.find(outlet => outlet.id === params.get('outlet')) ?? outlets[0])?.id ?? '',
    date: dateFrom(params, club, today), startAt: instant(params.get('start')),
  };
}

/** The address of the confirm step for one exact choice. `date` finds a class again. */
export function confirmHref(slug: string, target: BookingTarget, date: string) {
  const params = new URLSearchParams(
    target.kind === 'TABLE' ? {
      kind: 'table', date, outlet: target.outletId, start: target.startAt, minutes: String(target.minutes),
      ...(target.tierId && { tier: target.tierId }), ...(target.tableId && { table: target.tableId }),
    } : target.kind === 'CLASS' ? { kind: 'class', date, class: target.bookingId }
      : { kind: 'coaching', date, session: target.coachingTypeId, coach: target.memberId, outlet: target.outletId, start: target.startAt });
  return `/c/${slug}/confirm?${params}`;
}
/** The choice an address describes, or null when it is incomplete or no longer makes sense. */
export function readConfirmTarget(params: Params, club: ClubSite): { target: BookingTarget; date: string } | null {
  const date = params.get('date');
  if (!isDate(date)) return null;
  const startAt = instant(params.get('start'));
  if (params.get('kind') === 'class') {
    const bookingId = params.get('class');
    return bookingId ? { date, target: { kind: 'CLASS', bookingId } } : null;
  }
  const outlet = club.outlets.find(item => item.id === params.get('outlet'));
  if (!startAt || !outlet) return null;
  if (params.get('kind') === 'table') {
    const choices = readTableChoices(params, club, date);
    return choices.minutes === Number(params.get('minutes')) ? { date, target: { kind: 'TABLE', outletId: outlet.id, startAt, minutes: choices.minutes, tableId: choices.tableId, tierId: choices.tierId } } : null;
  }
  const type = club.coachingTypes.find(item => item.id === params.get('session'));
  const coach = club.coaches.find(item => item.memberId === params.get('coach'));
  return params.get('kind') === 'coaching' && type && coach
    ? { date, target: { kind: 'COACHING', coachingTypeId: type.id, memberId: coach.memberId, outletId: outlet.id, startAt } } : null;
}
/** Back to the page where this was chosen, with everything but the part that went wrong. */
export function chooseAgainHref(slug: string, target: BookingTarget, date: string) {
  if (target.kind === 'CLASS') return `/c/${slug}/classes?${new URLSearchParams({ from: date })}`;
  if (target.kind === 'COACHING') return `/c/${slug}/coaching?${new URLSearchParams({ session: target.coachingTypeId, coach: target.memberId, outlet: target.outletId, date })}`;
  return `/c/${slug}/tables?${new URLSearchParams({ outlet: target.outletId, date, minutes: String(target.minutes), start: target.startAt, ...(target.tierId && { tier: target.tierId }) })}`;
}

const parts = ['Morning', 'Afternoon', 'Evening'] as const;
/** Start times under Morning, Afternoon and Evening on the club's clock. */
export function groupTimes<T extends { startAt: string }>(slots: T[], hourAt: (startAt: string) => number) {
  const part = (slot: T) => { const hour = hourAt(slot.startAt); return hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening'; };
  return parts.map(label => ({ label, slots: slots.filter(slot => part(slot) === label) })).filter(group => group.slots.length);
}
