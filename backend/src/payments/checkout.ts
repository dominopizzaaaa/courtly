import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError } from '../http.js';
import { PaymentProviderError, type PaymentProvider } from './provider.js';
import { acceptsOnlinePayments } from './connect.js';
import { applyProviderPaymentIntent } from './fulfillment.js';
import { assertLegalAcceptanceEnabled } from '../legal-policy-gate.js';
import {
  acceptedCheckoutData, assertCheckoutAcceptance, assertCheckoutBusinessDetailsReady,
  assertCurrentCheckoutMerchant, assertPaymentCommercialApprovalEnabled, assertStoredCheckoutAcceptance,
  bookingCheckoutReview, checkoutAcceptanceEvidence, packageCheckoutReview,
  type CheckoutAcceptance, type CheckoutReview,
} from './compliance.js';

export type CheckoutKind = 'PACKAGE' | 'BOOKING';

export type CheckoutPreparation = {
  intentId: string;
  kind: CheckoutKind;
  amount: number;
  currency: string;
  providerAccountReference: string;
  providerReference: string | null;
  idempotencyKey: string;
  receiptEmail: string;
  review: CheckoutReview;
  replay: boolean;
};

/** Revalidate mutable merchant and connected-account state after preparation
 * and immediately before the external provider operation. */
export async function assertCurrentProviderCheckout(preparation: CheckoutPreparation) {
  const intent = await prisma.paymentIntent.findUnique({
    where: { id: preparation.intentId },
    select: {
      businessId: true, provider: true, providerAccountReference: true, amount: true, currency: true,
      checkoutSnapshot: true, business: { select: {
        id: true, name: true, legalName: true, registrationNumber: true, supportEmail: true,
        supportAddress: true, gstRegistrationStatus: true, gstRegistrationNumber: true,
        pricesIncludeGst: true, currency: true, paymentAccount: true,
      } },
    },
  });
  if (!intent || intent.provider !== 'STRIPE'
    || intent.amount !== preparation.amount || intent.currency !== preparation.currency
    || intent.providerAccountReference !== preparation.providerAccountReference) {
    throw new HttpError(409, 'This checkout attempt no longer matches its payment contract');
  }
  const account = intent.business.paymentAccount;
  if (!acceptsOnlinePayments(account, intent.currency) || intent.currency !== intent.business.currency
    || account.providerAccountId !== preparation.providerAccountReference) {
    throw new HttpError(409, 'This club is no longer ready to accept online payments');
  }
  assertCurrentCheckoutMerchant(preparation.review, intent.business);
}

async function checkoutAccount(userId: string) {
  const account = await prisma.user.findUnique({
    where: { id: userId }, select: { name: true, email: true },
  });
  if (!account?.email) throw new HttpError(403, 'An account email is required to make a payment');
  return { name: account.name, email: account.email };
}

export async function checkoutReviewFor(input: {
  userId: string; kind: CheckoutKind; targetId: string;
}): Promise<CheckoutReview> {
  const purchaser = await checkoutAccount(input.userId);
  if (input.kind === 'PACKAGE') {
    const offer = await prisma.packageOffer.findFirst({
      where: { id: input.targetId, active: true },
      include: {
        business: true,
        services: {
          include: { service: { select: { name: true } } },
          orderBy: { serviceId: 'asc' },
        },
        rentalLocations: {
          include: { location: { select: { name: true } } },
          orderBy: { locationId: 'asc' },
        },
      },
    });
    if (!offer || offer.business.kind !== 'CLUB' || offer.business.isDemo
      || offer.business.legacyReadOnly) throw new HttpError(404, 'Package offer not found');
    return packageCheckoutReview({
      purchaser, business: offer.business, offer,
      scopeNames: [
        ...offer.services.map(scope => `Class: ${scope.service.name}`),
        ...offer.rentalLocations.map(scope => `Court rental: ${scope.location.name}`),
      ],
    });
  }

  const participant = await prisma.participant.findFirst({
    where: { id: input.targetId, student: { userId: input.userId } },
    include: { booking: { include: { business: true, service: true, instructor: true, location: true } } },
  });
  if (!participant) throw new HttpError(404, 'Booking participant not found');
  const business = participant.booking.business;
  if (participant.cancelledAt || participant.booking.status === 'CANCELLED') {
    throw new HttpError(409, 'Cancelled bookings cannot be paid');
  }
  if (participant.packageId || participant.paid) throw new HttpError(409, 'This booking is already paid');
  if (participant.booking.paymentRoute !== 'CLUB' || business.kind !== 'CLUB'
    || business.isDemo || business.legacyReadOnly) {
    throw new HttpError(409, 'This historical booking cannot receive a new payment');
  }
  const collected = await prisma.payment.aggregate({ where: {
    bookingId: participant.bookingId, studentId: participant.studentId,
    kind: { not: 'CLUB_TO_COACH' }, reversedAt: null,
  }, _sum: { amount: true } });
  const outstanding = participant.price - (collected._sum.amount ?? 0);
  if (outstanding <= 0) throw new HttpError(409, 'This booking is already paid');
  return bookingCheckoutReview({
    purchaser, business, booking: participant.booking, participant, amount: outstanding,
    service: participant.booking.service, instructor: participant.booking.instructor,
    location: participant.booking.location,
  });
}

