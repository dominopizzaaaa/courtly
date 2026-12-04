import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db.js';
import { openOrder } from '../src/money/orders.js';
import { checkoutReview, closeCheckoutAttempt, startCheckout } from '../src/payments/checkout.js';
import { assertPaymentCommercialApprovalEnabled, liveCheckoutBlockReasons } from '../src/payments/compliance.js';
import { applyProviderPaymentIntent, providerIntentFromWebhook } from '../src/payments/fulfillment.js';
import { PaymentProviderError } from '../src/payments/provider.js';
import { sweepStripePayments } from '../src/payments/sweep.js';
import type { StripeWebhookEvent } from '../src/payments/webhooks.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { acceptCards, acceptance, heldPlace, releasePlace, useFakeStripe, type FakeStripe } from './helpers/payments.js';

vi.mock('../src/bookings/places.js', async () => (await import('./helpers/places.js')).fakePlaces());

let sample: SampleClub;
let stripe: FakeStripe;
beforeAll(async () => { sample = await prisma.$transaction(tx => createSampleClub(tx)); await acceptCards(sample); });
beforeEach(() => { stripe = useFakeStripe(); vi.clearAllMocks(); });
afterAll(() => prisma.$disconnect());

async function start(orderId: string, idempotencyKey = randomUUID(), userId = sample.player.id) {
  return startCheckout(stripe.provider, { userId, orderId, idempotencyKey, sessionId: 's'.repeat(64), acceptance: acceptance(await checkoutReview(userId, orderId)) });
}
const local = (id: string) => prisma.paymentIntent.findUniqueOrThrow({ where: { id } });
const order = (id: string) => prisma.order.findUniqueOrThrow({ where: { id } });
const refundOf = (id: string) => prisma.paymentRefund.findFirstOrThrow({ where: { paymentIntentId: id } });
const sweep = (now = new Date()) => sweepStripePayments(stripe.provider, { now, businessIds: [sample.club.id] });
const quietly = async <T>(run: () => Promise<T>) => { const log = vi.spyOn(console, 'error').mockImplementation(() => undefined); try { return await run(); } finally { log.mockRestore(); } };

