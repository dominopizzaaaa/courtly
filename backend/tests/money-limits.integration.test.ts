import { reviewedCancellation, reviewedMove } from './helpers/booking-review.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarBooking, CheckoutReview, CoachPayDetail, MyBooking, OrderDetail } from '../src/contract.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { balanceOf, clubHour, coachingTarget, newPerson, retryKey, tableTarget } from './helpers/bookings.js';
import { acceptance, acceptCards, deliver, succeededEvent, useFakeStripe, type FakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** Nobody ends up with more than they paid, or less, however refunds, moves and
 * cancellations are mixed. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let stripe: FakeStripe; let account: string; let owner: Agent; let coach: Agent; let day = 4;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  account = (await acceptCards(sample)).providerAccountId;
  [owner, coach] = await Promise.all([signIn(sample.owner), signIn(sample.coach)]);
});
beforeEach(() => { stripe = useFakeStripe(); day += 1; });
afterAll(() => prisma.$disconnect());

async function ok<T>(request: PromiseLike<{ status: number; body: unknown }>) {
  const response = await request;
  if (response.status >= 300) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as T;
}
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
const person = async () => { const user = await newPerson('Careful Player'); return { user, agent: await signIn(user) }; };
const book = (agent: Agent, target: object, expectedPrice: number, method = 'CARD') => ok<MyBooking>(agent.post(`/api/clubs/${sample.club.slug}/bookings`).send({ target, method, expectedPrice, idempotencyKey: retryKey() }));
async function pay(agent: Agent, orderId: string) {
  const review = await ok<CheckoutReview>(agent.get(`/api/me/orders/${orderId}/checkout`));
  const session = await ok<{ intentId: string }>(agent.post(`/api/me/orders/${orderId}/checkout`).send({ acceptance: acceptance(review), idempotencyKey: retryKey() }));
  const { id, providerReference } = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
  await ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(providerReference!), id)));
}
const paidTable = async (agent: Agent, hour: number, table = 7, price = 1600) => {
  const held = await book(agent, tableTarget(sample, clubHour(sample, day, hour).at, table), price);
  await pay(agent, held.orderId!);
  return { ...held, orderId: held.orderId! };
};
const move = async (agent: Agent, placeId: string, hour: number, table: number, expectedPrice: number) =>
  ok<MyBooking>(agent.post(`/api/me/bookings/${placeId}/move`).send(await reviewedMove(agent, placeId, { startAt: clubHour(sample, day, hour).at, tableId: sample.tables[table]!.id, expectedPrice })));
const cancel = async (agent: Agent, placeId: string) => ok<MyBooking>(agent.post(`/api/me/bookings/${placeId}/cancel`).send(await reviewedCancellation(agent, placeId)));
const refund = (orderId: string, amount: number) => owner.post(manage(`/orders/${orderId}/refund`)).send({ idempotencyKey: randomUUID(), amount, reason: 'Sorry' });
const credit = (userId: string, amount: number) => ok(owner.post(manage(`/players/${userId}/credits`)).send({ amount, note: 'Test' }));

describe('a card booking', () => {
  it('cannot give back more than it cost while Stripe is still working on a refund', async () => {
    const { user, agent } = await person();
    const booking = await paidTable(agent, 10);
    // Stripe took the refund but has not finished it.
    vi.mocked(stripe.provider.createRefund).mockImplementationOnce(async input => ({ id: `re_${retryKey()}`, paymentIntentId: input.paymentIntentId, amount: input.amount, state: 'PENDING', providerStatus: 'pending', currency: 'SGD', failureCode: null }));
    expect((await refund(booking.orderId, 400)).body).toMatchObject({ refundPending: 400 });
    await move(agent, booking.placeId, 10, 0, 1200);
    await cancel(agent, booking.placeId);
    expect(400 + await balanceOf(sample, user.id)).toBeLessThanOrEqual(1600);
  });
  it('returns the credits that were added to it even when the card part was refunded', async () => {
    const { user, agent } = await person();
    await ok(owner.post(manage('/players')).send({ email: user.email })); await credit(user.id, 400);
    const booking = await paidTable(agent, 11, 0, 1200);
    expect((await move(agent, booking.placeId, 11, 7, 1600)).price).toBe(1600);
    expect(await balanceOf(sample, user.id)).toBe(0);
    await ok(refund(booking.orderId, 1200));
    expect((await ok<MyBooking>(agent.get(`/api/me/bookings/${booking.placeId}`))).creditsBackNow).toBe(400);
    await cancel(agent, booking.placeId);
    expect(await balanceOf(sample, user.id)).toBe(400);
  });
  it('adds up however often it is moved up and down', async () => {
    const { user, agent } = await person();
    await ok(owner.post(manage('/players')).send({ email: user.email })); await credit(user.id, 1000);
    const booking = await paidTable(agent, 12, 4, 1400);
    for (const [table, price] of [[7, 1600], [0, 1200], [7, 1600], [4, 1400], [0, 1200], [7, 1600]] as const) await move(agent, booking.placeId, 12, table, price);
    expect(await balanceOf(sample, user.id)).toBe(800);
    await cancel(agent, booking.placeId);
    expect(await balanceOf(sample, user.id)).toBe(2400);
    await ok(refund(booking.orderId, 1400));
    expect(await balanceOf(sample, user.id)).toBe(1000);
  });
});