export function checkoutIntentJson(intent: {
  id: string; kind: string; status: string; amount: number; currency: string; provider: string;
  providerReference: string | null; packageOfferId: string | null; packageId: string | null;
  participantId: string | null; reservationId: string | null; failureCode: string | null;
  createdAt: Date; confirmedAt: Date | null; failedAt: Date | null;
}, clientSecret: string | null = null) {
  return {
    id: intent.id, kind: intent.kind, status: intent.status, amount: intent.amount,
    currency: intent.currency, provider: intent.provider, providerReference: intent.providerReference,
    packageOfferId: intent.packageOfferId, packageId: intent.packageId, participantId: intent.participantId,
    reservationId: intent.reservationId, failureCode: intent.failureCode, clientSecret,
    createdAt: intent.createdAt.toISOString(), confirmedAt: intent.confirmedAt?.toISOString() ?? null,
    failedAt: intent.failedAt?.toISOString() ?? null,
  };
}

/** Find the conflict that would block a package entitlement before charging. */
async function assertPackageCanBeFulfilled(
  tx: Prisma.TransactionClient, businessId: string, userId: string, email: string,
) {
  const conflicting = await tx.student.findFirst({
    where: { businessId, email, OR: [{ userId: null }, { userId: { not: userId } }] }, select: { id: true },
  });
  if (!conflicting) return;
  const own = await tx.student.findFirst({ where: { businessId, userId }, select: { id: true } });
  if (!own) {
    throw new HttpError(409, 'This club already has a student record with your email. Ask the club to connect it to your account, then buy the package.');
  }
}

function assertReplay(intent: { kind: string; packageOfferId: string | null; participantId: string | null },
  kind: CheckoutKind, targetId: string) {
  const matches = kind === 'PACKAGE'
    ? intent.kind === kind && intent.packageOfferId === targetId && intent.participantId === null
    : intent.kind === kind && intent.participantId === targetId && intent.packageOfferId === null;
  if (!matches) throw new HttpError(409, 'This idempotency key was already used for a different checkout');
}

const OPEN_STATUSES = ['REQUIRES_CONFIRMATION', 'FAILED'];
// Stripe never expires an unpaid PaymentIntent. Without a limit, a page left
// open could charge for a class long after the purchase stopped making sense.
export const CHECKOUT_LIFETIME_MS = 24 * 60 * 60_000;

/** An older open attempt describes a different price, terms or account. It has
 * to be closed at Stripe, outside this transaction, before a new one starts. */
export class SupersededCheckoutError extends HttpError {
  constructor(readonly intentId: string) {
    super(409, 'An earlier payment attempt is still open. Please try again.');
  }
}

async function lockPayableParticipant(tx: Prisma.TransactionClient, userId: string, participantId: string) {
  // Different browser attempts may legitimately carry different idempotency
  // keys. Serialize them on the purchased participant as well, then join the
  // existing payment-party lock used by fulfillment and offline receipts.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-checkout-participant:${participantId}`}, 0))`;
  const initialParticipant = await tx.participant.findFirst({
    where: { id: participantId, student: { userId } }, select: { studentId: true },
  });
  if (!initialParticipant) throw new HttpError(404, 'Booking participant not found');
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment:${initialParticipant.studentId}`}, 0))`;
  const participant = await tx.participant.findFirst({
    where: { id: participantId, student: { userId } },
    include: { student: true, booking: { include: {
      business: { include: { paymentAccount: true } }, service: true, instructor: true, location: true,
    } } },
  });
  if (!participant) throw new HttpError(404, 'Booking participant not found');
  const business = participant.booking.business;
  if (participant.cancelledAt || participant.booking.status === 'CANCELLED') {
    throw new HttpError(409, 'Cancelled bookings cannot be paid');
  }
  if (participant.packageId || participant.paid) throw new HttpError(409, 'This booking is already paid');
  if (participant.booking.paymentRoute !== 'CLUB' || business.kind !== 'CLUB'
    || business.isDemo || business.legacyReadOnly) {
    throw new HttpError(409, 'This historical booking cannot receive a new payment');
  }
  const collected = await tx.payment.aggregate({ where: {
    bookingId: participant.bookingId, studentId: participant.studentId,
    kind: { not: 'CLUB_TO_COACH' }, reversedAt: null,
  }, _sum: { amount: true } });
  const outstanding = participant.price - (collected._sum.amount ?? 0);
  if (outstanding <= 0) throw new HttpError(409, 'This booking is already paid');
  return { participant, business, outstanding };
}

