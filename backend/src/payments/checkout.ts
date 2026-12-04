import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { assertLegalAcceptanceEnabled } from '../legal-policy-gate.js';
import { lockOrder } from '../locks.js';
import { formatMoney } from '../money/format.js';
import {
  acceptedCheckoutData, assertBusinessDetailsReady, assertCheckoutAcceptance, assertCurrentMerchant, assertPaymentCommercialApprovalEnabled,
  checkoutAcceptanceEvidence, type AcceptedReview, type CheckoutAcceptance,
} from './compliance.js';
import { acceptsOnlinePayments } from './connect.js';
import { applyProviderPaymentIntent } from './fulfillment.js';
import { PaymentProviderError, type PaymentProvider } from './provider.js';
import { checkoutOrderInclude, reviewForOrder, type CheckoutOrder } from './review.js';

/**
 * One order, at most one open payment attempt. Reloading, another tab or a lost
 * key all come back to that attempt; a changed price, merchant or account
 * closes it at Stripe before a new one starts.
 */

export type CheckoutPreparation = {
  intentId: string; amount: number; currency: string;
  providerAccountReference: string; providerReference: string | null;
  review: AcceptedReview; replay: boolean;
};

export const OPEN_STATUSES = ['REQUIRES_CONFIRMATION', 'FAILED'];
// Stripe never expires an unpaid PaymentIntent. Without a limit, a page left
// open could charge long after the purchase stopped making sense.
export const CHECKOUT_LIFETIME_MS = 24 * 60 * 60_000;
/** Stripe refuses to charge less than this. */
export const SMALLEST_CARD_PAYMENT = 50;

/** An older open attempt describes a different price, terms or account. It has
 * to be closed at Stripe, outside this transaction, before a new one starts. */
export class SupersededCheckoutError extends HttpError {
  constructor(readonly intentId: string) { super(409, 'An earlier payment is still open. Please try again.'); }
}

async function payableOrder(db: Prisma.TransactionClient, userId: string, orderId: string, now = new Date()): Promise<CheckoutOrder> {
  const order = await db.order.findFirst({ where: { id: orderId, userId, method: 'CARD' }, include: checkoutOrderInclude });
  if (!order) throw new HttpError(404, 'Order not found');
  if (order.status === 'PAID' || order.status === 'REFUNDED') throw new HttpError(409, 'This is already paid.');
  const held = order.kind !== 'PLACE' || (order.place?.status === 'AWAITING_PAYMENT' && order.place.booking.status === 'ACTIVE'
    && order.place.price === order.amount && order.place.holdExpiresAt !== null && order.place.holdExpiresAt > now);
  if (order.status !== 'PENDING' || !held) {
    throw new HttpError(409, order.kind === 'PLACE' ? 'The time to pay ran out, so this place was released. Please book again. If you had already paid, all of it is returned automatically.' : 'This purchase was closed. Please start again from the club’s pricing page.');
  }
  if (order.business.status !== 'LIVE') throw new HttpError(409, 'This club isn’t taking payments right now.', { code: 'CLUB_NOT_LIVE' });
  if (order.amount < SMALLEST_CARD_PAYMENT) {
    throw new HttpError(409, `Card payments start at ${formatMoney(SMALLEST_CARD_PAYMENT, order.currency)}. Please use credits instead.`, { code: 'ONLINE_PAYMENT_UNAVAILABLE' });
  }
  return order;
}

function payableAccount(order: CheckoutOrder) {
  const account = order.business.paymentAccount;
  if (!acceptsOnlinePayments(account, order.currency) || order.currency !== order.business.currency) {
    throw new HttpError(409, 'This club isn’t taking online payments right now. Please ask the club.', { code: 'ONLINE_PAYMENT_UNAVAILABLE' });
  }
  assertBusinessDetailsReady(order.business);
  return account;
}

/** What the buyer sees before paying. */
export async function checkoutReview(userId: string, orderId: string) {
  const order = await payableOrder(prisma, userId, orderId);
  payableAccount(order);
  return reviewForOrder(order);
}

export type CheckoutInput = {
  userId: string; orderId: string; idempotencyKey: string; acceptance: CheckoutAcceptance;
  sessionId: string; ip?: string; userAgent?: string;
};

