import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutReview, MyBooking, OrderDetail } from '../src/contract.js';
import { clubDate } from '../src/club-time.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedCancellation } from './helpers/booking-review.js';
import { balanceOf, clubHour, newPerson, retryKey, tableTarget } from './helpers/bookings.js';
import { PaymentProviderError } from '../src/payments/provider.js';
import { releaseExpiredHolds } from '../src/bookings/ending.js';
import { acceptance, acceptCards, deliver, succeededEvent, useFakeStripe, type FakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** Money edge cases found in the 2026-12-06 QA round. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let stripe: FakeStripe; let account: string; let day = 3;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  account = (await acceptCards(sample)).providerAccountId;
  owner = await signIn(sample.owner);
});
beforeEach(() => { stripe = useFakeStripe(); day += 1; });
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
async function pay(agent: Agent, orderId: string) {
  const review = await ok<CheckoutReview>(agent.get(`/api/me/orders/${orderId}/checkout`));
  const session = await ok<{ intentId: string }>(agent.post(`/api/me/orders/${orderId}/checkout`).send({ acceptance: acceptance(review), idempotencyKey: retryKey() }));
  const { id, providerReference } = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
  await ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(providerReference!), id)));
}
const refund = (orderId: string, amount: number) => owner.post(manage(`/orders/${orderId}/refund`)).send({ idempotencyKey: randomUUID(), amount, reason: 'Sorry' });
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

