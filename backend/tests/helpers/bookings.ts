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
export const balanceOf = (sample: Pick<SampleClub, 'club'>, userId: string) => creditBalance(prisma, { businessId: sample.club.id, userId }, null);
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
