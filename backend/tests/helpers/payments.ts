import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { vi } from 'vitest';
import { app } from '../../src/app.js';
import { prisma } from '../../src/db.js';
import { CHECKOUT_POLICY_VERSION } from '../../src/payments/compliance.js';
import { PaymentProviderError, type PaymentProvider, type ProviderPaymentIntent, type ProviderRefund } from '../../src/payments/provider.js';
import { paymentRuntime } from '../../src/payments/runtime.js';
import type { SampleClub } from '../../src/sample-club.js';

export const WEBHOOK_SECRET = 'whsec_test';

/** A small stand-in for Stripe's PaymentIntents and refunds. */
export function fakeStripe() {
  const intents = new Map<string, ProviderPaymentIntent>();
  const byKey = new Map<string, string>();
  const refunds = new Map<string, ProviderRefund>();
  const provider: PaymentProvider = {
    name: 'STRIPE', enabled: true,
    createPaymentIntent: vi.fn(async input => {
      const id = byKey.get(input.idempotencyKey) ?? `pi_${randomUUID()}`;
      byKey.set(input.idempotencyKey, id);
      if (!intents.has(id)) intents.set(id, {
        id, state: 'REQUIRES_CONFIRMATION', providerStatus: 'requires_payment_method', amount: input.amount,
        currency: input.currency, clientSecret: `${id}_secret`, latestChargeId: null, failureCode: null, paidAt: null,
      });
      return { ...intents.get(id)! };
    }),
    retrievePaymentIntent: vi.fn(async id => ({ ...intents.get(id)! })),
    cancelPaymentIntent: vi.fn(async id => {
      const intent = intents.get(id)!;
      if (intent.state !== 'REQUIRES_CONFIRMATION') throw new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'payment_intent_unexpected_state' });
      Object.assign(intent, { state: 'CANCELLED', providerStatus: 'canceled' });
      return { ...intent };
    }),
    createRefund: vi.fn(async input => {
      const refund = refunds.get(input.idempotencyKey) ?? {
        id: `re_${randomUUID()}`, paymentIntentId: input.paymentIntentId, amount: input.amount, state: 'SUCCEEDED' as const, providerStatus: 'succeeded', currency: 'SGD', failureCode: null,
      };
      refunds.set(input.idempotencyKey, refund);
      return { ...refund };
    }),
    retrieveRefund: vi.fn(async id => ({ ...[...refunds.values()].find(refund => refund.id === id)! })),
    retrieveBalanceTransaction: vi.fn(),
  };
  /** `paidAt` is the time Stripe says the money was taken; null is a Stripe that does not say. */
  const pay = (id: string, paidAt: Date | null = new Date()) => Object.assign(intents.get(id)!, { state: 'SUCCEEDED', providerStatus: 'succeeded', latestChargeId: `ch_${id}`, paidAt });
  return { provider, intents, refunds, pay };
}
export type FakeStripe = ReturnType<typeof fakeStripe>;

/** Switch this process to the stand-in. Nothing here can reach Stripe. */
export function useFakeStripe(stripe = fakeStripe()) {
  Object.assign(paymentRuntime, { mode: 'stripe', publishableKey: 'pk_test_x', webhookSecret: WEBHOOK_SECRET, connectWebhookSecret: '', provider: stripe.provider, connect: null });
  return stripe;
}

export async function acceptCards(sample: SampleClub) {
  return prisma.businessPaymentAccount.create({ data: {
    businessId: sample.club.id, providerAccountId: `acct_${randomUUID()}`, settlementCurrency: 'SGD', chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true, onboardingState: 'ACTIVE',
  } });
}

export const acceptance = (review: { reviewHash: string; packageTermsVersion: string | null }) => ({
  accepted: true as const, reviewHash: review.reviewHash, termsVersion: CHECKOUT_POLICY_VERSION, cancellationPolicyVersion: CHECKOUT_POLICY_VERSION, packageTermsVersion: review.packageTermsVersion,
});

/** Deliver a signed Stripe event to the real webhook address. */
export function deliver(type: string, account: string, object: object, options: { id?: string; secret?: string; livemode?: boolean; created?: number } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ id: options.id ?? `evt_${randomUUID()}`, type, account, created: options.created ?? now, livemode: options.livemode ?? false, data: { object } });
  const signature = createHmac('sha256', options.secret ?? WEBHOOK_SECRET).update(`${now}.${body}`).digest('hex');
  return request(app).post('/api/payments/webhooks/stripe').set('Content-Type', 'application/json').set('Stripe-Signature', `t=${now},v1=${signature}`).send(body);
}
export const succeededEvent = (intent: ProviderPaymentIntent, localId: string) => ({
  id: intent.id, status: 'succeeded', amount: intent.amount, currency: intent.currency.toLowerCase(), latest_charge: `ch_${intent.id}`, metadata: { courtlyPaymentIntentId: localId },
});

let hourOffset = 0;
/** A card booking held for half an hour, with its order, as the booking slice makes it. */
export async function heldPlace(sample: SampleClub, options: { userId?: string; price?: number } = {}) {
  const { openPlaceOrder } = await import('../../src/money/orders.js');
  const startAt = new Date(Date.UTC(2031, 0, 6, hourOffset++));
  return prisma.$transaction(async tx => {
    const booking = await tx.booking.create({ data: {
      businessId: sample.club.id, outletId: sample.outlet.id, kind: 'TABLE', startAt, endAt: new Date(startAt.getTime() + 3_600_000),
      tables: { create: [{ tableId: sample.tables[0]!.id, startAt, endAt: startAt }] },
    } });
    const place = await tx.place.create({ data: {
      businessId: sample.club.id, bookingId: booking.id, userId: options.userId ?? sample.player.id, status: 'AWAITING_PAYMENT', method: 'CARD', price: options.price ?? 1200,
      holdExpiresAt: new Date(Date.now() + 30 * 60_000),
    } });
    return { booking, place, order: await openPlaceOrder(tx, place, 'Normal Table 1') };
  });
}

/** What the booking slice does when a held place is let go. */
export async function releasePlace(placeId: string) {
  const { cancelUnpaidPlaceOrder } = await import('../../src/money/orders.js');
  await prisma.$transaction(async tx => {
    const place = await tx.place.update({ where: { id: placeId }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: 'SYSTEM', holdExpiresAt: null } });
    await tx.booking.update({ where: { id: place.bookingId }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    await cancelUnpaidPlaceOrder(tx, placeId);
  });
}
