import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MyBooking } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedCancellation } from './helpers/booking-review.js';
import { balanceOf, clubHour, newPerson, retryKey, tableTarget } from './helpers/bookings.js';
import { acceptCards, useFakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** Money edge cases found in the 2026-12-06 QA round. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let day = 3;
beforeAll(async () => {
  useFakeStripe();
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  await acceptCards(sample);
  owner = await signIn(sample.owner);
});
beforeEach(() => { day += 1; });
afterAll(() => prisma.$disconnect());

async function ok<T>(request: PromiseLike<{ status: number; body: unknown }>) {
  const response = await request;
  if (response.status >= 300) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as T;
}
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
async function player(credits: number, expiresAt: Date | null = null) {
  const user = await newPerson('Careful Player');
  const agent = await signIn(user);
  await ok(owner.post(manage('/players')).send({ email: user.email }));
  await ok(owner.post(manage(`/players/${user.id}/credits`)).send({ idempotencyKey: randomUUID(), amount: credits, note: 'Starter', expiresAt: expiresAt?.toISOString() ?? null }));
  return { user, agent };
}
const book = (agent: Agent, target: object, expectedPrice: number, method = 'CREDITS') =>
  agent.post(`/api/clubs/${sample.club.slug}/bookings`).send({ target, method, expectedPrice, idempotencyKey: retryKey() });

describe('credits that come back', () => {
  it('give the returned part 30 more days, and nothing that had already expired', async () => {
    const { user, agent } = await player(5000, new Date(Date.now() + 10 * 86_400_000));
    const booking = await ok<MyBooking>(book(agent, tableTarget(sample, clubHour(sample, day, 10).at), 1200));
    expect(await balanceOf(sample, user.id)).toBe(3800);
    // The lot's end date passes; the expiry job has not emptied it yet.
    await prisma.creditLot.updateMany({ where: { businessId: sample.club.id, userId: user.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    expect(await balanceOf(sample, user.id)).toBe(0);
    await ok(agent.post(`/api/me/bookings/${booking.placeId}/cancel`).send(await reviewedCancellation(agent, booking.placeId)));
    // Only the 12 credits the booking used come back, for 30 days.
    expect(await balanceOf(sample, user.id)).toBe(1200);
    const lots = await prisma.creditLot.findMany({ where: { businessId: sample.club.id, userId: user.id, remaining: { gt: 0 } } });
    expect(lots.reduce((sum, lot) => sum + lot.remaining, 0)).toBe(1200);
    const history = await prisma.creditEntry.findMany({ where: { businessId: sample.club.id, userId: user.id }, orderBy: { createdAt: 'asc' } });
    expect(history.map(entry => [entry.reason, entry.delta])).toEqual([['GRANT', 5000], ['SPEND', -1200], ['EXPIRE', -3800], ['RETURN', 1200]]);
  });
});

describe('one wallet at the same moment', () => {
  it('pays for only as many bookings as it holds credits for', async () => {
    const { user, agent } = await player(1200);
    const results = await Promise.all([10, 12, 14].map(hour => book(agent, tableTarget(sample, clubHour(sample, day, hour).at, hour % 8), 1200)));
    expect(results.map(result => result.status).sort()).toEqual([201, 409, 409]);
    expect(await balanceOf(sample, user.id)).toBe(0);
  });
  it('holds at most five unpaid card bookings, however fast they are made', async () => {
    const { user, agent } = await player(100);
    const results = await Promise.all([8, 9, 10, 11, 12, 13, 14].map(hour => book(agent, tableTarget(sample, clubHour(sample, day, hour).at, 0), 1200, 'CARD')));
    expect(results.filter(result => result.status === 201)).toHaveLength(5);
    expect(await prisma.place.count({ where: { userId: user.id, status: 'AWAITING_PAYMENT' } })).toBe(5);
  });
});
