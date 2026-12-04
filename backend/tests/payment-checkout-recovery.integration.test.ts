import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkoutReviewFor, closeCheckoutAttempt, startLiveCheckout, type CheckoutKind } from '../src/payments/checkout.js';
import { CHECKOUT_POLICY_VERSION, assertPaymentCommercialApprovalEnabled, liveCheckoutBlockReasons } from '../src/payments/compliance.js';
import { applyProviderPaymentIntent } from '../src/payments/fulfillment.js';
import { PaymentProviderError, type PaymentProvider, type ProviderPaymentIntent } from '../src/payments/provider.js';
import { applyProviderRefundWebhook, prepareProviderRefund, providerRefundFromWebhook } from '../src/payments/refunds.js';
import { countRefundsDue } from '../src/refund-review.js';
import { sweepStripePayments } from '../src/payments/sweep.js';
import { cancelBooking, createBookings } from '../src/scheduling.js';
import { createSession, createStudent, inputFor, prisma, TestTenants, verifyTestDatabase, type Fixture } from './fixtures.js';

beforeAll(verifyTestDatabase, 15_000);
afterAll(async () => { await prisma.$disconnect(); });

/** A small stand-in for Stripe's PaymentIntents and refunds on one account. */
function fakeStripe() {
  const intents = new Map<string, ProviderPaymentIntent>();
  const byKey = new Map<string, string>();
  const refunds = new Map<string, { id: string; paymentIntentId: string; amount: number }>();
  const provider: PaymentProvider = {
    name: 'STRIPE', enabled: true,
    createPaymentIntent: vi.fn(async input => {
      const id = byKey.get(input.idempotencyKey) ?? `pi_${randomUUID()}`;
      byKey.set(input.idempotencyKey, id);
      if (!intents.has(id)) {
        intents.set(id, {
          id, state: 'REQUIRES_CONFIRMATION', providerStatus: 'requires_payment_method', amount: input.amount,
          currency: input.currency, clientSecret: `${id}_secret`, latestChargeId: null, failureCode: null,
        });
      }
      return { ...intents.get(id)! };
    }),
    retrievePaymentIntent: vi.fn(async id => ({ ...intents.get(id)! })),
    cancelPaymentIntent: vi.fn(async id => {
      const intent = intents.get(id)!;
      if (intent.state !== 'REQUIRES_CONFIRMATION') {
        throw new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'payment_intent_unexpected_state' });
      }
      Object.assign(intent, { state: 'CANCELLED', providerStatus: 'canceled' });
      return { ...intent };
    }),
    createRefund: vi.fn(async input => {
      const refund = { id: refunds.get(input.idempotencyKey)?.id ?? `re_${randomUUID()}`, paymentIntentId: input.paymentIntentId, amount: input.amount };
      refunds.set(input.idempotencyKey, refund);
      return { ...refund, state: 'SUCCEEDED' as const, providerStatus: 'succeeded', currency: 'SGD', failureCode: null };
    }),
    retrieveRefund: vi.fn(), retrieveBalanceTransaction: vi.fn(),
  };
  const pay = (id: string) => Object.assign(intents.get(id)!, {
    state: 'SUCCEEDED', providerStatus: 'succeeded', latestChargeId: `ch_${id}`,
  });
  return { provider, intents, refunds, pay };
}

