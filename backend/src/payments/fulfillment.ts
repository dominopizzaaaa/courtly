import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { HttpError, initials } from '../http.js';
import { createBookingAccountAlerts } from '../account-notifications.js';
import { notifyWorkspace } from '../notifications.js';
import type { PaymentProvider, ProviderPaymentIntent } from './provider.js';
import type { StripeWebhookEvent } from './webhooks.js';
import { issuePaymentReceipt } from './receipts.js';
import { AUTOMATIC_REFUND, configuredProvider, createUnledgeredRefund, executePreparedRefund, prepareProviderRefund, type RefundPreparation } from './refunds.js';

type Tx = Prisma.TransactionClient;
type JsonObject = Record<string, unknown>;

type BookingFulfillmentContract = {
  intent: { businessId: string; userId: string; amount: number };
  snapshot: BookingCheckoutSnapshot;
  participant: {
    bookingId: string; studentId: string; price: number; paid: boolean; packageId: string | null;
    cancelledAt: Date | null;
    student: { businessId: string; userId: string | null };
    booking: {
      businessId: string; status: string; paymentRoute: string;
      business: { kind: string; isDemo: boolean; legacyReadOnly: boolean };
    };
  };
  collectedAmount: number;
};

export type PackageCheckoutSnapshot = {
  kind: 'PACKAGE';
  name: string;
  totalCredits: number;
  validityDays: number;
  serviceIds: string[];
  rentalLocationIds: string[];
};

export type BookingCheckoutSnapshot = {
  kind: 'BOOKING';
  bookingId: string;
  studentId: string;
};

export type CheckoutSnapshot = PackageCheckoutSnapshot | BookingCheckoutSnapshot;

function conflictMessage(reason: string) {
  return `Paid Stripe checkout cannot be fulfilled safely: ${reason}. Reconcile or refund the provider payment before retrying.`;
}

/** Stripe's payment and Courtly's record disagree. A person has to look. */
function checkoutMismatch(reason: string) {
  return new HttpError(409, conflictMessage(reason));
}

/** The payment is genuine but buys nothing any more, so it is refunded. */
export class UnfulfillableCheckoutError extends HttpError {
  constructor(readonly reason: string) { super(409, conflictMessage(reason)); }
}
const paidCheckoutConflict = (reason: string) => new UnfulfillableCheckoutError(reason);

/**
 * A provider success may arrive long after checkout preparation. Make the
 * entitlement decision only from the locked, current participant and ledger.
 */
export function assertBookingFulfillmentContract(contract: BookingFulfillmentContract) {
  const { intent, snapshot, participant, collectedAmount } = contract;
  if (participant.bookingId !== snapshot.bookingId || participant.studentId !== snapshot.studentId
    || participant.booking.businessId !== intent.businessId
    || participant.student.businessId !== intent.businessId
    || participant.student.userId !== intent.userId) {
    throw paidCheckoutConflict('the booking party or tenant no longer matches the checkout contract');
  }
  if (participant.cancelledAt || participant.booking.status === 'CANCELLED') {
    throw paidCheckoutConflict('the booking participant or session was cancelled');
  }
  if (participant.booking.paymentRoute !== 'CLUB'
    || participant.booking.business.kind !== 'CLUB'
    || participant.booking.business.isDemo
    || participant.booking.business.legacyReadOnly) {
    throw paidCheckoutConflict('the booking is not an active club-collected contract');
  }
  if (participant.packageId) {
    throw paidCheckoutConflict('the participant is now covered by a package');
  }
  const outstanding = participant.price - collectedAmount;
  if (participant.paid || outstanding <= 0) {
    throw paidCheckoutConflict('the participant is already paid');
  }
  if (outstanding !== intent.amount) {
    throw paidCheckoutConflict('the participant balance changed after checkout began');
  }
}

