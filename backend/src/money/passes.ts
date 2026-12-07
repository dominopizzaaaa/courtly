import type { Business, Pass, Prisma } from '@prisma/client';
import type { PassRefusal, TimeWindow } from '../contract.js';
import { atClubMinute, clubDate, clubWhen, inWindow, localTime, type ClubClock } from '../club-time.js';
import { retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockWallet } from '../locks.js';
import { notify } from '../notify.js';
import { SLOT_MINUTES } from '../pricing.js';

type Tx = Prisma.TransactionClient;

type TableTime = { tierId: string; startAt: Date; minutes: number };
/** The first of its own rules that keeps a pass from covering this whole booking. */
export function ruleBroken(club: ClubClock, pass: Pick<Pass, 'tierIds' | 'windows' | 'startsAt' | 'endsAt'>, booking: TableTime): PassRefusal | null {
  const endAt = new Date(booking.startAt.getTime() + booking.minutes * 60_000);
  if (!pass.tierIds.includes(booking.tierId)) return 'TIER';
  if (booking.startAt < pass.startsAt || endAt > pass.endsAt) return 'DATES';
  const windows = pass.windows as unknown as TimeWindow[];
  if (!windows.length) return null;
  for (let offset = 0; offset < booking.minutes; offset += SLOT_MINUTES) {
    const local = localTime(club, new Date(booking.startAt.getTime() + offset * 60_000));
    if (!windows.some(window => inWindow(window, local))) return 'TIME';
  }
  return null;
}

/**
 * Every pass this person has that ends after `from`, soonest to end first, and
 * why it can't pay for this table, or null when it can. One pass holds one table
 * at a time, so it cannot empty the club for its owner. Hold lockWallet() when
 * the answer is about to be used, so two bookings cannot both take the last one
 * allowed that day.
 */
export async function judgePasses(
  tx: Tx, club: ClubClock & { id: string }, userId: string, booking: TableTime, options: { from?: Date; ignorePlaceId?: string } = {},
): Promise<Array<{ pass: Pass; refusal: PassRefusal | null }>> {
  const passes = await tx.pass.findMany({ where: { businessId: club.id, userId, cancelledAt: null, endsAt: { gt: options.from ?? booking.startAt } }, orderBy: { endsAt: 'asc' } });
  const judged = passes.map(pass => ({ pass, refusal: ruleBroken(club, pass, booking) }));
  const covering = judged.filter(item => !item.refusal);
  if (!covering.length) return judged;
  const notThis = options.ignorePlaceId ? { id: { not: options.ignorePlaceId } } : {};
  const endAt = new Date(booking.startAt.getTime() + booking.minutes * 60_000);
  const playing = new Set((await tx.place.findMany({
    where: { passId: { in: covering.map(item => item.pass.id) }, status: { not: 'CANCELLED' }, ...notThis, booking: { startAt: { lt: endAt }, endAt: { gt: booking.startAt } } }, select: { passId: true },
  })).map(place => place.passId));
  for (const item of covering) if (playing.has(item.pass.id)) item.refusal = 'IN_USE';
  const limited = covering.filter(item => !item.refusal && item.pass.maxBookingsPerDay !== null);
  if (!limited.length) return judged;
  const day = clubDate(club, booking.startAt);
  const used = await tx.place.groupBy({
    by: ['passId'], _count: true,
    where: {
      // Cancelling too late gives nothing back, so it still counts for the day.
      passId: { in: limited.map(item => item.pass.id) }, OR: [{ status: { not: 'CANCELLED' } }, { lateCancel: true }], ...notThis,
      booking: { startAt: { gte: atClubMinute(club, day, 0), lt: atClubMinute(club, day, 1440) } },
    },
  });
  const usedToday = new Map(used.map(row => [row.passId, row._count]));
  for (const item of limited) if ((usedToday.get(item.pass.id) ?? 0) >= item.pass.maxBookingsPerDay!) item.refusal = 'DAY_LIMIT';
  return judged;
}