type OpenAttempt = {
  id: string; userId: string; businessId: string; amount: number; currency: string; kind: string;
  providerAccountReference: string; providerReference: string | null; idempotencyKey: string;
  acceptedReviewHash: string | null; acceptedTermsVersion: string | null;
  acceptedCancellationPolicyVersion: string | null; acceptedPackageTermsVersion: string | null;
  expiresAt: Date | null;
};

/** Reloading the page loses the browser's key, so the same person buying the
 * same thing on the same terms gets the attempt they already started. */
function resumeOrSupersede(attempt: OpenAttempt, expected: {
  userId: string; businessId: string; amount: number; currency: string; accountId: string;
  review: CheckoutReview; acceptance: CheckoutAcceptance; receiptEmail: string;
}): CheckoutPreparation {
  if (attempt.userId !== expected.userId || attempt.businessId !== expected.businessId
    || attempt.amount !== expected.amount || attempt.currency !== expected.currency
    || attempt.providerAccountReference !== expected.accountId
    || attempt.acceptedReviewHash !== expected.review.reviewHash
    || (attempt.expiresAt && attempt.expiresAt <= new Date())) {
    throw new SupersededCheckoutError(attempt.id);
  }
  assertStoredCheckoutAcceptance(attempt, expected.acceptance);
  return {
    intentId: attempt.id, kind: attempt.kind as CheckoutKind, amount: attempt.amount, currency: attempt.currency,
    providerAccountReference: attempt.providerAccountReference, providerReference: attempt.providerReference,
    idempotencyKey: attempt.idempotencyKey, receiptEmail: expected.receiptEmail, review: expected.review, replay: true,
  };
}