function checkoutSnapshot(value: Prisma.JsonValue | null): CheckoutSnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw paidCheckoutConflict('the immutable checkout contract is unavailable');
  }
  const record = value as JsonObject;
  if (record.kind === 'BOOKING' && typeof record.bookingId === 'string'
    && typeof record.studentId === 'string') {
    return { kind: 'BOOKING', bookingId: record.bookingId, studentId: record.studentId };
  }
  if (record.kind === 'PACKAGE' && typeof record.name === 'string'
    && record.name.length > 0
    && Number.isSafeInteger(record.totalCredits) && (record.totalCredits as number) > 0
    && Number.isSafeInteger(record.validityDays) && (record.validityDays as number) > 0
    && Array.isArray(record.serviceIds) && record.serviceIds.every(id => typeof id === 'string')
    && Array.isArray(record.rentalLocationIds)
    && record.rentalLocationIds.every(id => typeof id === 'string')
    && record.serviceIds.length + record.rentalLocationIds.length > 0) {
    return {
      kind: 'PACKAGE', name: record.name, totalCredits: record.totalCredits as number,
      validityDays: record.validityDays as number, serviceIds: record.serviceIds as string[],
      rentalLocationIds: record.rentalLocationIds as string[],
    };
  }
  throw paidCheckoutConflict('the immutable checkout contract is invalid');
}

export function providerIntentFromWebhook(event: StripeWebhookEvent): ProviderPaymentIntent | null {
  if (!event.type.startsWith('payment_intent.')) return null;
  const object = event.dataObject;
  if (typeof object.id !== 'string' || typeof object.status !== 'string'
    || typeof object.amount !== 'number' || !Number.isSafeInteger(object.amount)
    || typeof object.currency !== 'string') {
    throw new HttpError(400, 'Stripe payment intent event is malformed');
  }
  const state = event.type === 'payment_intent.succeeded' ? 'SUCCEEDED'
    : event.type === 'payment_intent.payment_failed' ? 'FAILED'
      : event.type === 'payment_intent.canceled' ? 'CANCELLED' : null;
  if (!state) return null;
  const lastError = object.last_payment_error && typeof object.last_payment_error === 'object'
    ? object.last_payment_error as JsonObject : {};
  return {
    id: object.id, state, providerStatus: object.status, amount: object.amount,
    currency: object.currency.toUpperCase(), clientSecret: null,
    latestChargeId: typeof object.latest_charge === 'string' ? object.latest_charge : null,
    failureCode: typeof lastError.code === 'string' ? lastError.code : null,
  };
}