describe('one open payment per order', () => {
  it('gives a reloaded page, another tab and a retry the same Stripe payment', async () => {
    const held = await heldPlace(sample);
    const key = randomUUID();
    const first = await start(held.order.id, key);
    const others = await Promise.all([start(held.order.id), start(held.order.id), start(held.order.id, key)]);
    for (const other of others) expect(other).toMatchObject({ replay: true, clientSecret: first.clientSecret, intent: { id: first.intent.id } });
    expect(stripe.intents.size).toBe(1);
    // The hold is also the last moment to pay.
    expect(first.intent.expiresAt).toEqual(held.place.holdExpiresAt);
    await expect(prisma.paymentIntent.create({ data: { ...(await local(first.intent.id)), id: undefined, checkoutSnapshot: {}, authenticationEvidence: undefined, idempotencyKey: randomUUID(), providerReference: null } })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('charges the club’s own account, in the order’s amount, with no fee for Courtly', async () => {
    const held = await heldPlace(sample);
    const { intent } = await start(held.order.id);
    const account = await prisma.businessPaymentAccount.findUniqueOrThrow({ where: { businessId: sample.club.id } });
    const sent = vi.mocked(stripe.provider.createPaymentIntent).mock.calls[0]![0];
    expect(sent).toMatchObject({ amount: 1200, currency: 'SGD', providerAccountReference: account.providerAccountId, idempotencyKey: `courtly:${intent.id}` });
    expect(Object.keys(sent).join()).not.toMatch(/fee/iu);
  });

  it('keeps one person’s order and key away from everyone else', async () => {
    const held = await heldPlace(sample);
    await expect(checkoutReview(sample.coach.id, held.order.id)).rejects.toMatchObject({ status: 404 });
    const key = randomUUID();
    await start(held.order.id, key);
    await expect(start((await heldPlace(sample)).order.id, key)).rejects.toMatchObject({ status: 409 });
  });

  it('asks again when the review changed, then closes the old payment at Stripe', async () => {
    const held = await heldPlace(sample);
    const shown = await checkoutReview(sample.player.id, held.order.id);
    const first = await start(held.order.id);
    await prisma.business.update({ where: { id: sample.club.id }, data: { supportAddress: `${randomUUID()} New Road` } });
    await expect(startCheckout(stripe.provider, { userId: sample.player.id, orderId: held.order.id, idempotencyKey: randomUUID(), sessionId: 's', acceptance: acceptance(shown) }))
      .rejects.toMatchObject({ status: 409, details: { code: 'CHECKOUT_REVIEW_CHANGED' } });
    const second = await start(held.order.id);
    expect(second.intent.id).not.toBe(first.intent.id);
    expect(stripe.intents.get(first.intent.providerReference!)!.state).toBe('CANCELLED');
    expect(await local(first.intent.id)).toMatchObject({ status: 'CANCELLED' });
  });

  it('retries a declined card on the same payment', async () => {
    const held = await heldPlace(sample);
    const first = await start(held.order.id);
    await applyProviderPaymentIntent(first.intent.id, { ...stripe.intents.get(first.intent.providerReference!)!, state: 'FAILED', failureCode: 'card_declined' });
    expect(await local(first.intent.id)).toMatchObject({ status: 'FAILED', failureCode: 'card_declined' });
    expect((await start(held.order.id)).intent).toMatchObject({ id: first.intent.id, status: 'REQUIRES_CONFIRMATION', failureCode: null, failedAt: null });
  });

  it('recovers from a payment that never reached Stripe', async () => {
    const held = await heldPlace(sample);
    vi.mocked(stripe.provider.createPaymentIntent).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_TIMEOUT', { status: 504, transient: true }));
    await expect(start(held.order.id)).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });
    const stuck = await prisma.paymentIntent.findFirstOrThrow({ where: { orderId: held.order.id } });
    expect((await start(held.order.id)).intent).toMatchObject({ id: stuck.id, providerReference: expect.any(String) });
  });

  it('refuses a released or expired place, and waits while a payment is processing', async () => {
    const released = await heldPlace(sample);
    await releasePlace(released.place.id);
    await expect(start(released.order.id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('released') });
    const late = await heldPlace(sample);
    await prisma.place.update({ where: { id: late.place.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    await expect(start(late.order.id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('ran out') });
    const busy = await heldPlace(sample);
    const { intent } = await start(busy.order.id);
    Object.assign(stripe.intents.get(intent.providerReference!)!, { state: 'PROCESSING', providerStatus: 'processing' });
    await expect(start(busy.order.id)).rejects.toMatchObject({ status: 409, details: { code: 'PAYMENT_PROCESSING' } });
  });

  it('lets a new account take payment after the club disconnected the old one', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    await acceptCards(other);
    const held = await heldPlace(other);
    const { intent } = await start(held.order.id, randomUUID(), other.player.id);
    const unreachable = new PaymentProviderError('PROVIDER_REJECTED', { status: 403, providerCode: 'account_invalid' });
    vi.mocked(stripe.provider.cancelPaymentIntent).mockRejectedValue(unreachable);
    // Losing access to a current account is a configuration problem, not proof.
    await expect(closeCheckoutAttempt(stripe.provider, intent.id)).rejects.toBe(unreachable);
    await prisma.businessPaymentAccount.update({ where: { businessId: other.club.id }, data: { providerAccountId: `acct_${randomUUID()}` } });
    expect((await start(held.order.id, randomUUID(), other.player.id)).intent.id).not.toBe(intent.id);
    expect(await local(intent.id)).toMatchObject({ status: 'CANCELLED', failureCode: 'ACCOUNT_DISCONNECTED' });
  });
});

describe('money that arrives when nothing can be delivered', () => {
  it('closes the payment of a released place and leaves a live one alone', async () => {
    const held = await heldPlace(sample);
    const { intent } = await start(held.order.id);
    expect(await sweep()).toMatchObject({ failed: 0 });
    expect(await local(intent.id)).toMatchObject({ status: 'REQUIRES_CONFIRMATION' });
    await releasePlace(held.place.id);
    await sweep();
    expect(stripe.intents.get(intent.providerReference!)!.state).toBe('CANCELLED');
    expect(await local(intent.id)).toMatchObject({ status: 'CANCELLED' });
  });

  it('refunds in full, once, and shows the money arriving and leaving', async () => {
    const held = await heldPlace(sample);
    const { intent } = await start(held.order.id);
    await releasePlace(held.place.id);
    stripe.pay(intent.providerReference!);
    const paid = stripe.intents.get(intent.providerReference!)!;
    await Promise.all([applyProviderPaymentIntent(intent.id, paid), applyProviderPaymentIntent(intent.id, paid), sweep()]);
    expect(stripe.refunds.size).toBe(1);
    expect(await local(intent.id)).toMatchObject({ status: 'REFUNDED' });
    expect(await order(held.order.id)).toMatchObject({ status: 'REFUNDED', refundedAmount: 1200, paidAt: expect.any(Date) });
    expect(await refundOf(intent.id)).toMatchObject({ status: 'SUCCEEDED', amount: 1200, requestedByUserId: null });
    expect(await prisma.place.findUniqueOrThrow({ where: { id: held.place.id } })).toMatchObject({ status: 'CANCELLED' });
    // One message, however often Stripe repeats itself.
    expect(await prisma.notification.count({ where: { userId: sample.player.id, href: `/orders/${held.order.id}`, type: 'PAYMENT_REFUNDED' } })).toBe(1);
  });

  it('finishes an automatic refund that Stripe was too busy to take', async () => {
    const held = await heldPlace(sample);
    const { intent } = await start(held.order.id);
    await releasePlace(held.place.id);
    stripe.pay(intent.providerReference!);
    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_UNAVAILABLE', { status: 503, transient: true }));
    await quietly(() => sweep());
    expect(await refundOf(intent.id)).toMatchObject({ status: 'PENDING' });
    await sweep(new Date(Date.now() + 6 * 60_000));
    expect(await local(intent.id)).toMatchObject({ status: 'REFUNDED' });
  });

  it('tells the club when Stripe refuses an automatic refund', async () => {
    const held = await heldPlace(sample);
    const { intent } = await start(held.order.id);
    await releasePlace(held.place.id);
    stripe.pay(intent.providerReference!);
    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'insufficient_funds' }));
    const before = await prisma.notification.count({ where: { userId: sample.owner.id, type: 'STRIPE_ATTENTION' } });
    await quietly(() => sweep());
    expect(await refundOf(intent.id)).toMatchObject({ status: 'FAILED', failureCode: 'insufficient_funds' });
    expect(await prisma.notification.count({ where: { userId: sample.owner.id, type: 'STRIPE_ATTENTION' } })).toBe(before + 1);
  });

  it('refunds a purchase that was closed, and one from a club that was suspended', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    await acceptCards(other);
    const buy = () => openOrder(other.club, other.player.id, { kind: 'PACKAGE', packageId: other.package.id });
    const closed = await buy();
    const first = await start(closed.id, randomUUID(), other.player.id);
    // The price changed, so buying again replaces the first purchase.
    await prisma.package.update({ where: { id: other.package.id }, data: { price: 13000 } });
    const current = await buy();
    expect(current.id).not.toBe(closed.id);
    expect((await buy()).id).toBe(current.id);
    stripe.pay(first.intent.providerReference!);
    await applyProviderPaymentIntent(first.intent.id, stripe.intents.get(first.intent.providerReference!)!);
    const second = await start(current.id, randomUUID(), other.player.id);
    await prisma.business.update({ where: { id: other.club.id }, data: { status: 'SUSPENDED' } });
    stripe.pay(second.intent.providerReference!);
    await applyProviderPaymentIntent(second.intent.id, stripe.intents.get(second.intent.providerReference!)!);
    expect([(await order(closed.id)).status, (await order(current.id)).status]).toEqual(['REFUNDED', 'REFUNDED']);
    expect(await prisma.creditLot.count({ where: { businessId: other.club.id, source: 'PACKAGE' } })).toBe(0);
  });

  it('returns a second payment for the same order without touching the first', async () => {
    const held = await heldPlace(sample);
    const first = await start(held.order.id);
    await prisma.paymentIntent.update({ where: { id: first.intent.id }, data: { status: 'CANCELLED' } });
    const second = await start(held.order.id);
    for (const { intent } of [second, first]) {
      stripe.pay(intent.providerReference!);
      await applyProviderPaymentIntent(intent.id, stripe.intents.get(intent.providerReference!)!);
    }
    expect(await order(held.order.id)).toMatchObject({ status: 'PAID', refundedAmount: 0 });
    expect(await local(first.intent.id)).toMatchObject({ status: 'REFUNDED', failureCode: 'DUPLICATE_PAYMENT' });
    expect(await local(second.intent.id)).toMatchObject({ status: 'SUCCEEDED' });
    expect(await prisma.place.findUniqueOrThrow({ where: { id: held.place.id } })).toMatchObject({ status: 'CONFIRMED' });
  });

  it('closes abandoned purchases after a day, backing off while Stripe is down', async () => {
    const abandoned = await openOrder(sample.club, sample.player.id, { kind: 'PACKAGE', packageId: sample.package.id });
    const { intent } = await start(abandoned.id);
    const later = new Date(Date.now() + 25 * 60 * 60_000);
    vi.mocked(stripe.provider.cancelPaymentIntent).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_UNAVAILABLE', { status: 502, transient: true }));
    await prisma.paymentIntent.updateMany({ where: { businessId: sample.club.id, id: { not: intent.id }, status: { in: ['FAILED', 'REQUIRES_CONFIRMATION'] } }, data: { status: 'CANCELLED', failedAt: null } });
    expect(await quietly(() => sweep(later))).toMatchObject({ closed: 0, failed: 1 });
    expect(await sweep(later)).toMatchObject({ closed: 0, failed: 0 });
    expect(await sweep(new Date(later.getTime() + 6 * 60_000))).toMatchObject({ closed: 1 });
    expect(await local(intent.id)).toMatchObject({ status: 'CANCELLED' });
  });

  it('never applies a Stripe payment of another amount', async () => {
    const held = await heldPlace(sample);
    const { intent } = await start(held.order.id);
    stripe.pay(intent.providerReference!);
    await expect(applyProviderPaymentIntent(intent.id, { ...stripe.intents.get(intent.providerReference!)!, amount: 1 })).rejects.toMatchObject({ status: 409 });
    expect(await order(held.order.id)).toMatchObject({ status: 'PENDING' });
  });
});