export async function prepareCheckout(input: {
  userId: string; kind: CheckoutKind; targetId: string; idempotencyKey: string;
  acceptance: CheckoutAcceptance; sessionId: string; ip?: string; userAgent?: string;
}): Promise<CheckoutPreparation> {
  assertLegalAcceptanceEnabled();
  assertPaymentCommercialApprovalEnabled();
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-intent:${input.userId}:${input.idempotencyKey}`}, 0))`;
    const checkoutAccount = await tx.user.findUnique({ where: { id: input.userId }, select: { name: true, email: true } });
    if (!checkoutAccount?.email) throw new HttpError(403, 'An account email is required to make a payment');
    const receiptEmail = checkoutAccount.email;
    const existing = await tx.paymentIntent.findUnique({
      where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey: input.idempotencyKey } },
    });
    if (existing) {
      assertReplay(existing, input.kind, input.targetId);
      const acceptedReview = existing.checkoutSnapshot && typeof existing.checkoutSnapshot === 'object'
        && !Array.isArray(existing.checkoutSnapshot)
        && 'review' in existing.checkoutSnapshot
        ? (existing.checkoutSnapshot as { review: CheckoutReview }).review : null;
      if (!acceptedReview || acceptedReview.reviewHash !== existing.acceptedReviewHash) {
        throw new HttpError(409, 'This checkout attempt does not contain its accepted transaction review.');
      }
      const currentBusiness = await tx.business.findUnique({
        where: { id: existing.businessId },
        select: {
          id: true, name: true, legalName: true, registrationNumber: true, supportEmail: true,
          supportAddress: true, gstRegistrationStatus: true, gstRegistrationNumber: true,
          pricesIncludeGst: true,
        },
      });
      if (!currentBusiness) {
        throw new HttpError(409, 'This club is no longer available for online checkout');
      }
      const review = assertCurrentCheckoutMerchant(acceptedReview, currentBusiness);
      assertStoredCheckoutAcceptance(existing, input.acceptance);
      if (existing.kind === 'BOOKING' && OPEN_STATUSES.includes(existing.status)) {
        // A retained key must not reopen payment for a class that was since
        // cancelled, paid another way, or repriced.
        const { outstanding } = await lockPayableParticipant(tx, input.userId, input.targetId);
        if (outstanding !== existing.amount) {
          throw new HttpError(409, 'The amount due changed. Review the payment again.', { code: 'CHECKOUT_REVIEW_CHANGED' });
        }
      }
      return {
        intentId: existing.id, kind: input.kind, amount: existing.amount, currency: existing.currency,
        providerAccountReference: existing.providerAccountReference,
        providerReference: existing.providerReference, idempotencyKey: existing.idempotencyKey,
        receiptEmail, review, replay: true,
      };
    }

    if (input.kind === 'PACKAGE') {
      const offer = await tx.packageOffer.findFirst({
        where: { id: input.targetId, active: true },
        include: {
          business: { include: { paymentAccount: true } },
          services: { include: { service: { select: { name: true } } }, orderBy: { serviceId: 'asc' } },
          rentalLocations: { include: { location: { select: { name: true } } }, orderBy: { locationId: 'asc' } },
        },
      });
      if (!offer || offer.business.kind !== 'CLUB' || offer.business.isDemo
        || offer.business.legacyReadOnly) throw new HttpError(404, 'Package offer not found');
      const account = offer.business.paymentAccount;
      if (!acceptsOnlinePayments(account, offer.business.currency)) {
        throw new HttpError(409, 'This club is not ready to accept online payments');
      }
      const review = packageCheckoutReview({
        purchaser: { name: checkoutAccount.name, email: receiptEmail }, business: offer.business, offer,
        scopeNames: [
          ...offer.services.map(scope => `Class: ${scope.service.name}`),
          ...offer.rentalLocations.map(scope => `Court rental: ${scope.location.name}`),
        ],
      });
      assertCheckoutAcceptance(review, input.acceptance);
      assertCheckoutBusinessDetailsReady(review);
      await assertPackageCanBeFulfilled(tx, offer.businessId, input.userId, receiptEmail);
      // Two tabs share one attempt, so the same package cannot be charged
      // twice by accident. Once it is paid, buying another starts afresh.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-checkout-package:${input.userId}:${offer.id}`}, 0))`;
      const openAttempt = await tx.paymentIntent.findFirst({
        where: { userId: input.userId, packageOfferId: offer.id, provider: 'STRIPE', status: { in: OPEN_STATUSES } },
        orderBy: { createdAt: 'desc' },
      });
      if (openAttempt) {
        return resumeOrSupersede(openAttempt, {
          userId: input.userId, businessId: offer.businessId, amount: offer.price, currency: offer.business.currency,
          accountId: account.providerAccountId, review, acceptance: input.acceptance, receiptEmail,
        });
      }
      const evidence = checkoutAcceptanceEvidence(input);
      const created = await tx.paymentIntent.create({ data: {
        userId: input.userId, businessId: offer.businessId, kind: 'PACKAGE',
        packageOfferId: offer.id, amount: offer.price, currency: offer.business.currency,
        provider: 'STRIPE', providerAccountReference: account.providerAccountId,
        providerReference: null, expiresAt: new Date(Date.now() + CHECKOUT_LIFETIME_MS), idempotencyKey: input.idempotencyKey,
        checkoutSnapshot: {
          kind: 'PACKAGE', name: offer.name, totalCredits: offer.totalCredits,
          validityDays: offer.validityDays, serviceIds: offer.services.map(scope => scope.serviceId),
          rentalLocationIds: offer.rentalLocations.map(scope => scope.locationId),
          review,
        },
        ...acceptedCheckoutData(review, input.acceptance, evidence),
      } });
      return {
        intentId: created.id, kind: 'PACKAGE', amount: created.amount, currency: created.currency,
        providerAccountReference: account.providerAccountId, providerReference: null,
        idempotencyKey: created.idempotencyKey, receiptEmail, review, replay: false,
      };
    }

    const { participant, business, outstanding } = await lockPayableParticipant(tx, input.userId, input.targetId);
    const account = business.paymentAccount;
    if (!acceptsOnlinePayments(account, business.currency)) {
      throw new HttpError(409, 'This club is not ready to accept online payments');
    }
    const review = bookingCheckoutReview({
      purchaser: { name: checkoutAccount.name, email: receiptEmail }, business, booking: participant.booking,
      participant, amount: outstanding, service: participant.booking.service,
      instructor: participant.booking.instructor, location: participant.booking.location,
    });
    assertCheckoutAcceptance(review, input.acceptance);
    assertCheckoutBusinessDetailsReady(review);
    const activeCheckout = await tx.paymentIntent.findFirst({
      where: { participantId: participant.id, provider: 'STRIPE', status: { in: OPEN_STATUSES } },
    });
    if (activeCheckout) {
      return resumeOrSupersede(activeCheckout, {
        userId: input.userId, businessId: business.id, amount: outstanding, currency: business.currency,
        accountId: account.providerAccountId, review, acceptance: input.acceptance, receiptEmail,
      });
    }
    const created = await tx.paymentIntent.create({ data: {
      userId: input.userId, businessId: business.id, kind: 'BOOKING', participantId: participant.id,
      amount: outstanding, currency: business.currency, provider: 'STRIPE',
      providerAccountReference: account.providerAccountId, providerReference: null,
      expiresAt: new Date(Date.now() + CHECKOUT_LIFETIME_MS),
      idempotencyKey: input.idempotencyKey, checkoutSnapshot: {
        kind: 'BOOKING', bookingId: participant.bookingId, studentId: participant.studentId, review,
      },
      ...acceptedCheckoutData(review, input.acceptance, checkoutAcceptanceEvidence(input)),
    } });
    return {
      intentId: created.id, kind: 'BOOKING', amount: created.amount, currency: created.currency,
      providerAccountReference: account.providerAccountId, providerReference: null,
      idempotencyKey: created.idempotencyKey, receiptEmail, review, replay: false,
    };
  }, { timeout: 30_000 });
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
      metadata: { courtlyPaymentIntentId: preparation.intentId, courtlyKind: preparation.kind },
    });
  if (remote.amount !== preparation.amount || remote.currency !== preparation.currency) {
    throw new HttpError(502, 'Payment provider returned a mismatched checkout');
  }
  if (!preparation.providerReference) {
    await prisma.paymentIntent.updateMany({
      where: { id: preparation.intentId, providerReference: null, status: { in: OPEN_STATUSES } },
      data: { providerReference: remote.id },
    });
    const attached = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: preparation.intentId } });
    if (attached.providerReference !== remote.id) {
      // The attempt was closed while Stripe was creating it. Nobody has the
      // client secret yet, so cancelling here means it can never be paid.
      await provider.cancelPaymentIntent(remote.id, preparation);
      throw new HttpError(409, 'This payment attempt was replaced. Please try again.');
    }
  }
  if (remote.state === 'PROCESSING') throw paymentProcessing();
  await applyProviderPaymentIntent(preparation.intentId, remote, new Date(), provider);
  const intent = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: preparation.intentId } });
  return { intent, clientSecret: remote.clientSecret, replay: preparation.replay };
}

