import type { Business, Prisma, PrismaClient } from '@prisma/client';
import { atClubMinute, clubDate, clubWhen, localTime, minuteOfDay, weekdayOf, type ClubClock } from '../club-time.js';
import { SLOT_MINUTES } from '../pricing.js';

/**
 * What is free. Slots, quotes and bookings all ask these same functions, so a
 * time that was offered is refused only when someone took it in between.
 * A stretch of time is loaded once in a few queries and then asked many times.
 */
export type Db = Prisma.TransactionClient | PrismaClient;
export type Interval = { startAt: Date; endAt: Date };

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
/** Nothing lasts longer, so a search for overlaps never reads further back. */
export const LONGEST_BOOKING = 31 * DAY;
/** A 1-1 request needs the coach's answer before this long ahead of the start. */
export const ANSWER_LEAD = 2 * HOUR;
export const ANSWER_TIME = 24 * HOUR;

export const plus = (at: Date, minutes: number) => new Date(at.getTime() + minutes * MINUTE);
export const overlaps = (a: Interval, b: Interval) => a.startAt < b.endAt && b.startAt < a.endAt;
/** Prisma filter for rows that overlap a window. */
export const during = (window: Interval) => ({ startAt: { lt: window.endAt, gt: new Date(window.startAt.getTime() - LONGEST_BOOKING) }, endAt: { gt: window.startAt } });

/** A hold that ran out still exists until the sweep removes it, but no longer
 * counts. Booking over it removes it first; see releaseExpiredHolds(). */
export const expiredHold = (now: Date) => ({ status: { in: ['REQUESTED', 'AWAITING_PAYMENT'] }, holdExpiresAt: { lte: now } }) satisfies Prisma.PlaceWhereInput;
export const livePlace = (now: Date) => ({ status: { not: 'CANCELLED' }, NOT: expiredHold(now) }) satisfies Prisma.PlaceWhereInput;
/** A class and a block hold their tables whoever is in them. */
export const holdsItsTime = (now: Date) => ({ status: 'ACTIVE', OR: [{ kind: { in: ['CLASS', 'BLOCK'] } }, { places: { none: expiredHold(now) } }] }) satisfies Prisma.BookingWhereInput;

/* Tables ------------------------------------------------------------------ */

const outletInclude = {
  openingHours: true,
  tables: { where: { active: true }, orderBy: { number: 'asc' }, include: { tier: { include: { peakPrices: true } } } },
} satisfies Prisma.OutletInclude;
type LoadedOutlet = Prisma.OutletGetPayload<{ include: typeof outletInclude }>;
export type PricedTable = LoadedOutlet['tables'][number];

export class OutletTimes {
  /** Clock conversions are the slow part, and neighbouring starts share theirs. */
  private readonly hoursAt = new Map<number, boolean>();
  constructor(
    private readonly club: ClubClock, readonly outlet: LoadedOutlet,
    private readonly closures: Array<Interval & { reason: string }>, private readonly taken: Map<string, Interval[]>,
  ) {}
  get tables() { return this.outlet.tables; }

  closureDuring(slot: Interval) { return this.closures.find(closure => overlaps(closure, slot)) ?? null; }
  /** Open for every half hour of it, and not closed for a holiday. */
  isOpen(startAt: Date, minutes: number) {
    const endAt = plus(startAt, minutes);
    if (this.closureDuring({ startAt, endAt })) return false;
    for (let at = startAt; at < endAt; at = plus(at, SLOT_MINUTES)) if (!this.isWithinHours(at)) return false;
    return true;
  }
  private isWithinHours(at: Date) {
    const known = this.hoursAt.get(at.getTime());
    if (known !== undefined) return known;
    const local = localTime(this.club, at);
    const weekday = weekdayOf(local); const minute = minuteOfDay(local);
    const within = this.outlet.openingHours.some(hours => hours.weekday === weekday && hours.startMinute <= minute && minute < hours.endMinute);
    this.hoursAt.set(at.getTime(), within);
    return within;
  }
  hasFreeTable(slot: Interval, tierId: string | null = null) { return this.tables.some(table => (!tierId || table.tierId === tierId) && this.isTableFree(table.id, slot)); }
  isTableFree(tableId: string, slot: Interval) { return !overlapsOrdered(this.taken.get(tableId) ?? [], slot); }
  /** Free tables by number. A tier narrows them; null means any. */
  freeTables(slot: Interval, tierId: string | null = null) {
    return this.tables.filter(table => (!tierId || table.tierId === tierId) && this.isTableFree(table.id, slot));
  }
}