/** The person's passes that can pay for this table now, soonest to end first. */
export async function usablePasses(tx: Tx, club: ClubClock & { id: string }, userId: string, booking: TableTime, ignorePlaceId?: string): Promise<Pass[]> {
  return (await judgePasses(tx, club, userId, booking, { ignorePlaceId })).filter(item => !item.refusal).map(item => item.pass);
}

/* ---- Starting a membership bought ahead ---------------------------------- */

/** Passes that still count for something: not taken back and not over. */
export const heldPasses = (holder: { businessId: string; userId: string }, now: Date) => ({ ...holder, cancelledAt: null, endsAt: { gt: now } }) satisfies Prisma.PassWhereInput;

/**
 * A membership bought again starts when the one before it ends. When that one
 * is refunded or taken back, the next would leave its holder without one until
 * then, so they may start it today instead: it keeps its length and ends that
 * much sooner. Nothing moves by itself. Answers when it would end, or null when
 * it has started or an earlier one of the same plan is still to be used up.
 * `held` is everything heldPasses() finds for this person.
 */
export function startTodayUntil(pass: Pick<Pass, 'id' | 'planId' | 'startsAt' | 'endsAt'>, held: Array<Pick<Pass, 'id' | 'planId' | 'startsAt'>>, now: Date): Date | null {
  if (pass.startsAt <= now) return null;
  if (held.some(other => other.id !== pass.id && other.planId === pass.planId && other.startsAt < pass.startsAt)) return null;
  return new Date(now.getTime() + (pass.endsAt.getTime() - pass.startsAt.getTime()));
}

/** What to tell someone whose membership just ended early while the next one
 * of that plan waits: when it starts, and that they may start it today. */
export async function waitingPassWords(tx: Tx, club: ClubClock, holder: { businessId: string; userId: string }, planId: string, now = new Date()) {
  const held = await tx.pass.findMany({ where: heldPasses(holder, now), orderBy: { startsAt: 'asc' } });
  const next = held.find(pass => pass.planId === planId && startTodayUntil(pass, held, now));
  return next ? ` Your next ${next.name} starts on ${clubWhen(club, next.startsAt)}. You can start it today instead, under Credits and memberships.` : '';
}

/** Its holder starts a membership today. Asking twice starts it once. */
export function startPassToday(club: Business, userId: string, passId: string) {
  return retryingTransaction(async tx => {
    const holder = { businessId: club.id, userId };
    await lockWallet(tx, club.id, userId);
    const now = new Date();
    const pass = await tx.pass.findFirst({ where: { id: passId, ...holder, cancelledAt: null } });
    if (!pass) throw new HttpError(404, 'Membership not found');
    // A second click, or another tab: it has started, which is what was asked.
    if (pass.startsAt <= now) return;
    const endsAt = startTodayUntil(pass, await tx.pass.findMany({ where: heldPasses(holder, now) }), now);
    if (!endsAt) throw new HttpError(409, 'Your earlier membership of this kind is still running, so this one starts when it ends.');
    // A booking it already pays for must stay inside it.
    const later = await tx.place.count({ where: { passId: pass.id, status: { not: 'CANCELLED' }, booking: { endAt: { gt: endsAt } } } });
    if (later) {
      throw new HttpError(409, `You have booked with this membership after ${clubWhen(club, endsAt)}, when it would end. Cancel or move ${later === 1 ? 'that booking' : 'those bookings'} first, or leave the membership as it is.`);
    }
    await tx.pass.update({ where: { id: pass.id }, data: { startsAt: now, endsAt, endWarnedAt: null } });
    await notify(tx, [userId], {
      type: 'PASS_ADDED', businessId: club.id, title: `${pass.name} started today`,
      body: `You started your membership at ${club.name} early. It now runs until ${clubWhen(club, endsAt)} instead of ${clubWhen(club, pass.endsAt)}. It doesn’t renew by itself.`,
      href: '/wallet', email: null,
    });
  });
}