export async function prepareCheckout(input: CheckoutInput): Promise<CheckoutPreparation> {
  assertLegalAcceptanceEnabled();
  assertPaymentCommercialApprovalEnabled();
  return retryingTransaction(async tx => {
    await lockOrder(tx, input.orderId);
    const now = new Date();
    const order = await payableOrder(tx, input.userId, input.orderId, now);
    const account = payableAccount(order);
    const review = reviewForOrder(order, now);
    assertCheckoutAcceptance(review, input.acceptance);
    const open = await tx.paymentIntent.findFirst({ where: { orderId: order.id, status: { in: OPEN_STATUSES } } });
    if (open) {
      if (open.userId !== input.userId || open.amount !== order.amount || open.currency !== order.currency
        || open.providerAccountReference !== account.providerAccountId || open.acceptedReviewHash !== review.reviewHash || open.expiresAt <= now) {
        throw new SupersededCheckoutError(open.id);
      }
      return { ...attempt(open), review, replay: true };
    }
    const keyOwner = await tx.paymentIntent.findUnique({ where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } } });
    if (keyOwner && keyOwner.orderId !== order.id) throw new HttpError(409, 'This page was already used for another purchase. Please reload it.');
    const lastMoment = new Date(now.getTime() + CHECKOUT_LIFETIME_MS);
    const hold = order.place?.holdExpiresAt;
    const created = await tx.paymentIntent.create({ data: {
      userId: input.userId, businessId: order.businessId, orderId: order.id, amount: order.amount, currency: order.currency,
      providerAccountReference: account.providerAccountId, expiresAt: hold && hold < lastMoment ? hold : lastMoment,
      // The browser may keep its key after the attempt it named was closed.
      idempotencyKey: keyOwner ? `${input.idempotencyKey}:${randomUUID()}` : input.idempotencyKey,
      checkoutSnapshot: { review },
      ...acceptedCheckoutData(review, checkoutAcceptanceEvidence(input), now),
    } });
    return { ...attempt(created), review, replay: false };
  });
}

const attempt = (intent: { id: string; amount: number; currency: string; providerAccountReference: string; providerReference: string | null }) => ({
  intentId: intent.id, amount: intent.amount, currency: intent.currency,
  providerAccountReference: intent.providerAccountReference, providerReference: intent.providerReference,
});

/** Merchant and account can change between preparing and calling Stripe. */
export async function assertCurrentProviderCheckout(preparation: CheckoutPreparation) {
  const intent = await prisma.paymentIntent.findUniqueOrThrow({
    where: { id: preparation.intentId }, include: { business: { include: { paymentAccount: true } } },
  });
  const account = intent.business.paymentAccount;
  if (!acceptsOnlinePayments(account, intent.currency) || account.providerAccountId !== preparation.providerAccountReference) {
    throw new HttpError(409, 'This club isn’t taking online payments right now. Please ask the club.', { code: 'ONLINE_PAYMENT_UNAVAILABLE' });
  }
  assertCurrentMerchant(preparation.review, intent.business);
}

export async function createOrResumeProviderCheckout(
  provider: PaymentProvider, preparation: CheckoutPreparation,
  preflight: (preparation: CheckoutPreparation) => Promise<void> = assertCurrentProviderCheckout,
) {
  assertLegalAcceptanceEnabled();
  assertPaymentCommercialApprovalEnabled();
  await preflight(preparation);
  const remote = preparation.providerReference
    ? await provider.retrievePaymentIntent(preparation.providerReference, preparation)
    : await provider.createPaymentIntent({
      amount: preparation.amount, currency: preparation.currency,
      providerAccountReference: preparation.providerAccountReference,
      // The accepted review keeps these parameters stable for the idempotency
      // key even if the account email changes between attempts.
      idempotencyKey: `courtly:${preparation.intentId}`, receiptEmail: preparation.review.purchaser.email,
      metadata: { courtlyPaymentIntentId: preparation.intentId, courtlyKind: preparation.review.kind },
    });
  if (remote.amount !== preparation.amount || remote.currency !== preparation.currency) {
    throw new HttpError(502, 'Payment provider returned a mismatched checkout');
  }
  if (!preparation.providerReference) {
    await prisma.paymentIntent.updateMany({
      where: { id: preparation.intentId, providerReference: null, status: { in: OPEN_STATUSES } }, data: { providerReference: remote.id },
    });
    const attached = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: preparation.intentId } });
    if (attached.providerReference !== remote.id) {
      // The attempt was closed while Stripe was creating it. Nobody has the
      // client secret yet, so cancelling here means it can never be paid.
      await provider.cancelPaymentIntent(remote.id, preparation);
      throw new HttpError(409, 'This payment was replaced. Please try again.');
    }
  }
  if (remote.state === 'PROCESSING') throw paymentProcessing();
  await applyProviderPaymentIntent(preparation.intentId, remote, new Date(), provider);
  const intent = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: preparation.intentId } });
  return { intent, clientSecret: remote.clientSecret, replay: preparation.replay };
}