describe('reading Stripe payment events', () => {
  const event = (type: string, dataObject: Record<string, unknown>): StripeWebhookEvent => ({ id: 'evt', type, account: 'acct', createdAt: new Date(), livemode: false, dataObject, payloadHash: 'a'.repeat(64), raw: {} });
  it('keeps only what fulfilment needs and refuses malformed ones', () => {
    expect(providerIntentFromWebhook(event('payment_intent.succeeded', { id: 'pi_1', status: 'succeeded', amount: 1200, currency: 'sgd', latest_charge: 'ch_1' })))
      .toEqual({ id: 'pi_1', state: 'SUCCEEDED', providerStatus: 'succeeded', amount: 1200, currency: 'SGD', clientSecret: null, latestChargeId: 'ch_1', failureCode: null });
    expect(providerIntentFromWebhook(event('payment_intent.payment_failed', { id: 'pi_1', status: 'requires_payment_method', amount: 1200, currency: 'sgd', last_payment_error: { code: 'card_declined', message: 'private' } })))
      .toMatchObject({ state: 'FAILED', failureCode: 'card_declined' });
    expect(providerIntentFromWebhook(event('charge.updated', { id: 'ch_1' }))).toBeNull();
    expect(() => providerIntentFromWebhook(event('payment_intent.succeeded', { id: 'pi_1', status: 'succeeded', amount: '1200', currency: 'sgd' }))).toThrowError(expect.objectContaining({ status: 400 }));
  });
});

it('keeps production payment gates closed whatever kind of Stripe key is configured', () => {
  expect(liveCheckoutBlockReasons(false)).toEqual([]);
  expect(liveCheckoutBlockReasons(true)).toEqual(['LEGAL_DOCUMENTS_NOT_APPROVED', 'PAYMENT_COMMERCIAL_NOT_APPROVED']);
  expect(() => assertPaymentCommercialApprovalEnabled({ version: '' }, true)).toThrowError(expect.objectContaining({ status: 503 }));
});
