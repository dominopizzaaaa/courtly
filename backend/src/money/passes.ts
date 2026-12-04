import type { Pass, Prisma } from '@prisma/client';
import type { TimeWindow } from '../contract.js';
import { atClubMinute, clubDate, inWindow, localTime, type ClubClock } from '../club-time.js';
import { SLOT_MINUTES } from '../pricing.js';

type Tx = Prisma.TransactionClient;

/** Whether a pass covers this whole table booking: tier, dates and every half hour. */
export function passCovers(club: ClubClock, pass: Pick<Pass, 'tierIds' | 'windows' | 'startsAt' | 'endsAt' | 'cancelledAt'>, booking: { tierId: string; startAt: Date; minutes: number }) {
  const endAt = new Date(booking.startAt.getTime() + booking.minutes * 60_000);
  if (pass.cancelledAt || !pass.tierIds.includes(booking.tierId) || booking.startAt < pass.startsAt || endAt > pass.endsAt) return false;
  const windows = pass.windows as unknown as TimeWindow[];
  if (!windows.length) return true;
  for (let offset = 0; offset < booking.minutes; offset += SLOT_MINUTES) {
    const local = localTime(club, new Date(booking.startAt.getTime() + offset * 60_000));
    if (!windows.some(window => inWindow(window, local))) return false;
  }
  return true;
}

/**
 * The person's passes that can pay for this table now, soonest to end first. One
 * pass holds one table at a time, so it cannot empty the club for its owner.
 * Hold lockWallet() when the answer is about to be used, so two bookings cannot
 * both take the last one allowed that day.
 */
export async function usablePasses(
  tx: Tx, club: ClubClock & { id: string }, userId: string, booking: { tierId: string; startAt: Date; minutes: number }, ignorePlaceId?: string,
): Promise<Pass[]> {
  const passes = await tx.pass.findMany({ where: { businessId: club.id, userId, cancelledAt: null, endsAt: { gt: booking.startAt } }, orderBy: { endsAt: 'asc' } });
  const covering = passes.filter(pass => passCovers(club, pass, booking));
  if (!covering.length) return [];
  const notThis = ignorePlaceId ? { id: { not: ignorePlaceId } } : {};
  const endAt = new Date(booking.startAt.getTime() + booking.minutes * 60_000);
  const playing = new Set((await tx.place.findMany({
    where: { passId: { in: covering.map(pass => pass.id) }, status: { not: 'CANCELLED' }, ...notThis, booking: { startAt: { lt: endAt }, endAt: { gt: booking.startAt } } }, select: { passId: true },
  })).map(place => place.passId));
  const free = covering.filter(pass => !playing.has(pass.id));
  if (!free.some(pass => pass.maxBookingsPerDay !== null)) return free;
  const day = clubDate(club, booking.startAt);
  const used = await tx.place.groupBy({
    by: ['passId'], _count: true,
    where: {
      // Cancelling too late gives nothing back, so it still counts for the day.
      passId: { in: free.map(pass => pass.id) }, OR: [{ status: { not: 'CANCELLED' } }, { lateCancel: true }], ...notThis,
      booking: { startAt: { gte: atClubMinute(club, day, 0), lt: atClubMinute(club, day, 1440) } },
    },
  });
  const usedToday = new Map(used.map(row => [row.passId, row._count]));
  return free.filter(pass => pass.maxBookingsPerDay === null || (usedToday.get(pass.id) ?? 0) < pass.maxBookingsPerDay);
}
