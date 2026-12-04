import type { Business, ClubMember, Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { can } from '../access.js';
import { clubDate } from '../club-time.js';
import type { ClubToday } from '../contract.js';
import { prisma } from '../db.js';
import { addDays, dayWindow, livePlace } from './availability.js';
import { bookingInclude, calendarBookingJson, isWaiting } from './json.js';

/** Sessions that have ended and still owe their coach. `coachPayDue` already
 * accounts for cancellations and no-shows; see the schema. */
export const owedSessions = (businessId: string, now: Date) =>
  ({ businessId, coachMemberId: { not: null }, coachPay: { gt: 0 }, coachPayDue: true, coachPayoutId: null, endAt: { lte: now } }) satisfies Prisma.BookingWhereInput;

/** Days of their own sessions a coach sees on the first screen. */
const COACH_DAYS = 7;

/** The first screen of the club tools: what needs an answer, then the day. */
export async function clubToday(club: Business, member: ClubMember): Promise<ClubToday> {
  const now = new Date();
  const desk = can(member, 'BOOKINGS');
  const today = dayWindow(club, clubDate(club, now));
  const load = (where: Prisma.BookingWhereInput, take = 200) => prisma.booking.findMany({ where: { businessId: club.id, status: 'ACTIVE', ...where }, include: bookingInclude, orderBy: { startAt: 'asc' }, take });
  const own = { coachMemberId: member.id };
  const [waiting, sessions, mine, money] = await Promise.all([
    desk || member.isCoach ? load({ ...(desk ? {} : own), startAt: { gt: now }, places: { some: { OR: [{ status: 'REQUESTED', holdExpiresAt: { gt: now } }, { moveToStartAt: { not: null } }] } } }) : [],
    desk ? load({ kind: { not: 'BLOCK' }, startAt: { gte: today.startAt, lt: today.endAt }, OR: [{ kind: 'CLASS' }, { places: { some: livePlace(now) } }] }, 400) : [],
    member.isCoach ? load({ ...own, endAt: { gt: now }, startAt: { lt: dayWindow(club, addDays(clubDate(club, now), COACH_DAYS - 1)).endAt }, OR: [{ kind: 'CLASS' }, { places: { some: { status: 'CONFIRMED' } } }] }) : [],
    can(member, 'MONEY') ? figures(club, now) : null,
  ]);
  const json = (row: (typeof waiting)[number]) => calendarBookingJson(row, member);
  return {
    requests: waiting.filter(row => row.places.some(isWaiting)).map(json), sessionsToday: sessions.map(json), mySessions: mine.map(json),
    owedToCoaches: money?.owed ?? null, takenThisMonth: money?.taken ?? null,
  };
}

async function figures(club: Business, now: Date) {
  const monthStart = DateTime.fromJSDate(now, { zone: club.timezone }).startOf('month').toJSDate();
  const [owed, taken] = await Promise.all([
    prisma.booking.aggregate({ where: owedSessions(club.id, now), _sum: { coachPay: true } }),
    prisma.order.aggregate({ where: { businessId: club.id, status: { in: ['PAID', 'REFUNDED'] }, paidAt: { gte: monthStart } }, _sum: { amount: true, refundedAmount: true } }),
  ]);
  return { owed: owed._sum.coachPay ?? 0, taken: (taken._sum.amount ?? 0) - (taken._sum.refundedAmount ?? 0) };
}