const paymentProcessing = () => new HttpError(409,
  'Your earlier payment is still being processed. Courtly will show it once Stripe confirms it.', { code: 'PAYMENT_PROCESSING' });

/** Stripe no longer lets Courtly reach this account, so nothing created
 * through Courtly can be confirmed on it either. */
function accountUnreachable(error: unknown) {
  return error instanceof PaymentProviderError && error.status === 403 && error.providerCode === 'account_invalid';
}

/**
 * Close one open attempt at Stripe, then locally. If the payment won the race
 * its real outcome is applied instead, which fulfils it or refunds it.
 */
export async function closeCheckoutAttempt(provider: PaymentProvider, intentId: string) {
  const intent = await prisma.paymentIntent.findUnique({
    where: { id: intentId }, include: { business: { select: { paymentAccount: true } } },
  });
  if (!intent || intent.provider !== 'STRIPE' || !OPEN_STATUSES.includes(intent.status)) return;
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
    const disconnected = !account || Boolean(account.deauthorizedAt)
      || account.providerAccountId !== intent.providerAccountReference;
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
export async function startLiveCheckout(
  provider: PaymentProvider, input: Parameters<typeof prepareCheckout>[0],
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const preparation = await prepareCheckout(input);
      const result = await createOrResumeProviderCheckout(provider, preparation);
      // A resumed attempt can turn out to be closed at Stripe already. It is
      // now closed here too, so one more pass starts a fresh one.
      if (result.intent.status === 'CANCELLED' && result.intent.idempotencyKey !== input.idempotencyKey && attempt < 2) continue;
      return { ...result, preparation };
    } catch (error) {
      if (!(error instanceof SupersededCheckoutError) || attempt >= 2) throw error;
      await closeCheckoutAttempt(provider, error.intentId);
    }
  }
}
