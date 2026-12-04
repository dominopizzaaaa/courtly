import type { Pass, Prisma } from '@prisma/client';
import type { PassRefusal, TimeWindow } from '../contract.js';
import { atClubMinute, clubDate, inWindow, localTime, type ClubClock } from '../club-time.js';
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