/** Bookings of one table never overlap, so the first one still running decides. */
function overlapsOrdered(ordered: Interval[], slot: Interval) {
  let low = 0; let high = ordered.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ordered[middle]!.endAt > slot.startAt) high = middle; else low = middle + 1;
  }
  return low < ordered.length && ordered[low]!.startAt < slot.endAt;
}

/** Null when the club has no such open outlet. */
export async function loadOutletTimes(db: Db, club: Business, outletId: string, window: Interval, options: { now: Date; ignoreBookingIds?: string[] }) {
  const outlet = await db.outlet.findFirst({ where: { id: outletId, businessId: club.id, active: true }, include: outletInclude });
  if (!outlet) return null;
  const [closures, rows] = await Promise.all([
    db.closure.findMany({ where: { outletId, startAt: { lt: window.endAt }, endAt: { gt: window.startAt } } }),
    db.bookingTable.findMany({
      where: {
        tableId: { in: outlet.tables.map(table => table.id) }, active: true, ...during(window), booking: holdsItsTime(options.now),
        bookingId: { notIn: options.ignoreBookingIds ?? [] },
      }, select: { tableId: true, startAt: true, endAt: true }, orderBy: { startAt: 'asc' },
    }),
  ]);
  const taken = new Map<string, Interval[]>();
  for (const row of rows) { const held = taken.get(row.tableId); if (held) held.push(row); else taken.set(row.tableId, [row]); }
  return new OutletTimes(club, outlet, closures, taken);
}

/* Coaches ----------------------------------------------------------------- */

/** `businessId` is set when a club may be told what the clash is. */
export type Commitment = Interval & { businessId: string | null; label: string };

/**
 * Everything that keeps a person from coaching: sessions at any club, tables and
 * classes they booked to play themselves (not for a guest), and, when asked,
 * busy times from a Google Calendar that was read recently.
 */
export async function loadCommitments(db: Db, coachUserId: string, window: Interval, options: { now: Date; ignoreBookingIds?: string[]; google: boolean }): Promise<Commitment[]> {
  const notIgnored = { id: { notIn: options.ignoreBookingIds ?? [] } };
  const [sessions, playing, google] = await Promise.all([
    db.booking.findMany({
      where: { coachUserId, ...holdsItsTime(options.now), ...during(window), ...notIgnored },
      select: { businessId: true, startAt: true, endAt: true, classType: { select: { name: true } }, coachingType: { select: { name: true } } },
    }),
    db.booking.findMany({
      where: { status: 'ACTIVE', ...during(window), ...notIgnored, places: { some: { userId: coachUserId, guestName: '', ...livePlace(options.now) } } },
      select: { businessId: true, startAt: true, endAt: true },
    }),
    options.google
      ? db.calendarBusyInterval.findMany({
        where: { connection: { userId: coachUserId, status: 'ACTIVE', busyCheckEnabled: true }, expiresAt: { gt: options.now }, startAt: { lt: window.endAt }, endAt: { gt: window.startAt } },
        select: { startAt: true, endAt: true },
      })
      : [],
  ]);
  return [
    ...sessions.map(row => ({ startAt: row.startAt, endAt: row.endAt, businessId: row.businessId, label: row.classType?.name ?? row.coachingType?.name ?? 'a session' })),
    ...playing.map(row => ({ startAt: row.startAt, endAt: row.endAt, businessId: row.businessId, label: 'their own booking' })),
    ...google.map(row => ({ ...row, businessId: null, label: '' })),
  ];
}
/** What a club may be told about a clash. Another club's bookings stay private. */
export const clashText = (club: Business, coachName: string, clash: Commitment) =>
  `${coachName} ${clash.businessId === club.id ? `has ${clash.label}` : 'is busy elsewhere'}, ${clubWhen(club, clash.startAt)} to ${localTime(club, clash.endAt).toFormat('h:mm a').toLowerCase()}`;