describe('a refunded package', () => {
  it('does not come back to life when a booking it paid for is cancelled', async () => {
    const { user, agent } = await person();
    const order = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: sample.package.id } }));
    await pay(agent, order.id);
    const booking = await book(agent, tableTarget(sample, clubHour(sample, day, 10).at), 1200, 'CREDITS');
    await ok(refund(order.id, 12_000));
    expect(await balanceOf(sample, user.id)).toBe(0);
    await cancel(agent, booking.placeId);
    expect(await balanceOf(sample, user.id)).toBe(0);
  });
});

describe('coach pay', () => {
  /** A confirmed 1-1 that ended, by booking it ahead and moving the clock back. */
  async function lesson(hour: number) {
    const { user, agent } = await person();
    await ok(owner.post(manage('/players')).send({ email: user.email })); await credit(user.id, 8000);
    const request = await book(agent, coachingTarget(sample, clubHour(sample, day, hour).at), 8000, 'CREDITS');
    await ok(coach.post(manage(`/places/${request.placeId}/accept`)).send({}));
    const { bookingId } = await prisma.place.findUniqueOrThrow({ where: { id: request.placeId } });
    return { user, agent, placeId: request.placeId, bookingId };
  }
  const end = (bookingId: string, hoursAgo: number) => {
    const startAt = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 - hoursAgo * 3_600_000);
    return prisma.booking.update({ where: { id: bookingId }, data: { startAt, endAt: new Date(startAt.getTime() + 3_600_000) } });
  };
  const detail = () => ok<CoachPayDetail>(owner.get(manage(`/coach-pay/${sample.coachMember.id}`)));
  const payOut = (bookingIds: string[]) => owner.post(manage(`/coach-pay/${sample.coachMember.id}/payouts`)).send({ bookingIds, paidAt: new Date().toISOString(), note: '' });

  it('stays owed for a late cancellation when the club is kind to the player', async () => {
    const { user, placeId, bookingId } = await lesson(10);
    await end(bookingId, 3);
    await ok(owner.post(manage(`/places/${placeId}/cancel`)).send({ reason: '', giveBack: false }));
    expect((await detail()).unpaid).toEqual([expect.objectContaining({ bookingId, due: true, pay: 5000 })]);
    await ok(owner.post(manage(`/places/${placeId}/cancel`)).send({ reason: '', giveBack: true }));
    expect(await balanceOf(sample, user.id)).toBe(8000);
    // coachPayDue alone decides, and nobody changed it.
    expect((await detail()).unpaid).toEqual([expect.objectContaining({ bookingId, due: true, pay: 5000 })]);
    await ok(payOut([bookingId]));
  });
  it('is never recorded for a session that is cancelled at the same moment', async () => {
    for (let round = 0; round < 6; round += 1) {
      const { bookingId } = await lesson(9 + round);
      await end(bookingId, 5 + 2 * round);
      const cancelling = await signIn(sample.owner);
      await Promise.all([payOut([bookingId]), cancelling.post(manage(`/bookings/${bookingId}/cancel`)).send({ reason: 'Oops', series: false })]);
      const after = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
      expect([after.status, after.coachPayoutId !== null]).not.toEqual(['CANCELLED', true]);
    }
  });
});
