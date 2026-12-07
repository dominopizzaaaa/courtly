import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckoutReview, MyBooking, OrderDetail } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { PaymentProviderError } from '../src/payments/provider.js';
import { sweepStripePayments } from '../src/payments/sweep.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedCancellation, reviewedMove } from './helpers/booking-review.js';
import { balanceOf, clubHour, newPerson, noticesTo, retryKey, tableTarget } from './helpers/bookings.js';
import { acceptance, acceptCards, deliver, succeededEvent, useFakeStripe, type FakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** Money edge cases found in the 2026-12-07 QA round. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let stripe: FakeStripe; let account: string;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  account = (await acceptCards(sample)).providerAccountId;
  owner = await signIn(sample.owner);
});
beforeEach(() => { stripe = useFakeStripe(); });
afterAll(() => prisma.$disconnect());

async function ok<T>(request: PromiseLike<{ status: number; body: unknown }>) {
  const response = await request;
  if (response.status >= 300) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as T;
}
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
async function buyer() {
  const user = await newPerson('Careful Buyer');
  const agent = await signIn(user);
  const order = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: sample.package.id } }));
  return { user, agent, order };
}
/** A checkout the buyer has opened and not paid yet. */
async function opened(agent: Agent, orderId: string) {
  const review = await ok<CheckoutReview>(agent.get(`/api/me/orders/${orderId}/checkout`));
  const session = await ok<{ intentId: string }>(agent.post(`/api/me/orders/${orderId}/checkout`).send({ acceptance: acceptance(review), idempotencyKey: retryKey() }));
  const { id, providerReference } = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
  return { id, stripeId: providerReference! };
}
async function paidPackage() {
  const bought = await buyer();
  const intent = await opened(bought.agent, bought.order.id);
  await ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(intent.stripeId), intent.id)));
  return { ...bought, ...intent };
}
const refund = (orderId: string, amount: number) => owner.post(manage(`/orders/${orderId}/refund`)).send({ idempotencyKey: randomUUID(), amount, reason: 'Sorry' });
const orderNow = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { refunds: true } });
const attention = () => prisma.notification.count({ where: { userId: sample.owner.id, type: 'STRIPE_ATTENTION', title: 'A card refund did not go through' } });
const later = () => sweepStripePayments(stripe.provider, { businessIds: [sample.club.id], now: new Date(Date.now() + 6 * 60_000) });
const quietly = async <T>(run: () => Promise<T>) => { const log = vi.spyOn(console, 'error').mockImplementation(() => undefined); try { return await run(); } finally { log.mockRestore(); } };

describe('a payment Stripe says succeeded', () => {
  it('is delivered even when a failure was recorded with a later time', async () => {
    const { user, agent, order } = await buyer();
    const intent = await opened(agent, order.id);
    const now = Math.floor(Date.now() / 1000);
    await ok(deliver('payment_intent.payment_failed', account, {
      id: intent.stripeId, status: 'requires_payment_method', amount: 12000, currency: 'sgd', metadata: { courtlyPaymentIntentId: intent.id }, last_payment_error: { code: 'card_declined' },
    }, { created: now + 2 }));
    expect(await prisma.paymentIntent.findUniqueOrThrow({ where: { id: intent.id } })).toMatchObject({ status: 'FAILED' });
    // Stripe's clock and the order its events arrive in decide nothing: the card was charged.
    await ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(intent.stripeId), intent.id), { created: now }));
    expect(await prisma.paymentIntent.findUniqueOrThrow({ where: { id: intent.id } })).toMatchObject({ status: 'SUCCEEDED' });
    expect(await orderNow(order.id)).toMatchObject({ status: 'PAID' });
    expect(await balanceOf(sample, user.id)).toBe(14400);
  });
});

describe('a refund made in the club’s Stripe Dashboard', () => {
  it('is recorded once when Stripe sends its events at the same moment', async () => {
    const { user, order, stripeId } = await paidPackage();
    const id = `re_${randomUUID()}`;
    const event = (type: string, status: string) => deliver(type, account, { id, payment_intent: stripeId, status, amount: 2000, currency: 'sgd', metadata: {} });
    const answers = await Promise.all([event('refund.created', 'pending'), ...Array.from({ length: 7 }, () => event('refund.updated', 'succeeded'))]);
    expect(answers.map(answer => answer.status)).toEqual(Array.from({ length: 8 }, () => 200));
    const after = await orderNow(order.id);
    expect(after).toMatchObject({ status: 'PAID', refundedAmount: 2000 });
    expect(after.refunds.map(row => [row.status, row.amount])).toEqual([['SUCCEEDED', 2000]]);
    // Only part of the money went back, and not through Courtly, so the credits stay.
    expect(await balanceOf(sample, user.id)).toBe(14400);
  });
});

