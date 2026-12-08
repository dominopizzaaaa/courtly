import { randomUUID } from 'node:crypto';
import { atClubMinute, clubDate } from '../../src/club-time.js';
import { prisma } from '../../src/db.js';
import { creditBalance } from '../../src/money/credits.js';
import { createPerson, type SampleClub } from '../../src/sample-club.js';

/** `hour` o'clock on the club's clock, `days` from today. */
export const clubHour = (sample: Pick<SampleClub, 'club'>, days: number, hour: number) => {
  const date = new Date(Date.parse(clubDate(sample.club, new Date())) + days * 86_400_000).toISOString().slice(0, 10);
  return { date, at: atClubMinute(sample.club, date, hour * 60).toISOString() };
};
export const balanceOf = (sample: Pick<SampleClub, 'club'>, userId: string) => creditBalance(prisma, { businessId: sample.club.id, userId });
export const retryKey = () => randomUUID();
export const newPerson = (name: string) => createPerson(prisma, name);
export const tableTarget = (sample: SampleClub, startAt: string, tableIndex: number | null = 0, minutes = 60) =>
  ({ kind: 'TABLE' as const, outletId: sample.outlet.id, startAt, minutes, tableId: tableIndex === null ? null : sample.tables[tableIndex]!.id, tierId: null });
export const coachingTarget = (sample: SampleClub, startAt: string) =>
  ({ kind: 'COACHING' as const, coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, outletId: sample.outlet.id, startAt });
export const noticesTo = (userId: string) => prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });

/** What the Stripe webhook does once an order is paid. */
export async function payFor(placeId: string) {
  const { confirmPaidPlace } = await import('../../src/bookings/places.js');
  const { lockOrder } = await import('../../src/locks.js');
  return prisma.$transaction(async tx => {
    const order = await tx.order.findFirstOrThrow({ where: { placeId }, orderBy: { createdAt: 'desc' } });
    await lockOrder(tx, order.id);
    const result = await confirmPaidPlace(tx, placeId);
    if (result === 'CONFIRMED') await tx.order.update({ where: { id: order.id }, data: { status: 'PAID', paidAt: new Date() } });
    return result;
  });
}

/** A 1-1 request as players made them before 2026-12-08, when a 1-1 waited for
 * its coach. Nothing makes these now, but ones already stored are still answered,
 * declined or let go, so tests write them straight into the database. */
export async function storedRequest(sample: SampleClub, userId: string, startAt: string, method: 'CREDITS' | 'CARD' = 'CREDITS', options: { price?: number; holdExpiresAt?: Date; tableIndex?: number; coach?: { memberId: string; userId: string } } = {}) {
  const { answerBy } = await import('../../src/bookings/target.js');
  const { spendCredits } = await import('../../src/money/credits.js');
  const price = options.price ?? sample.coachingType.price;
  const start = new Date(startAt);
  const end = new Date(start.getTime() + sample.coachingType.minutes * 60_000);
  const now = new Date();
  return prisma.$transaction(async tx => {
    const booking = await tx.booking.create({ data: {
      businessId: sample.club.id, outletId: sample.outlet.id, kind: 'COACHING', startAt: start, endAt: end, createdById: userId,
      coachingTypeId: sample.coachingType.id, coachMemberId: options.coach?.memberId ?? sample.coachMember.id, coachUserId: options.coach?.userId ?? sample.coach.id, coachPay: sample.coachingType.coachPay,
      tables: { create: [{ tableId: sample.tables[options.tableIndex ?? 0]!.id, startAt: start, endAt: end }] },
    } });
    const place = await tx.place.create({ data: {
      businessId: sample.club.id, bookingId: booking.id, userId, status: 'REQUESTED', method, price, cancelHours: sample.club.coachingCancelHours,
      holdExpiresAt: options.holdExpiresAt ?? answerBy(start, now),
    } });
    await tx.clubPlayer.createMany({ data: [{ businessId: sample.club.id, userId }], skipDuplicates: true });
    if (method === 'CREDITS') await spendCredits(tx, { businessId: sample.club.id, userId }, price, place.id, null, now);
    return { placeId: place.id, bookingId: booking.id };
  });
}
/** A move a player asked their coach for before 2026-12-08, written straight in. */
export const storedMoveRequest = (placeId: string, to: string, askedAt = new Date()) =>
  prisma.place.update({ where: { id: placeId }, data: { moveToStartAt: new Date(to), moveRequestedAt: askedAt } });