describe.sequential('card checkout recovery', () => {
  let tenants: TestTenants;
  let club: Fixture;
  let stripe: ReturnType<typeof fakeStripe>;
  let student: Awaited<ReturnType<typeof createStudent>>;
  let sessionId: string;

  beforeEach(async () => {
    tenants = new TestTenants();
    club = await tenants.fixture();
    stripe = fakeStripe();
    student = await createStudent(club);
    sessionId = (await createSession(club, student.userId!)).session.id;
    await prisma.business.update({ where: { id: club.business.id }, data: {
      legalName: 'Club Pte. Ltd.', supportEmail: 'help@example.test', supportAddress: '1 Road', gstRegistrationStatus: 'NOT_REGISTERED',
    } });
    await prisma.businessPaymentAccount.create({ data: {
      businessId: club.business.id, providerAccountId: `acct_${randomUUID()}`, settlementCurrency: 'SGD', chargesEnabled: true,
    } });
  });
  afterEach(async () => { await tenants.cleanup(); });

  async function start(kind: CheckoutKind, targetId: string, idempotencyKey = randomUUID()) {
    const review = await checkoutReviewFor({ userId: student.userId!, kind, targetId });
    return startLiveCheckout(stripe.provider, {
      userId: student.userId!, kind, targetId, idempotencyKey, sessionId,
      acceptance: {
        accepted: true, reviewHash: review.reviewHash, termsVersion: CHECKOUT_POLICY_VERSION,
        cancellationRefundPolicyVersion: CHECKOUT_POLICY_VERSION,
        packageTermsVersion: kind === 'PACKAGE' ? CHECKOUT_POLICY_VERSION : null,
      },
    });
  }
  async function booked() {
    const created = await createBookings(club.business.id, inputFor(club, { studentId: student.id, student: undefined }));
    return prisma.participant.findUniqueOrThrow({ where: { id: created.bookings[0]!.participants[0]!.id } });
  }
  const local = (id: string) => prisma.paymentIntent.findUniqueOrThrow({ where: { id } });
  const sweep = (now = new Date()) => sweepStripePayments(stripe.provider, { now, businessIds: [club.business.id] });
  const cancel = (bookingId: string) => prisma.$transaction(tx => cancelBooking(tx, club.business.id, bookingId), { timeout: 30_000 });

  it('gives a reloaded page the same Stripe payment back', async () => {
    const participant = await booked();
    const first = await start('BOOKING', participant.id);
    const second = await start('BOOKING', participant.id);
    expect(second).toMatchObject({ replay: true, clientSecret: first.clientSecret, intent: { id: first.intent.id } });
    expect(stripe.intents.size).toBe(1);
  });

  it('accepts a retry with the same key after the review was stored', async () => {
    const participant = await booked();
    const key = randomUUID();
    const first = await start('BOOKING', participant.id, key);
    expect(await start('BOOKING', participant.id, key)).toMatchObject({ replay: true, intent: { id: first.intent.id } });
  });

  it('shares one package attempt between tabs, then lets the same package be bought again', async () => {
    const offer = await prisma.packageOffer.create({ data: {
      businessId: club.business.id, name: 'Pass', price: 25_000, totalCredits: 5, validityDays: 90,
      services: { create: { serviceId: club.service.id } },
    } });
    const [one, two] = await Promise.all([start('PACKAGE', offer.id), start('PACKAGE', offer.id)]);
    expect(two.intent.id).toBe(one.intent.id);
    stripe.pay(one.intent.providerReference!);
    expect((await start('PACKAGE', offer.id)).intent.status).toBe('SUCCEEDED');
    const again = await start('PACKAGE', offer.id);
    expect(again.intent.id).not.toBe(one.intent.id);
    expect(await prisma.lessonPackage.count({ where: { businessId: club.business.id } })).toBe(1);
  });

  it('refuses to charge for a package the club would have to connect by hand', async () => {
    const offer = await prisma.packageOffer.create({ data: {
      businessId: club.business.id, name: 'Pass', price: 25_000, totalCredits: 5, validityDays: 90,
      services: { create: { serviceId: club.service.id } },
    } });
    await prisma.student.update({ where: { id: student.id }, data: { userId: null } });
    await expect(start('PACKAGE', offer.id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('connect it') });
    expect(stripe.intents.size).toBe(0);
  });

  it('cancels the old Stripe payment before starting one on changed terms', async () => {
    const participant = await booked();
    const first = await start('BOOKING', participant.id);
    await prisma.business.update({ where: { id: club.business.id }, data: { supportAddress: '2 New Road' } });
    const second = await start('BOOKING', participant.id);
    expect(second.intent.id).not.toBe(first.intent.id);
    expect(stripe.intents.get(first.intent.providerReference!)!.state).toBe('CANCELLED');
    expect(await local(first.intent.id)).toMatchObject({ status: 'CANCELLED' });
  });

  it('replaces a declined attempt on changed terms too', async () => {
    const participant = await booked();
    const first = await start('BOOKING', participant.id);
    await applyProviderPaymentIntent(first.intent.id, {
      ...stripe.intents.get(first.intent.providerReference!)!, state: 'FAILED', failureCode: 'card_declined',
    });
    await prisma.business.update({ where: { id: club.business.id }, data: { supportAddress: '2 New Road' } });
    expect((await start('BOOKING', participant.id)).intent.id).not.toBe(first.intent.id);
    expect(await local(first.intent.id)).toMatchObject({ status: 'CANCELLED', failedAt: null });
  });

  it('recovers from an attempt that never reached Stripe', async () => {
    const participant = await booked();
    vi.mocked(stripe.provider.createPaymentIntent).mockRejectedValueOnce(
      new PaymentProviderError('PROVIDER_TIMEOUT', { status: 504, transient: true }),
    );
    await expect(start('BOOKING', participant.id)).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });
    const stuck = await prisma.paymentIntent.findFirstOrThrow({ where: { participantId: participant.id } });
    expect((await start('BOOKING', participant.id)).intent).toMatchObject({ id: stuck.id, providerReference: expect.any(String) });
  });

  it('will not hand back a payment for a class that was cancelled meanwhile', async () => {
    const participant = await booked();
    const key = randomUUID();
    const review = await checkoutReviewFor({ userId: student.userId!, kind: 'BOOKING', targetId: participant.id });
    await start('BOOKING', participant.id, key);
    await cancel(participant.bookingId);
    await expect(startLiveCheckout(stripe.provider, {
      userId: student.userId!, kind: 'BOOKING', targetId: participant.id, idempotencyKey: key, sessionId,
      acceptance: {
        accepted: true, reviewHash: review.reviewHash, termsVersion: CHECKOUT_POLICY_VERSION,
        cancellationRefundPolicyVersion: CHECKOUT_POLICY_VERSION, packageTermsVersion: null,
      },
    })).rejects.toMatchObject({ status: 409, message: 'Cancelled bookings cannot be paid' });
  });

  it('tells the student to wait while a payment is processing', async () => {
    const participant = await booked();
    const { intent } = await start('BOOKING', participant.id);
    Object.assign(stripe.intents.get(intent.providerReference!)!, { state: 'PROCESSING', providerStatus: 'processing' });
    await expect(start('BOOKING', participant.id)).rejects.toMatchObject({ status: 409, details: { code: 'PAYMENT_PROCESSING' } });
  });

  it('closes the Stripe payment of a cancelled class and leaves a live one alone', async () => {
    const participant = await booked();
    const { intent } = await start('BOOKING', participant.id);
    expect(await sweep()).toMatchObject({ closed: 0 });
    await cancel(participant.bookingId);
    expect(await sweep()).toMatchObject({ closed: 1, failed: 0 });
    expect(stripe.intents.get(intent.providerReference!)!.state).toBe('CANCELLED');
    expect(await local(intent.id)).toMatchObject({ status: 'CANCELLED' });
    expect(await sweep()).toMatchObject({ closed: 0 });
  });

  it('closes abandoned checkouts after a day, and backs off when Stripe is down', async () => {
    const participant = await booked();
    const { intent } = await start('BOOKING', participant.id);
    const later = new Date(Date.now() + 25 * 60 * 60_000);
    vi.mocked(stripe.provider.cancelPaymentIntent).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_UNAVAILABLE', { status: 502, transient: true }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await sweep(later)).toMatchObject({ closed: 0, failed: 1 });
    log.mockRestore();
    expect(await sweep(later)).toMatchObject({ closed: 0, failed: 0 });
    expect(await sweep(new Date(later.getTime() + 6 * 60_000))).toMatchObject({ closed: 1 });
    expect(await local(intent.id)).toMatchObject({ status: 'CANCELLED' });
  });

  it('refunds a payment that beat the cancellation to Stripe, with the money shown in the ledger', async () => {
    const participant = await booked();
    const { intent } = await start('BOOKING', participant.id);
    await cancel(participant.bookingId);
    stripe.pay(intent.providerReference!);
    expect(await sweep()).toMatchObject({ failed: 0 });

    expect(stripe.refunds.size).toBe(1);
    expect(await local(intent.id)).toMatchObject({ status: 'REFUNDED' });
    expect(await prisma.payment.findFirstOrThrow({ where: { paymentIntentId: intent.id } }))
      .toMatchObject({ amount: intent.amount, reversedAt: expect.any(Date), reversedReason: expect.stringContaining('Refunded automatically') });
    expect(await prisma.paymentRefund.findFirstOrThrow({ where: { paymentIntentId: intent.id } }))
      .toMatchObject({ status: 'SUCCEEDED', requestedByUserId: null, amount: intent.amount });
    expect(await prisma.participant.findUniqueOrThrow({ where: { id: participant.id } })).toMatchObject({ paid: false });
    expect(await prisma.accountNotification.count({ where: { userId: student.userId!, title: 'Your card payment is being refunded' } })).toBe(1);
    // One event, one message, and nothing left for the club to decide.
    expect(await prisma.accountNotification.count({ where: { userId: student.userId!, type: 'PAYMENT_REVERSED' } })).toBe(1);
    expect(await countRefundsDue(prisma, club.business.id)).toBe(0);

    // Stripe delivers the success event again; nothing is refunded twice.
    await applyProviderPaymentIntent(intent.id, stripe.intents.get(intent.providerReference!)!, new Date(), stripe.provider);
    expect(stripe.refunds.size).toBe(1);
  });

  it('finishes an automatic refund that Stripe was too busy to take', async () => {
    const participant = await booked();
    const { intent } = await start('BOOKING', participant.id);
    await cancel(participant.bookingId);
    stripe.pay(intent.providerReference!);
    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_UNAVAILABLE', { status: 503, transient: true }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sweep();
    log.mockRestore();
    expect(await prisma.paymentRefund.findFirstOrThrow({ where: { paymentIntentId: intent.id } })).toMatchObject({ status: 'PENDING' });
    expect(await countRefundsDue(prisma, club.business.id)).toBe(0);
    expect(await sweep(new Date(Date.now() + 6 * 60_000))).toMatchObject({ refunds: 1 });
    expect(await local(intent.id)).toMatchObject({ status: 'REFUNDED' });
  });

  it('tells the club when an automatic refund is refused', async () => {
    const participant = await booked();
    const { intent } = await start('BOOKING', participant.id);
    await cancel(participant.bookingId);
    stripe.pay(intent.providerReference!);
    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(
      new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'insufficient_funds' }),
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sweep();
    log.mockRestore();
    expect(await prisma.paymentRefund.findFirstOrThrow({ where: { paymentIntentId: intent.id } }))
      .toMatchObject({ status: 'FAILED', failureCode: 'insufficient_funds' });
    expect(await prisma.notification.count({
      where: { businessId: club.business.id, title: 'A card refund did not go through', actionNeeded: true },
    })).toBe(1);
    // The student is still out of pocket, so now it does need the club.
    expect(await countRefundsDue(prisma, club.business.id)).toBe(1);
  });

  it('lets a new account pay after the club disconnected the old one', async () => {
    const participant = await booked();
    const { intent } = await start('BOOKING', participant.id);
    const unreachable = new PaymentProviderError('PROVIDER_REJECTED', { status: 403, providerCode: 'account_invalid' });
    vi.mocked(stripe.provider.cancelPaymentIntent).mockRejectedValue(unreachable);
    // Losing access to a current account is a configuration problem, not proof.
    await expect(closeCheckoutAttempt(stripe.provider, intent.id)).rejects.toBe(unreachable);
    await prisma.businessPaymentAccount.update({
      where: { businessId: club.business.id }, data: { providerAccountId: `acct_${randomUUID()}` },
    });
    expect((await start('BOOKING', participant.id)).intent.id).not.toBe(intent.id);
    expect(await local(intent.id)).toMatchObject({ status: 'CANCELLED', failureCode: 'ACCOUNT_DISCONNECTED' });
  });

  it('follows partial and full refunds made in the club’s Stripe Dashboard', async () => {
    const participant = await booked();
    const { intent } = await start('BOOKING', participant.id);
    stripe.pay(intent.providerReference!);
    await start('BOOKING', participant.id).catch(() => undefined);
    const account = intent.providerAccountReference;
    const refund = async (id: string, amount: number) => {
      const event = {
        id: `evt_${id}`, type: 'refund.created', account, createdAt: new Date(), livemode: false, payloadHash: 'a'.repeat(64), raw: {},
        dataObject: { id, payment_intent: intent.providerReference, status: 'succeeded', amount, currency: 'sgd', metadata: {} },
      };
      return applyProviderRefundWebhook(event, providerRefundFromWebhook(event)!);
    };
    const partial = `re_${randomUUID()}`;
    await refund(partial, 1_000);
    await refund(partial, 1_000);
    expect(await local(intent.id)).toMatchObject({ status: 'SUCCEEDED' });
    expect(await prisma.participant.findUniqueOrThrow({ where: { id: participant.id } })).toMatchObject({ paid: true });

    // A refund from Courtly now returns only what is left.
    const payment = await prisma.payment.findFirstOrThrow({ where: { paymentIntentId: intent.id } });
    const prepared = await prisma.$transaction(async tx => prepareProviderRefund(tx, {
      intent: await tx.paymentIntent.findUniqueOrThrow({ where: { id: intent.id } }),
      paymentId: payment.id, reason: 'Rest', requestedByUserId: club.user.id,
    }));
    expect(prepared.amount).toBe(intent.amount - 1_000);
    await refund(`re_${randomUUID()}`, intent.amount - 1_000);
    expect(await local(intent.id)).toMatchObject({ status: 'REFUNDED' });
    expect(await prisma.participant.findUniqueOrThrow({ where: { id: participant.id } })).toMatchObject({ paid: false });
  });
});

describe('production payment gates', () => {
  it('stay closed in production whatever kind of Stripe key is configured', () => {
    expect(liveCheckoutBlockReasons(false)).toEqual([]);
    expect(liveCheckoutBlockReasons(true)).toEqual(['LEGAL_DOCUMENTS_NOT_APPROVED', 'PAYMENT_COMMERCIAL_NOT_APPROVED']);
    expect(() => assertPaymentCommercialApprovalEnabled({ version: '' }, true)).toThrowError(expect.objectContaining({ status: 503 }));
    expect(() => assertPaymentCommercialApprovalEnabled({ version: '' }, false)).not.toThrow();
  });
});