/* Times ------------------------------------------------------------------- */

export const isOnGrid = (club: ClubClock, at: Date) => minuteOfDay(localTime(club, at)) % SLOT_MINUTES === 0 && at.getTime() % MINUTE === 0;
/** Every half hour of a day on the club's clock. A clock change can make two of
 * them the same instant, so they are told apart by time. */
export function halfHoursOf(club: ClubClock, date: string) {
  const { startAt, endAt } = dayWindow(club, date);
  // An ordinary day needs one look at the clock instead of 48.
  if (endAt.getTime() - startAt.getTime() === DAY) return Array.from({ length: DAY / MINUTE / SLOT_MINUTES }, (_, index) => plus(startAt, index * SLOT_MINUTES));
  const times = new Map<number, Date>();
  for (let minute = 0; minute < 1440; minute += SLOT_MINUTES) { const at = atClubMinute(club, date, minute); times.set(at.getTime(), at); }
  return [...times.values()];
}
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
export const dayWindow = (club: ClubClock, date: string, days = 1): Interval => ({ startAt: atClubMinute(club, date, 0), endAt: atClubMinute(club, addDays(date, days), 0) });

/** Earliest start a player may ask for, and the last date. Staff may ignore both. */
export const earliestStart = (club: Business, now: Date, needsAnswer = false) =>
  new Date(Math.max(now.getTime() + club.noticeMinutes * MINUTE, needsAnswer ? now.getTime() + ANSWER_LEAD + 1 : now.getTime()));
export const lastDate = (club: Business, now: Date) => addDays(clubDate(club, now), club.advanceDays);
export const isBookableTime = (club: Business, startAt: Date, now: Date, needsAnswer = false) =>
  isOnGrid(club, startAt) && startAt >= earliestStart(club, now, needsAnswer) && clubDate(club, startAt) <= lastDate(club, now);

/** Whether a player could book anything at all on this date. */
export const isBookableDate = (club: Business, date: string, now: Date) => date >= clubDate(club, now) && date <= lastDate(club, now);
/** Half hours of a date that a player may start at while the outlet is open.
 * They are on the grid by themselves, so only the two ends are checked. */
function openStarts(club: Business, times: OutletTimes, date: string, minutes: number, now: Date, needsAnswer = false) {
  if (!isBookableDate(club, date, now)) return [];
  const earliest = earliestStart(club, now, needsAnswer);
  return halfHoursOf(club, date).filter(startAt => startAt >= earliest && times.isOpen(startAt, minutes));
}

/** Start times a player may choose on a date, with the tables free for each. */
export const tableStarts = (club: Business, times: OutletTimes, date: string, minutes: number, tierId: string | null, now: Date) =>
  openStarts(club, times, date, minutes, now).map(startAt => ({ startAt, free: times.freeTables({ startAt, endAt: plus(startAt, minutes) }, tierId) }));
/** The same answer as "some start has a table", without working out the rest. */
export const hasTableStart = (club: Business, times: OutletTimes, date: string, minutes: number, tierId: string | null, now: Date) =>
  openStarts(club, times, date, minutes, now).some(startAt => times.hasFreeTable({ startAt, endAt: plus(startAt, minutes) }, tierId));
/** Start times when this coach could take a 1-1 with a suitable table. */
export function coachingStarts(club: Business, times: OutletTimes, commitments: Commitment[], date: string, type: { minutes: number; tierId: string | null }, now: Date) {
  return openStarts(club, times, date, type.minutes, now, true).filter(startAt => {
    const slot = { startAt, endAt: plus(startAt, type.minutes) };
    return !commitments.some(busy => overlaps(busy, slot)) && times.hasFreeTable(slot, type.tierId);
  });
}
