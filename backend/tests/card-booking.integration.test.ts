import { reviewedCancellation } from './helpers/booking-review.js';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { CheckoutReview, MyBooking } from '../src/contract.js';
import { releaseExpiredHolds } from '../src/bookings/ending.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { balanceOf, clubHour, coachingTarget, newPerson, retryKey, tableTarget } from './helpers/bookings.js';
import { acceptance, acceptCards, deliver, succeededEvent, useFakeStripe, type FakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** The whole way through, with only Stripe itself replaced: book, pay, and what
 * happens when the two disagree. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let stripe: FakeStripe; let account: string; let day = 2;
beforeAll(async () => { sample = await prisma.$transaction(tx => createSampleClub(tx)); account = (await acceptCards(sample)).providerAccountId; });
beforeEach(() => { stripe = useFakeStripe(); day += 1; });
afterAll(() => prisma.$disconnect());

async function ok<T>(request: PromiseLike<{ status: number; body: unknown }>) {
  const response = await request;
  if (response.status >= 300) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as T;
}
const book = (agent: Agent, target: object, expectedPrice: number) => ok<MyBooking>(agent.post(`/api/clubs/${sample.club.slug}/bookings`).send({ target, method: 'CARD', expectedPrice, idempotencyKey: retryKey() }));
const detail = (agent: Agent, placeId: string) => ok<MyBooking>(agent.get(`/api/me/bookings/${placeId}`));
/** Open the payment page and accept. Nothing is paid yet. */
async function checkout(agent: Agent, orderId: string) {
  const review = await ok<CheckoutReview>(agent.get(`/api/me/orders/${orderId}/checkout`));
  const session = await ok<{ intentId: string }>(agent.post(`/api/me/orders/${orderId}/checkout`).send({ acceptance: acceptance(review), idempotencyKey: retryKey() }));
  const intent = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
  return { localId: intent.id, reference: intent.providerReference! };
}
const payInStripe = (payment: { localId: string; reference: string }) => ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(payment.reference), payment.localId)));

it('a table is held, paid, confirmed, and cancelling in time gives credits', async () => {
  const person = await newPerson('Card Player'); const agent = await signIn(person);
  const held = await book(agent, tableTarget(sample, clubHour(sample, day + 4, 10).at), 1200);
  expect(held).toMatchObject({ status: 'AWAITING_PAYMENT', orderId: expect.any(String) });
  const payment = await checkout(agent, held.orderId!);
  await payInStripe(payment); await payInStripe(payment);
  expect(await detail(agent, held.placeId)).toMatchObject({ status: 'CONFIRMED', orderId: null });
  expect((await ok<{ status: string }>(agent.get(`/api/me/orders/${held.orderId}`))).status).toBe('PAID');
  await ok(agent.post(`/api/me/bookings/${held.placeId}/cancel`).send(await reviewedCancellation(agent, held.placeId)));
  expect(await balanceOf(sample, person.id)).toBe(1200);
  expect(stripe.refunds.size).toBe(0);
});

it('a 1-1 is paid only after the coach accepts', async () => {
  const agent = await signIn(await newPerson('Card Student')); const coach = await signIn(sample.coach);
  const request = await book(agent, coachingTarget(sample, clubHour(sample, day + 4, 11).at), 8000);
  expect(request).toMatchObject({ status: 'REQUESTED', orderId: null });
  await ok(coach.post(`/api/clubs/${sample.club.slug}/manage/places/${request.placeId}/accept`).send({}));
  const accepted = await detail(agent, request.placeId);
  expect(accepted).toMatchObject({ status: 'AWAITING_PAYMENT', orderId: expect.any(String) });
  await payInStripe(await checkout(agent, accepted.orderId!));
  expect((await detail(agent, request.placeId)).status).toBe('CONFIRMED');
});

it('money that arrives after the hold ended is refunded in full', async () => {
  const person = await newPerson('Slow Player'); const agent = await signIn(person);
  const held = await book(agent, tableTarget(sample, clubHour(sample, day + 4, 12).at), 1200);
  const payment = await checkout(agent, held.orderId!);
  await releaseExpiredHolds({ bookingId: (await prisma.place.findUniqueOrThrow({ where: { id: held.placeId } })).bookingId }, new Date(Date.now() + 3_600_000));
  await payInStripe(payment);
  expect((await detail(agent, held.placeId)).status).toBe('CANCELLED');
  expect([...stripe.refunds.values()].map(refund => refund.amount)).toEqual([1200]);
  expect(await balanceOf(sample, person.id)).toBe(0);
});

it('a refunded payment cannot also become credits', async () => {
  const person = await newPerson('Refunded Player'); const agent = await signIn(person); const owner = await signIn(sample.owner);
  const held = await book(agent, tableTarget(sample, clubHour(sample, day + 4, 13).at), 1200);
  await payInStripe(await checkout(agent, held.orderId!));
  await ok(owner.post(`/api/clubs/${sample.club.slug}/manage/orders/${held.orderId}/refund`).send({ idempotencyKey: retryKey(), amount: 1200, reason: 'Sorry' }));
  const after = await detail(agent, held.placeId);
  if (after.status !== 'CANCELLED') await ok(agent.post(`/api/me/bookings/${held.placeId}/cancel`).send(await reviewedCancellation(agent, held.placeId)));
  expect(await balanceOf(sample, person.id)).toBe(0);
});