const paymentProcessing = () => new HttpError(409,
  'Your payment is still being processed. This page will show it once Stripe confirms it.', { code: 'PAYMENT_PROCESSING' });

/** Stripe no longer lets Courtly reach this account, so nothing created
 * through Courtly can be confirmed on it either. */
const accountUnreachable = (error: unknown) =>
  error instanceof PaymentProviderError && error.status === 403 && error.providerCode === 'account_invalid';

/**
 * Close one open attempt at Stripe, then locally. If the payment won the race
 * its real outcome is applied instead, which fulfils it or refunds it.
 */
export async function closeCheckoutAttempt(provider: PaymentProvider, intentId: string) {
  const intent = await prisma.paymentIntent.findUnique({
    where: { id: intentId }, include: { business: { select: { paymentAccount: true } } },
  });
  if (!intent || !OPEN_STATUSES.includes(intent.status)) return;
  if (!intent.providerReference) {
    await prisma.paymentIntent.updateMany({
      where: { id: intent.id, providerReference: null, status: 'REQUIRES_CONFIRMATION' },
      data: { status: 'CANCELLED', failureCode: 'CHECKOUT_CLOSED' },
    });
    return;
  }
  const context = { providerAccountReference: intent.providerAccountReference };
  let remote;
  try {
    remote = await provider.cancelPaymentIntent(intent.providerReference, context);
  } catch (error) {
    const account = intent.business.paymentAccount;
    const disconnected = !account || Boolean(account.deauthorizedAt) || account.providerAccountId !== intent.providerAccountReference;
    if (disconnected && accountUnreachable(error)) {
      remote = {
        id: intent.providerReference, state: 'CANCELLED' as const, providerStatus: 'unreachable', amount: intent.amount,
        currency: intent.currency, clientSecret: null, latestChargeId: null, failureCode: 'ACCOUNT_DISCONNECTED',
      };
    } else if (error instanceof PaymentProviderError && error.providerCode === 'payment_intent_unexpected_state') {
      remote = await provider.retrievePaymentIntent(intent.providerReference, context);
    } else throw error;
  }
  if (remote.state === 'PROCESSING') throw paymentProcessing();
  await applyProviderPaymentIntent(intent.id, remote, new Date(), provider);
}

/** Prepare and open a checkout, replacing an attempt that no longer matches. */
export async function startCheckout(provider: PaymentProvider, input: CheckoutInput) {
  for (let tries = 0; ; tries += 1) {
    try {
      const preparation = await prepareCheckout(input);
      const result = await createOrResumeProviderCheckout(provider, preparation);
      // A resumed attempt can turn out to be closed at Stripe already. It is
      // now closed here too, so one more pass starts a fresh one.
      if (result.intent.status === 'CANCELLED' && preparation.replay && tries < 2) continue;
      return { ...result, preparation };
    } catch (error) {
      if (!(error instanceof SupersededCheckoutError) || tries >= 2) throw error;
      await closeCheckoutAttempt(provider, error.intentId);
    }
  }
}

/** Ask Stripe how the open attempt is doing, for a page that came back before
 * the webhook did. Does nothing when there is no open attempt. */
export async function refreshCheckout(provider: PaymentProvider, userId: string, orderId: string) {
  const open = await prisma.paymentIntent.findFirst({ where: { orderId, userId, status: { in: OPEN_STATUSES }, providerReference: { not: null } } });
  if (!open || !provider.enabled) return;
  await applyProviderPaymentIntent(open.id, await provider.retrievePaymentIntent(open.providerReference!, open), new Date(), provider);
}