async function ensureStudent(tx: Tx, businessId: string, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`account-student:${businessId}:${userId}`}, 0))`;
  const account = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  if (account.accountType !== 'STUDENT') {
    throw paidCheckoutConflict('the checkout account can no longer receive a student entitlement');
  }
  if (!account.email) {
    throw paidCheckoutConflict('the checkout account can no longer receive a student entitlement');
  }
  const existing = await tx.student.findFirst({ where: { businessId, userId } });
  if (existing) return existing;
  const conflicting = await tx.student.findFirst({
    where: { businessId, email: account.email }, select: { userId: true },
  });
  if (conflicting) {
    throw paidCheckoutConflict('the club must connect the existing student record before fulfillment');
  }
  return tx.student.create({ data: {
    businessId, userId, name: account.name, email: account.email, phone: account.phone,
    parentName: account.parentName, initials: initials(account.name),
  } });
}

async function assertLiveClub(tx: Tx, businessId: string) {
  const business = await tx.business.findUnique({
    where: { id: businessId }, select: { kind: true, isDemo: true, legacyReadOnly: true },
  });
  if (!business || business.kind !== 'CLUB' || business.isDemo || business.legacyReadOnly) {
    throw paidCheckoutConflict('the checkout tenant is not an active club');
  }
}

async function assertPackageTarget(tx: Tx, intent: {
  businessId: string; packageOfferId: string | null;
}, snapshot: PackageCheckoutSnapshot) {
  if (!intent.packageOfferId) throw paidCheckoutConflict('the package offer is unavailable');
  const offer = await tx.packageOffer.findFirst({
    where: { id: intent.packageOfferId, businessId: intent.businessId }, select: { id: true },
  });
  if (!offer) throw paidCheckoutConflict('the package offer no longer belongs to the checkout tenant');

  const serviceIds = [...new Set(snapshot.serviceIds)];
  const rentalLocationIds = [...new Set(snapshot.rentalLocationIds)];
  if (serviceIds.length !== snapshot.serviceIds.length
    || rentalLocationIds.length !== snapshot.rentalLocationIds.length) {
    throw paidCheckoutConflict('the package scope snapshot is invalid');
  }
  const [serviceCount, locationCount] = await Promise.all([
    serviceIds.length ? tx.service.count({
      where: { id: { in: serviceIds }, businessId: intent.businessId },
    }) : Promise.resolve(0),
    rentalLocationIds.length ? tx.location.count({
      where: { id: { in: rentalLocationIds }, businessId: intent.businessId },
    }) : Promise.resolve(0),
  ]);
  if (serviceCount !== serviceIds.length || locationCount !== rentalLocationIds.length) {
    throw paidCheckoutConflict('the package scope no longer matches the checkout tenant');
  }
}

async function fulfillSucceeded(
  tx: Tx, intentId: string, provider: ProviderPaymentIntent, eventAt: Date,
): Promise<{ refund: RefundPreparation | null }> {
  await tx.$queryRaw`SELECT id FROM "PaymentIntent" WHERE id = ${intentId} FOR UPDATE`;
  const intent = await tx.paymentIntent.findUnique({ where: { id: intentId }, include: { payment: true } });
  if (!intent) throw new HttpError(404, 'Payment intent not found');
  if (intent.providerReference !== provider.id || intent.amount !== provider.amount
    || intent.currency !== provider.currency) {
    throw checkoutMismatch('the provider payment does not match the checkout contract');
  }
  if (intent.status === 'SUCCEEDED') {
    if (!intent.payment || intent.payment.reversedAt
      || intent.payment.businessId !== intent.businessId
      || intent.payment.amount !== intent.amount
      || intent.payment.kind !== 'STUDENT_TO_CLUB') {
      throw checkoutMismatch('the local success record has no matching active ledger receipt');
    }
    await issuePaymentReceipt(tx, {
      intent, paymentId: intent.payment.id, issuedAt: intent.confirmedAt ?? eventAt,
    });
    return { refund: null };
  }
  if (intent.status === 'REFUNDED') return { refund: null };
  if (intent.status === 'FAILED' && intent.lastProviderEventAt
    && eventAt.getTime() < intent.lastProviderEventAt.getTime()) return { refund: null };
  // Already recorded as unfulfillable; its refund row carries on from there.
  if (intent.status === 'CANCELLED' && intent.failureCode === UNFULFILLED) return { refund: null };
  // Stripe keeps a PaymentIntent reusable after a failed confirmation. A
  // later card attempt can therefore produce a valid success for the same
  // immutable checkout contract. Never grant entitlement for an older event.
  // A locally closed attempt that Stripe still reports as paid gets the same
  // treatment: deliver it if it can be delivered, otherwise refund it.
  const snapshot = checkoutSnapshot(intent.checkoutSnapshot);
  if (intent.kind !== snapshot.kind) {
    throw paidCheckoutConflict('the checkout target type does not match its immutable snapshot');
  }
  let packageId: string | null = null;
  let paymentId: string;
  let refundReason: string | null = null;
  if (snapshot.kind === 'PACKAGE') {
    await assertLiveClub(tx, intent.businessId);
    await assertPackageTarget(tx, intent, snapshot);
    const student = await ensureStudent(tx, intent.businessId, intent.userId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment:${student.id}`}, 0))`;
    const expiresAt = new Date(eventAt.getTime() + snapshot.validityDays * 86_400_000);
    const pkg = await tx.lessonPackage.create({ data: {
      businessId: intent.businessId, studentId: student.id, offerId: intent.packageOfferId,
      name: snapshot.name, serviceId: null, totalCredits: snapshot.totalCredits, usedCredits: 0,
      price: intent.amount, expiresAt, paid: true,
      services: { create: snapshot.serviceIds.map(serviceId => ({ serviceId })) },
      rentalLocations: { create: snapshot.rentalLocationIds.map(locationId => ({ locationId })) },
    } });
    packageId = pkg.id;
    const payment = await tx.payment.create({ data: {
      businessId: intent.businessId, studentId: student.id, packageId,
      paymentIntentId: intent.id, kind: 'STUDENT_TO_CLUB', amount: intent.amount,
      method: 'STRIPE', note: `Online checkout for ${snapshot.name}`,
    } });
    paymentId = payment.id;
  } else {
    if (!intent.participantId) throw paidCheckoutConflict('the booking participant is unavailable');
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`payment:${snapshot.studentId}`}, 0))`;
    await tx.$queryRaw`SELECT id FROM "Participant" WHERE id = ${intent.participantId} FOR UPDATE`;
    // Student cancellation updates Participant before it may cancel Booking,
    // so use the same row order and then make both decisions from locked state.
    await tx.$queryRaw`SELECT id FROM "Booking" WHERE id = ${snapshot.bookingId} FOR UPDATE`;
    const participant = await tx.participant.findUnique({
      where: { id: intent.participantId },
      include: { student: true, booking: { include: { business: true } } },
    });
    if (!participant) throw paidCheckoutConflict('the booking participant is unavailable');
    const collected = await tx.payment.aggregate({ where: {
      bookingId: participant.bookingId, studentId: participant.studentId,
      kind: { not: 'CLUB_TO_COACH' }, reversedAt: null,
    }, _sum: { amount: true } });
    try {
      assertBookingFulfillmentContract({
        intent, snapshot, participant, collectedAmount: collected._sum.amount ?? 0,
      });
    } catch (error) {
      // The right person paid the right club for a class that can no longer be
      // sold to them. Record the receipt so the ledger shows the money arrive
      // and leave. Anything else is refunded without touching the ledger.
      if (!(error instanceof UnfulfillableCheckoutError)
        || participant.student.userId !== intent.userId || participant.booking.businessId !== intent.businessId
        || participant.bookingId !== snapshot.bookingId || participant.studentId !== snapshot.studentId
        || participant.booking.paymentRoute !== 'CLUB') throw error;
      refundReason = error.reason;
    }
    const payment = await tx.payment.create({ data: {
      businessId: intent.businessId, studentId: participant.studentId, bookingId: snapshot.bookingId,
      paymentIntentId: intent.id, kind: 'STUDENT_TO_CLUB', amount: intent.amount,
      method: 'STRIPE', note: 'Online lesson checkout',
    } });
    paymentId = payment.id;
    if (!refundReason) await tx.participant.update({ where: { id: participant.id }, data: { paid: true } });
  }
  const fulfilled = await tx.paymentIntent.update({ where: { id: intent.id }, data: {
    status: 'SUCCEEDED', packageId, confirmedAt: eventAt, failedAt: null, failureCode: null,
    lastProviderEventAt: eventAt, providerChargeReference: provider.latestChargeId,
  } });
  await issuePaymentReceipt(tx, { intent: fulfilled, paymentId, issuedAt: eventAt });
  if (!refundReason || snapshot.kind !== 'BOOKING') return { refund: null };
  const refund = await prepareProviderRefund(tx, {
    intent: fulfilled, paymentId, reason: automaticRefundReason(refundReason), requestedByUserId: null,
  });
  await createBookingAccountAlerts(tx, snapshot.bookingId, 'PAYMENT_AUTO_REFUNDED', [intent.userId]);
  return { refund };
}