describe('a refund Stripe never answered', () => {
  const stripeIsDown = () => vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_TIMEOUT', { status: 504, transient: true }));
  const stripeRefuses = (providerCode: string, status = 400) => vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_REJECTED', { status, providerCode }));

  it('tells the club when Stripe refuses it later, because nobody is watching by then', async () => {
    const { user, order } = await paidPackage();
    stripeIsDown();
    expect((await refund(order.id, 12000).expect(200)).body).toMatchObject({ status: 'PAID', refundPending: 12000 });
    expect(await balanceOf(sample, user.id)).toBe(0);
    const before = await attention();
    stripeRefuses('insufficient_funds');
    await quietly(later);
    expect(await orderNow(order.id)).toMatchObject({ status: 'PAID', refundedAmount: 0, refunds: [expect.objectContaining({ status: 'FAILED' })] });
    expect(await balanceOf(sample, user.id)).toBe(14400);
    expect(await attention()).toBe(before + 1);
  });

  it('does not stay pending for ever when the club then disconnects Stripe', async () => {
    const { user, order } = await paidPackage();
    stripeIsDown();
    await refund(order.id, 12000).expect(200);
    await ok(deliver('account.application.deauthorized', account, { id: 'ca_courtly', object: 'application' }));
    try {
      // Stripe no longer lets Courtly act for this account.
      stripeRefuses('account_invalid', 403);
      const before = await attention();
      await quietly(later);
      expect(await orderNow(order.id)).toMatchObject({ status: 'PAID', refundedAmount: 0, refunds: [expect.objectContaining({ status: 'FAILED', failureCode: 'account_invalid' })] });
      // The buyer has what the refund took, and staff can settle it another way.
      expect(await balanceOf(sample, user.id)).toBe(14400);
      expect(await attention()).toBe(before + 1);
    } finally {
      await prisma.businessPaymentAccount.update({ where: { businessId: sample.club.id }, data: { deauthorizedAt: null, chargesEnabled: true, payoutsEnabled: true, onboardingState: 'ACTIVE' } });
    }
  });

  it('keeps waiting for one Stripe had accepted before the club disconnected', async () => {
    const { user, order } = await paidPackage();
    vi.mocked(stripe.provider.createRefund).mockImplementationOnce(async input => ({ id: `re_${randomUUID()}`, paymentIntentId: input.paymentIntentId, amount: input.amount, state: 'PENDING', providerStatus: 'pending', currency: 'SGD', failureCode: null }));
    await refund(order.id, 12000).expect(200);
    await ok(deliver('account.application.deauthorized', account, { id: 'ca_courtly', object: 'application' }));
    try {
      await later();
      expect(stripe.provider.retrieveRefund).not.toHaveBeenCalled();
      // The money is on its way, so the credits stay taken back.
      expect(await orderNow(order.id)).toMatchObject({ status: 'PAID', refunds: [expect.objectContaining({ status: 'PENDING' })] });
      expect(await balanceOf(sample, user.id)).toBe(0);
    } finally {
      await prisma.businessPaymentAccount.update({ where: { businessId: sample.club.id }, data: { deauthorizedAt: null, chargesEnabled: true, payoutsEnabled: true, onboardingState: 'ACTIVE' } });
    }
  });
});

describe('a card booking moved to a cheaper time while its refund was on its way', () => {
  /** A Private table paid by card, with a refund of `amount` that Stripe has taken and not finished. */
  async function refunding(hour: number, amount: number) {
    const user = await newPerson('Careful Mover'); const agent = await signIn(user);
    const held = await ok<MyBooking>(agent.post(`/api/clubs/${sample.club.slug}/bookings`).send({ target: tableTarget(sample, clubHour(sample, 9, hour).at, 7), method: 'CARD', expectedPrice: 1600, idempotencyKey: retryKey() }));
    const intent = await opened(agent, held.orderId!);
    await ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(intent.stripeId), intent.id)));
    vi.mocked(stripe.provider.createRefund).mockImplementationOnce(async input => ({ id: `re_${randomUUID()}`, paymentIntentId: input.paymentIntentId, amount: input.amount, state: 'PENDING', providerStatus: 'pending', currency: 'SGD', failureCode: null }));
    await ok(refund(held.orderId!, amount));
    await ok(agent.post(`/api/me/bookings/${held.placeId}/move`).send(await reviewedMove(agent, held.placeId, { startAt: clubHour(sample, 9, hour).at, tableId: sample.tables[0]!.id, expectedPrice: 1200 })));
    const row = await prisma.paymentRefund.findFirstOrThrow({ where: { orderId: held.orderId! } });
    const answer = (status: string) => ok(deliver(status === 'failed' ? 'refund.failed' : 'refund.updated', account, { id: row.providerRefundId, payment_intent: intent.stripeId, status, amount, currency: 'sgd', metadata: { courtlyPaymentRefundId: row.id } }));
    const cancel = async () => ok(agent.post(`/api/me/bookings/${held.placeId}/cancel`).send(await reviewedCancellation(agent, held.placeId)));
    return { user, answer, cancel };
  }

  it('gets the difference as credits when Stripe refuses the refund, and no more than was paid', async () => {
    const { user, answer, cancel } = await refunding(10, 1600);
    // All the money was on its way back, so the move had nothing to return.
    expect(await balanceOf(sample, user.id)).toBe(0);
    await answer('failed');
    expect(await balanceOf(sample, user.id)).toBe(400);
    expect((await noticesTo(user.id)).at(-1)).toMatchObject({ title: '4 credits added', body: expect.stringContaining('moved to a cheaper time') });
    // Stripe repeating itself adds nothing.
    await answer('failed');
    expect(await balanceOf(sample, user.id)).toBe(400);
    await cancel();
    expect(await balanceOf(sample, user.id)).toBe(1600);
  });

  it('gets only what the move could not return when part of the money was staying', async () => {
    // S$2 was staying, so the move returned 2 credits at once; S$14 was on its way.
    const { user, answer, cancel } = await refunding(12, 1400);
    expect(await balanceOf(sample, user.id)).toBe(200);
    await answer('failed');
    expect(await balanceOf(sample, user.id)).toBe(400);
    await cancel();
    expect(await balanceOf(sample, user.id)).toBe(1600);
  });

  it('gets nothing more when the refund goes through', async () => {
    const { user, answer, cancel } = await refunding(14, 1600);
    await answer('succeeded');
    expect(await balanceOf(sample, user.id)).toBe(0);
    await cancel();
    expect(await balanceOf(sample, user.id)).toBe(0);
  });
});