describe('a refund Stripe refuses', () => {
  it('gives back what it took even after an earlier refund went through', async () => {
    const { user, agent } = await player(100);
    const order = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: sample.package.id } }));
    await pay(agent, order.id);
    const booking = await ok<MyBooking>(book(agent, tableTarget(sample, clubHour(sample, day, 10).at), 1200));
    const lot = () => prisma.creditLot.findUniqueOrThrow({ where: { orderId: order.id } });
    await ok(refund(order.id, 1000));
    expect((await lot()).remaining).toBe(0);
    // The booking those credits paid for is cancelled in time, so they come back.
    await ok(agent.post(`/api/me/bookings/${booking.placeId}/cancel`).send(await reviewedCancellation(agent, booking.placeId)));
    expect((await lot()).remaining).toBe(1200);
    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'insufficient_funds' }));
    expect((await refund(order.id, 1000)).status).toBe(400);
    expect((await lot()).remaining).toBe(1200);
    expect(await balanceOf(sample, user.id)).toBe(100 + 1200);
    // A refund that does go through after that still takes them.
    await ok(refund(order.id, 1000));
    expect((await lot()).remaining).toBe(0);
  });
  it('gives back no more than it took when the first refund was refused too', async () => {
    const { user, agent } = await player(100);
    const order = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: sample.package.id } }));
    await pay(agent, order.id);
    for (let tries = 0; tries < 2; tries += 1) {
      vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'insufficient_funds' }));
      expect((await refund(order.id, 12000)).status).toBe(400);
      expect(await balanceOf(sample, user.id)).toBe(100 + 14400);
    }
  });
  it('gives credits that expired while it was pending 30 more days', async () => {
    const { user, agent } = await player(100);
    const order = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: sample.package.id } }));
    await pay(agent, order.id);
    vi.mocked(stripe.provider.createRefund).mockImplementationOnce(async input => ({ id: `re_${retryKey()}`, paymentIntentId: input.paymentIntentId, amount: input.amount, state: 'PENDING', providerStatus: 'pending', currency: 'SGD', failureCode: null }));
    await ok(refund(order.id, 12000));
    expect(await balanceOf(sample, user.id)).toBe(100);
    const { providerRefundId, paymentIntent } = await prisma.paymentRefund.findFirstOrThrow({ where: { orderId: order.id }, include: { paymentIntent: true } });
    // Days later the package's own end date has passed, and then Stripe gives up.
    await prisma.creditLot.update({ where: { orderId: order.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    await ok(deliver('refund.failed', account, { id: providerRefundId, payment_intent: paymentIntent!.providerReference, status: 'failed', amount: 12000, currency: 'sgd', failure_reason: 'expired_or_canceled_card', metadata: {} }));
    expect(await balanceOf(sample, user.id)).toBe(100 + 14400);
    const lot = await prisma.creditLot.findUniqueOrThrow({ where: { orderId: order.id } });
    expect(lot.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
  });
  it('turns the money into credits when the booking it paid for was cancelled meanwhile', async () => {
    for (const asked of [1600, 500]) {
      day += 1;
      const { user, agent } = await player(100);
      const held = await ok<MyBooking>(book(agent, tableTarget(sample, clubHour(sample, day, 10).at, 7), 1600, 'CARD'));
      await pay(agent, held.orderId!);
      vi.mocked(stripe.provider.createRefund).mockImplementationOnce(async input => ({ id: `re_${retryKey()}`, paymentIntentId: input.paymentIntentId, amount: input.amount, state: 'PENDING', providerStatus: 'pending', currency: 'SGD', failureCode: null }));
      await ok(refund(held.orderId!, asked));
      // Cancelled in time while the money is on its way back: only the rest becomes credits.
      await ok(agent.post(`/api/me/bookings/${held.placeId}/cancel`).send(await reviewedCancellation(agent, held.placeId)));
      expect(await balanceOf(sample, user.id)).toBe(100 + 1600 - asked);
      const { providerRefundId, paymentIntent } = await prisma.paymentRefund.findFirstOrThrow({ where: { orderId: held.orderId! }, include: { paymentIntent: true } });
      const failed = { id: providerRefundId, payment_intent: paymentIntent!.providerReference, status: 'failed', amount: asked, currency: 'sgd', failure_reason: 'unknown', metadata: {} };
      await ok(deliver('refund.failed', account, failed));
      await ok(deliver('refund.failed', account, failed));
      // The money stayed with the club after all, so it becomes credits like the rest.
      expect(await balanceOf(sample, user.id)).toBe(100 + 1600);
      // The player is told, and staff are not asked to pay it back another way too.
      const told = await prisma.notification.findMany({ where: { userId: user.id, body: { contains: 'did not go through' } } });
      expect(told).toHaveLength(1);
      const team = await prisma.notification.findFirstOrThrow({ where: { userId: sample.owner.id, type: 'STRIPE_ATTENTION', body: { contains: 'became' } }, orderBy: { createdAt: 'desc' } });
      expect(team.body).toContain('There is nothing else to do');
      expect(team.body).not.toContain('pay the player back another way');
      const order = await ok<OrderDetail>(agent.get(`/api/me/orders/${held.orderId}`));
      expect(order).toMatchObject({ refundedAmount: 0, refundPending: 0, place: { status: 'CANCELLED', creditsReturned: 1600 } });
      // And refunding the card now takes those credits back.
      await ok(refund(held.orderId!, 1600));
      expect(await balanceOf(sample, user.id)).toBe(100);
    }
  });
  it('does the same for a refund made in the Stripe Dashboard', async () => {
    const { user, agent } = await player(100);
    const held = await ok<MyBooking>(book(agent, tableTarget(sample, clubHour(sample, day, 10).at, 7), 1600, 'CARD'));
    await pay(agent, held.orderId!);
    const { providerReference } = await prisma.paymentIntent.findFirstOrThrow({ where: { orderId: held.orderId! } });
    const dashboard = { id: `re_${retryKey()}`, payment_intent: providerReference, status: 'pending', amount: 600, currency: 'sgd', metadata: {} };
    await ok(deliver('refund.created', account, dashboard));
    await ok(agent.post(`/api/me/bookings/${held.placeId}/cancel`).send(await reviewedCancellation(agent, held.placeId)));
    expect(await balanceOf(sample, user.id)).toBe(100 + 1000);
    await ok(deliver('refund.failed', account, { ...dashboard, status: 'failed' }));
    expect(await balanceOf(sample, user.id)).toBe(100 + 1600);
  });
});