const UNFULFILLED = 'UNFULFILLED_REFUND';
const automaticRefundReason = (reason: string) => `${AUTOMATIC_REFUND} ${reason}.`.slice(0, 500);

/** Close the attempt and record a refund when no ledger row can exist. */
async function recordUnfulfillable(
  tx: Tx, intentId: string, provider: ProviderPaymentIntent, eventAt: Date, reason: string,
) {
  await tx.$queryRaw`SELECT id FROM "PaymentIntent" WHERE id = ${intentId} FOR UPDATE`;
  const intent = await tx.paymentIntent.findUniqueOrThrow({ where: { id: intentId } });
  if (['SUCCEEDED', 'REFUNDED'].includes(intent.status) || intent.failureCode === UNFULFILLED) return { refund: null };
  const closed = await markCancelled(tx, intent, {
    failureCode: UNFULFILLED, lastProviderEventAt: eventAt,
    ...(provider.latestChargeId ? { providerChargeReference: provider.latestChargeId } : {}),
  });
  const refund = await createUnledgeredRefund(tx, closed, automaticRefundReason(reason));
  await notifyWorkspace(tx, {
    businessId: intent.businessId, instructorId: null, type: 'PAYMENT',
    title: 'Online payment refunded automatically',
    message: `A card payment of ${intent.currency} ${(intent.amount / 100).toFixed(2)} could not be used because ${reason}. Courtly asked Stripe to refund it in full.`,
  });
  return { refund };
}

async function markCancelled(
  tx: Tx, intent: { id: string; status: string }, data: Prisma.PaymentIntentUncheckedUpdateInput,
) {
  // The database only lets a failed attempt reopen, so close it from there.
  if (intent.status === 'FAILED') {
    await tx.paymentIntent.update({ where: { id: intent.id }, data: { status: 'REQUIRES_CONFIRMATION', failedAt: null } });
  }
  return tx.paymentIntent.update({ where: { id: intent.id }, data: { status: 'CANCELLED', failedAt: null, ...data } });
}

async function settleSucceeded(
  intentId: string, provider: ProviderPaymentIntent, eventAt: Date, refundProvider: PaymentProvider,
) {
  let outcome: { refund: RefundPreparation | null };
  try {
    outcome = await prisma.$transaction(tx => fulfillSucceeded(tx, intentId, provider, eventAt), { timeout: 30_000 });
  } catch (error) {
    if (!(error instanceof UnfulfillableCheckoutError)) throw error;
    const { reason } = error;
    outcome = await prisma.$transaction(tx => recordUnfulfillable(tx, intentId, provider, eventAt, reason), { timeout: 30_000 });
  }
  if (outcome.refund && refundProvider.enabled) {
    // The refund is already durable. A provider problem leaves it for the
    // checkout sweep, so it must not undo or repeat the fulfilment decision.
    try { await executePreparedRefund(outcome.refund, refundProvider); }
    catch { console.error(`Automatic refund ${outcome.refund.refundId} did not complete; the sweep will follow it up`); }
  }
  return prisma.paymentIntent.findUniqueOrThrow({ where: { id: intentId } });
}

export async function applyProviderPaymentIntent(
  intentId: string, provider: ProviderPaymentIntent, eventAt = new Date(),
  refundProvider: PaymentProvider = configuredProvider(),
) {
  if (provider.state === 'SUCCEEDED') return settleSucceeded(intentId, provider, eventAt, refundProvider);
  if (provider.state === 'PROCESSING' || provider.state === 'REQUIRES_CONFIRMATION') {
    const intent = await prisma.paymentIntent.findUnique({ where: { id: intentId } });
    if (!intent || intent.status !== 'FAILED' || provider.state !== 'REQUIRES_CONFIRMATION') return intent;
    if (intent.provider !== 'STRIPE' || intent.providerReference !== provider.id
      || intent.amount !== provider.amount || intent.currency !== provider.currency) {
      throw new HttpError(409, 'Provider payment does not match the checkout contract');
    }
    return prisma.paymentIntent.update({ where: { id: intent.id }, data: {
      status: 'REQUIRES_CONFIRMATION', failureCode: null, failedAt: null, lastProviderEventAt: eventAt,
      ...(provider.latestChargeId ? { providerChargeReference: provider.latestChargeId } : {}),
    } });
  }
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "PaymentIntent" WHERE id = ${intentId} FOR UPDATE`;
    const intent = await tx.paymentIntent.findUnique({ where: { id: intentId } });
    if (!intent) throw new HttpError(404, 'Payment intent not found');
    if (intent.providerReference !== provider.id || intent.amount !== provider.amount
      || intent.currency !== provider.currency) {
      throw new HttpError(409, 'Provider payment does not match the checkout contract');
    }
    if (provider.state === 'CANCELLED' && ['REQUIRES_CONFIRMATION', 'FAILED'].includes(intent.status)) {
      return markCancelled(tx, intent, { failureCode: provider.failureCode, lastProviderEventAt: eventAt });
    }
    if (intent.status !== 'REQUIRES_CONFIRMATION') return intent;
    return tx.paymentIntent.update({ where: { id: intent.id }, data: {
      status: provider.state, failureCode: provider.failureCode,
      failedAt: provider.state === 'FAILED' ? eventAt : null, lastProviderEventAt: eventAt,
      ...(provider.latestChargeId ? { providerChargeReference: provider.latestChargeId } : {}),
    } });
  });
}