describe('a refund that fails for money that never paid for a booking', () => {
  it('never becomes credits when the payment came after the hold had ended', async () => {
    const { user, agent } = await player(100);
    const held = await ok<MyBooking>(book(agent, tableTarget(sample, clubHour(sample, day, 10).at, 7), 1600, 'CARD'));
    const review = await ok<CheckoutReview>(agent.get(`/api/me/orders/${held.orderId}/checkout`));
    const session = await ok<{ intentId: string }>(agent.post(`/api/me/orders/${held.orderId}/checkout`).send({ acceptance: acceptance(review), idempotencyKey: retryKey() }));
    const { id, providerReference, } = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
    const { bookingId } = await prisma.place.findUniqueOrThrow({ where: { id: held.placeId } });
    await releaseExpiredHolds({ bookingId }, new Date(Date.now() + 3_600_000));
    // The automatic refund of the late payment is refused, and so is the club's own try.
    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'expired_or_canceled_card' }));
    await ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(providerReference!), id)));
    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'expired_or_canceled_card' }));
    const answer = await refund(held.orderId!, 1600);
    expect(answer.status).toBe(400);
    expect(JSON.stringify(answer.body)).toContain('give the money back another way');
    expect(await balanceOf(sample, user.id)).toBe(100);
  });
  it('gives nothing back when the whole order was already refunded in the Stripe Dashboard', async () => {
    const { user, agent } = await player(100);
    const order = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: sample.package.id } }));
    await pay(agent, order.id);
    const { amount } = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    vi.mocked(stripe.provider.createRefund).mockImplementationOnce(async input => ({ id: `re_${retryKey()}`, paymentIntentId: input.paymentIntentId, amount: input.amount, state: 'PENDING', providerStatus: 'pending', currency: 'SGD', failureCode: null }));
    await ok(refund(order.id, 600));
    expect(await balanceOf(sample, user.id)).toBe(100);
    // Meanwhile the club refunds everything in its Stripe Dashboard.
    const { providerReference } = await prisma.paymentIntent.findFirstOrThrow({ where: { orderId: order.id } });
    await ok(deliver('refund.created', account, { id: `re_${retryKey()}`, payment_intent: providerReference, status: 'succeeded', amount, currency: 'sgd', metadata: {} }));
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('REFUNDED');
    // The staff refund is then refused: the package's credits stay taken back.
    const { providerRefundId } = await prisma.paymentRefund.findFirstOrThrow({ where: { orderId: order.id, requestedByUserId: { not: null } } });
    await ok(deliver('refund.failed', account, { id: providerRefundId, payment_intent: providerReference, status: 'failed', amount: 600, currency: 'sgd', failure_reason: 'unknown', metadata: {} }));
    expect(await balanceOf(sample, user.id)).toBe(100);
  });
});

describe('a receipt', () => {
  it('is numbered by the club’s date it was paid on', async () => {
    const { agent } = await player(100);
    const order = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: sample.package.id } }));
    const review = await ok<CheckoutReview>(agent.get(`/api/me/orders/${order.id}/checkout`));
    const session = await ok<{ intentId: string }>(agent.post(`/api/me/orders/${order.id}/checkout`).send({ acceptance: acceptance(review), idempotencyKey: retryKey() }));
    const { id, providerReference } = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
    // 1:30 am in Singapore is still the day before in UTC.
    const paidAt = new Date(Math.floor(Date.now() / 86_400_000) * 86_400_000 - 6.5 * 3_600_000);
    await ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(providerReference!), id), { created: paidAt.getTime() / 1000 }));
    const receipt = await prisma.paymentReceipt.findFirstOrThrow({ where: { orderId: order.id } });
    expect(receipt.receiptNumber.slice(4, 12)).toBe(clubDate(sample.club, paidAt).replaceAll('-', ''));
    expect(receipt.receiptNumber.slice(4, 12)).not.toBe(paidAt.toISOString().slice(0, 10).replaceAll('-', ''));
  });
});

describe('staff money changes', () => {
  it('are limited per person, before Stripe is asked or anyone is told', async () => {
    const { user } = await player(100);
    const tries = [
      { send: () => owner.post(manage('/orders/no-such-order/refund')).send({ idempotencyKey: randomUUID(), amount: 100, reason: 'Sorry' }), limit: 30 },
      { send: () => owner.post(manage(`/players/${user.id}/credits`)).send({ idempotencyKey: randomUUID(), amount: -999_999, note: 'Too many' }), limit: 120 },
      { send: () => owner.post(manage('/payouts/no-such-payout/reverse')).send({}), limit: 60 },
    ];
    config.e2eRateLimitBypass = false;
    try {
      for (const { send, limit } of tries) {
        for (let attempt = 0; attempt < limit; attempt += 1) expect((await send()).status).not.toBe(429);
        expect((await send()).status).toBe(429);
      }
    } finally { config.e2eRateLimitBypass = true; }
    expect(stripe.provider.createRefund).not.toHaveBeenCalled();
    expect(await prisma.notification.count({ where: { userId: user.id, type: 'CREDITS_ADDED', title: { contains: 'taken off' } } })).toBe(0);
  });
});
