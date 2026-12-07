import { randomUUID } from 'node:crypto';
import type { Order, PaymentIntent, PaymentRefund, Prisma, User } from '@prisma/client';
import type { RefundOrderInput } from '../contract.js';
import { recordAudit } from '../audit.js';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockOrder } from '../locks.js';
import { creditsHeldByPlace } from '../money/credits.js';
import { formatCredits, formatMoney } from '../money/format.js';
import { giveBack, lockBooking, placeIn } from '../bookings/ending.js';
import { waitingPassWords } from '../money/passes.js';
import { claimStaffWrite, DUPLICATE_PAYMENT, giveBackOrder, moneyHeldForPlace, ownRefunds, REFUND_OUTCOME_UNKNOWN, settleRefunds, takeBackOrder, unknownRefund } from '../money/orders.js';
import { notify, teamWith } from '../notify.js';
import { PaymentProviderError, type PaymentProvider, type ProviderRefund } from './provider.js';
import { paymentRuntime, providerHttpError } from './runtime.js';
import type { StripeWebhookEvent } from './webhooks.js';

type Tx = Prisma.TransactionClient;

/**
 * Money going back. A refund row is written, and what the order gave is taken
 * back, before Stripe is asked; the order only counts it as refunded once
 * Stripe confirms. If Stripe refuses, the buyer gets everything back again.
 */

export type RefundPreparation = {
  refundId: string; paymentIntentId: string; providerPaymentIntentId: string; providerAccountReference: string;
  amount: number; currency: string;
};
export type RefundStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';

/** Fulfilment tells the buyer when it starts one of these, so finishing it is silent. */
export const AUTOMATIC_REFUND = 'Refunded automatically because';
const DASHBOARD_REFUND = 'Refunded in the club’s Stripe Dashboard';

export function resumableRefund(refund: Pick<PaymentRefund, 'id' | 'amount'>, intent: PaymentIntent): RefundPreparation {
  if (!intent.providerReference || !['SUCCEEDED', 'REFUNDED'].includes(intent.status)) throw new HttpError(409, 'This card payment cannot be refunded.');
  return {
    refundId: refund.id, paymentIntentId: intent.id, providerPaymentIntentId: intent.providerReference,
    providerAccountReference: intent.providerAccountReference, amount: refund.amount, currency: intent.currency,
  };
}

/**
 * Staff give money back. Answers the Stripe refund to run next, or null when
 * the action is a replay or counter money is already recorded.
 */
export function prepareRefund(businessId: string, orderId: string, input: RefundOrderInput, actor: User) {
  return retryingTransaction(async tx => {
    await lockOrder(tx, orderId);
    const order = await tx.order.findFirst({ where: { id: orderId, businessId }, include: { user: true, place: true, business: true } });
    if (!order) throw new HttpError(404, 'Order not found');
    const receipt = await claimStaffWrite(tx, businessId, input.idempotencyKey,
      ['REFUND_ORDER', actor.id, orderId, input.amount, input.reason], input.amount ? randomUUID() : order.id);
    if (receipt.replay) {
      const original = input.amount ? await tx.paymentRefund.findFirstOrThrow({ where: { id: receipt.resultId, businessId, orderId } }) : null;
      if (original?.failureCode === REFUND_OUTCOME_UNKNOWN) throw new HttpError(409, `${unknownOutcomeWords} Check the club’s Stripe Dashboard before refunding again.`);
      if (original && ['FAILED', 'CANCELLED'].includes(original.status)) throw new HttpError(409, 'This refund did not go through. Start a new refund to try again.');
      // Pending refunds belong to the existing sweep, even if the first caller
      // lost its answer or stopped before reaching Stripe.
      return null;
    }
    if (order.status === 'REFUNDED') throw new HttpError(409, 'All of this was already refunded.');
    if (order.status !== 'PAID') throw new HttpError(409, 'Only a paid order can be refunded.');
    const pending = await tx.paymentRefund.findFirst({ where: { ...ownRefunds(orderId), status: 'PENDING' } });
    if (pending) throw new HttpError(409, `A refund of ${formatMoney(pending.amount, order.currency)} is still on its way. Wait for it to finish first.`);
    const left = order.amount - order.refundedAmount;
    if (input.amount > left) throw new HttpError(409, `You can give back up to ${formatMoney(left, order.currency)}.`);
    if (!input.amount && order.amount) throw new HttpError(400, 'Enter how much to give back.');

    await takeBackOrder(tx, order, actor.id, input.amount ? receipt.resultId : null);
    await recordAudit(tx, actor, {
      businessId, action: 'ORDER_REFUNDED', resourceType: 'Order', resourceId: order.id, metadata: { amount: input.amount, reason: input.reason },
      summary: `${input.amount ? `Refunded ${formatMoney(input.amount, order.currency)} of` : 'Took back'} ${order.description} for ${order.user?.name ?? order.place?.guestName ?? 'a walk-in'}`,
    });
    if (order.method === 'COUNTER') {
      if (input.amount) {
        const refund = await tx.paymentRefund.create({ data: { id: receipt.resultId, businessId, orderId, amount: input.amount, reason: input.reason, requestedByUserId: actor.id, status: 'SUCCEEDED', succeededAt: new Date() } });
        await notifyRefunded(tx, refund, order);
      }
      await settleRefunds(tx, order);
      return null;
    }
    const intent = await tx.paymentIntent.findFirst({ where: { orderId, status: 'SUCCEEDED', failureCode: null } });
    if (!intent) throw new HttpError(409, 'This card payment cannot be refunded here. Use the club’s Stripe Dashboard.');
    return resumableRefund(await tx.paymentRefund.create({ data: {
      id: receipt.resultId, businessId, orderId, paymentIntentId: intent.id, amount: input.amount, reason: input.reason, requestedByUserId: actor.id,
    } }), intent);
  });
}

/** Refund an order and wait for Stripe's answer. No answer is not a failure:
 * the refund stays pending and the sweep finishes it. */
export async function refundOrder(businessId: string, orderId: string, input: RefundOrderInput, actor: User, provider: PaymentProvider = paymentRuntime.provider) {
  const prepared = await prepareRefund(businessId, orderId, input, actor);
  if (!prepared) return;
  try { await executePreparedRefund(prepared, provider, { watched: true }); }
  catch (error) {
    if (error instanceof PaymentProviderError && error.transient) return;
    if (error instanceof KeptAsCredits) throw new HttpError(409, error.message);
    throw providerHttpError(error, 'this refund, so nothing was changed. Refund it in the club’s Stripe Dashboard, or give the money back another way');
  }
}

type RefundWithParts = Prisma.PaymentRefundGetPayload<{ include: typeof refundInclude }>;
const refundInclude = { paymentIntent: true, order: { include: { business: true } } } satisfies Prisma.PaymentRefundInclude;

async function notifyRefunded(tx: Tx, refund: PaymentRefund, order: Order & { business: { id: string; name: string; timezone: string } }) {
  if (!order.userId || refund.reason.startsWith(AUTOMATIC_REFUND)) return;
  const amount = formatMoney(refund.amount, order.currency);
  // The refund ended this membership, and one bought after it may be waiting.
  const waiting = order.passPlanId ? await waitingPassWords(tx, order.business, { businessId: order.businessId, userId: order.userId }, order.passPlanId) : '';
  await notify(tx, [order.userId], {
    type: 'PAYMENT_REFUNDED', businessId: order.businessId, title: `${amount} refunded`,
    body: `${order.business.name} refunded ${amount} for ${order.description}. ${refund.paymentIntentId ? 'It goes back to how you paid. Banks can take up to 10 days to show it.' : 'The club gave it back to you directly.'}${waiting}`,
    href: `/orders/${order.id}`, email: { key: `refund:${refund.id}`, actionLabel: 'See the payment', essential: true },
  });
}

/** Credits the player got when a refund failed, and why. A booking CANCELLED in
 * time got all the money that stayed, so nothing is left to do. One MOVED to a
 * cheaper time got only the difference, and the refund is still owed. */
type Kept = { credits: number; because: 'CANCELLED' | 'MOVED' };
/** Stripe refused a refund and the player got credits for it. Staff are told
 * that instead of "nothing was changed". */
class KeptAsCredits extends Error {}
const keptWords = ({ credits, because }: Kept, where = 'the club’s') => because === 'CANCELLED'
  ? `The booking was already cancelled, so the money became ${formatCredits(credits)} for the player instead. There is nothing else to do.`
  : `The booking had moved to a cheaper time meanwhile, so the player got the difference as ${formatCredits(credits)}. The refund itself is still to be made: refund it in ${where} Stripe Dashboard, or give the money back another way.`;
const keptAsCreditsWords = (kept: Kept) => `Stripe could not complete this refund. ${keptWords(kept)}`;
const unknownOutcomeWords = 'Courtly could not find out whether this refund reached the player, because the Stripe account it was sent through is no longer connected.';

/** The buyer is still out of pocket, so the club must act; unless the money
 * already became the player's credits, which the club is told instead. */
async function notifyRefundFailed(tx: Tx, refund: RefundWithParts, kept: Kept | null = null) {
  const amount = formatMoney(refund.amount, refund.order.currency);
  const settled = kept?.because === 'CANCELLED';
  await notify(tx, await teamWith(tx, refund.businessId, 'MONEY'), {
    type: 'STRIPE_ATTENTION', businessId: refund.businessId, title: 'A card refund did not go through',
    body: `Stripe could not complete a refund of ${amount} for ${refund.order.description}. ${kept ? keptWords(kept, 'your') : 'Refund it in your Stripe Dashboard, or pay the player back another way.'}`,
    href: `/manage/${refund.order.business.slug}/orders`, email: { key: `refund-failed:${refund.id}`, actionNeeded: !settled, essential: true },
  });
}

/**
 * The club's Stripe account was disconnected or replaced while this refund was
 * on its way, so Stripe can no longer be asked about it. It may have reached
 * the player. It stops being pending, so staff are not blocked, but nothing it
 * took comes back, and the club is asked to look. If Stripe ever does report
 * on it, reconcile() applies the real outcome.
 */
export function closeUnknownRefund(refundId: string) {
  return retryingTransaction(async tx => {
    const refund = await lockedRefund(tx, refundId);
    if (refund.status !== 'PENDING') return;
    await tx.paymentRefund.update({ where: { id: refund.id }, data: { ...unknownRefund } });
    const took = refund.order.kind === 'PLACE' ? '' : ` What the refund took back (unused credits or the membership) has not been returned to the player${refund.requestedByUserId ? '' : ', if anything was'}.`;
    await notify(tx, await teamWith(tx, refund.businessId, 'MONEY'), {
      type: 'STRIPE_ATTENTION', businessId: refund.businessId, title: 'Check a card refund in Stripe',
      body: `A refund of ${formatMoney(refund.amount, refund.order.currency)} for ${refund.order.description} was on its way when Stripe was disconnected. ${unknownOutcomeWords} Look for it in your Stripe Dashboard. If it did not go through, pay the player back another way.${took}`,
      href: `/manage/${refund.order.business.slug}/orders`, email: { key: `refund-unknown:${refund.id}`, actionNeeded: true, essential: true },
    });
  });
}

async function lockedRefund(tx: Tx, refundId: string) {
  const { orderId } = await tx.paymentRefund.findUniqueOrThrow({ where: { id: refundId }, select: { orderId: true } });
  await lockOrder(tx, orderId);
  return tx.paymentRefund.findUniqueOrThrow({ where: { id: refundId }, include: refundInclude });
}

/** A refund that will never happen. The buyer gets back what it took; a pass
 * stays ended while another refund of the same order still stands. Answers the
 * credits the money that stayed became, if any. */
async function closeFailedRefund(tx: Tx, refund: RefundWithParts, data: { status: 'FAILED' | 'CANCELLED'; failureCode: string | null; providerRefundId?: string }): Promise<Kept | null> {
  await tx.paymentRefund.update({ where: { id: refund.id }, data });
  // Before giveBackOrder(): the booking's locks come before the wallet's.
  const kept = await creditsForKeptMoney(tx, refund);
  if (kept) await notify(tx, [refund.order.userId!], {
    type: 'PAYMENT_REFUNDED', businessId: refund.businessId, title: `${formatCredits(kept.credits)} added`,
    body: `A refund of ${formatMoney(refund.amount, refund.order.currency)} for ${refund.order.description} did not go through. ${kept.because === 'CANCELLED'
      ? `Your booking was already cancelled, so ${refund.order.business.name} gave you ${formatCredits(kept.credits)} instead.`
      : `Your booking had moved to a cheaper time meanwhile, so ${refund.order.business.name} gave you the difference as ${formatCredits(kept.credits)}.`}`,
    href: `/orders/${refund.orderId}`, email: { key: `refund-kept:${refund.id}`, actionLabel: 'See the payment', essential: true },
  });
  // Everything went back some other way, such as in the Stripe Dashboard, so
  // what the order gave stays taken back.
  if (!refund.requestedByUserId || refund.order.status === 'REFUNDED') return kept;
  // One whose outcome nobody knows may have gone through, so it stands too.
  const standing = await tx.paymentRefund.count({ where: { orderId: refund.orderId, requestedByUserId: { not: null }, OR: [{ status: { in: ['PENDING', 'SUCCEEDED'] } }, unknownRefund] } });
  await giveBackOrder(tx, refund.order, refund.id, { otherRefundStands: standing > 0 });
  return kept;
}

/** A booking cancelled in time while this refund was on its way turned only
 * the money that was staying into credits. This money stays after all, so it
 * becomes credits too, as cancelling would have made it. */
async function creditsForKeptMoney(tx: Tx, refund: RefundWithParts): Promise<Kept | null> {
  const { order } = refund;
  if (order.kind !== 'PLACE' || !order.placeId || !order.userId) return null;
  // Money that arrived after its place had already ended never paid for a
  // booking: it is refunded automatically, and when that fails the club is
  // asked to return it by hand. It never becomes credits.
  if (await tx.paymentRefund.count({ where: { orderId: order.id, reason: { startsWith: AUTOMATIC_REFUND } } })) return null;
  const { bookingId } = await tx.place.findUniqueOrThrow({ where: { id: order.placeId }, select: { bookingId: true } });
  const booking = await lockBooking(tx, bookingId);
  const place = placeIn(booking, order.placeId);
  const answer = (credits: number, because: Kept['because']) => credits > 0 ? { credits, because } : null;
  // A booking that still stands, or was cancelled too late, keeps its price.
  if (place.status === 'CONFIRMED' || (place.status === 'CANCELLED' && place.lateCancel)) return answer(await creditsForCheaperMove(tx, refund, booking, place), 'MOVED');
  if (place.status !== 'CANCELLED') return null;
  if (!order.paidAt || !place.cancelledAt || order.paidAt > place.cancelledAt) return null;
  const kept = Math.min(refund.amount, await moneyHeldForPlace(tx, place.id));
  return answer(kept > 0 ? await giveBack(tx, booking, place, null, new Date(), kept) : 0, 'CANCELLED');
}

/** A move to a cheaper time while this refund was on its way could return only
 * the money that was staying. Now all of it stays, and the booking costs less
 * than was paid for it, so the difference becomes credits as the move would
 * have made it. The price itself stays where it is: with the booking, or with
 * the club after a late cancellation. The refund itself still failed. */
async function creditsForCheaperMove(tx: Tx, refund: RefundWithParts, booking: Awaited<ReturnType<typeof lockBooking>>, place: ReturnType<typeof placeIn>) {
  const spare = Math.min(refund.amount, await creditsHeldByPlace(tx, place.id) + await moneyHeldForPlace(tx, place.id) - place.price);
  return spare > 0 ? giveBack(tx, booking, place, null, new Date(), spare) : 0;
}

async function recordProviderFailure(refundId: string, error: PaymentProviderError, watched: boolean) {
  return retryingTransaction(async tx => {
    const refund = await lockedRefund(tx, refundId);
    if (refund.status !== 'PENDING') return null;
    const failureCode = error.providerCode || error.code;
    // A timeout is ambiguous: Stripe may have accepted the request. Keep it
    // pending, so a retry retrieves or safely repeats the same operation.
    if (error.transient) { await tx.paymentRefund.update({ where: { id: refundId }, data: { failureCode } }); return null; }
    const credited = await closeFailedRefund(tx, refund, { status: 'FAILED', failureCode });
    // Someone who asked for a refund and is still waiting sees the error. An
    // automatic one, or one finished later by the sweep, has nobody watching,
    // so the club is told instead.
    if (!watched || !refund.requestedByUserId) await notifyRefundFailed(tx, refund, credited);
    return credited;
  });
}

function assertMatchingRefund(prepared: RefundPreparation, remote: ProviderRefund) {
  if (remote.paymentIntentId !== prepared.providerPaymentIntentId || remote.amount !== prepared.amount || remote.currency !== prepared.currency) {
    throw new HttpError(502, 'Stripe answered about a different refund. Check it in the club’s Stripe Dashboard.');
  }
}

/** Apply Stripe's answer and all local effects in one transaction. */
export async function reconcileProviderRefund(refundId: string, remote: ProviderRefund): Promise<RefundStatus> {
  return (await reconcile(refundId, remote)).status;
}

function reconcile(refundId: string, remote: ProviderRefund): Promise<{ status: RefundStatus; credited: Kept | null }> {
  return retryingTransaction(async tx => {
    const refund = await lockedRefund(tx, refundId);
    const intent = refund.paymentIntent!;
    assertMatchingRefund(resumableRefund(refund, intent), remote);
    if (refund.status === 'SUCCEEDED') {
      // A bank can return a refund after Stripe reported success. The order
      // stays refunded; the club is told the money came back.
      if (remote.state === 'FAILED' && refund.failureCode !== 'RETURNED_AFTER_SUCCESS') {
        await tx.paymentRefund.update({ where: { id: refund.id }, data: { failureCode: 'RETURNED_AFTER_SUCCESS' } });
        await notifyRefundFailed(tx, refund);
      }
      return { status: 'SUCCEEDED' as const, credited: null };
    }
    // Stripe answers after all about a refund nobody could ask about. Now it
    // is known, so a failure gives back what the refund took, as any does.
    const wasUnknown = refund.status === 'FAILED' && refund.failureCode === REFUND_OUTCOME_UNKNOWN && (remote.state === 'FAILED' || remote.state === 'CANCELLED');
    if (refund.status !== 'PENDING' && remote.state !== 'SUCCEEDED' && !wasUnknown) return { status: refund.status as RefundStatus, credited: null };
    if (remote.state === 'PENDING') {
      await tx.paymentRefund.update({ where: { id: refund.id }, data: { providerRefundId: remote.id, failureCode: remote.failureCode } });
      return { status: 'PENDING' as const, credited: null };
    }
    if (remote.state !== 'SUCCEEDED') {
      const credited = await closeFailedRefund(tx, refund, { status: remote.state, failureCode: remote.failureCode, providerRefundId: remote.id });
      await notifyRefundFailed(tx, refund, credited);
      return { status: remote.state, credited };
    }
    await tx.paymentRefund.update({ where: { id: refund.id }, data: { providerRefundId: remote.id, status: 'SUCCEEDED', failureCode: null, succeededAt: new Date() } });
    const returned = await tx.paymentRefund.aggregate({ where: { paymentIntentId: intent.id, status: 'SUCCEEDED' }, _sum: { amount: true } });
    if ((returned._sum.amount ?? 0) >= intent.amount) await tx.paymentIntent.update({ where: { id: intent.id }, data: { status: 'REFUNDED' } });
    if (intent.failureCode !== DUPLICATE_PAYMENT) {
      const order = await settleRefunds(tx, refund.order);
      // Courtly's own refunds took this back when they were requested. One made
      // in the Stripe Dashboard only does once everything has been returned.
      if (order.status === 'REFUNDED') await takeBackOrder(tx, order, refund.requestedByUserId, refund.id);
    }
    await notifyRefunded(tx, refund, refund.order);
    return { status: 'SUCCEEDED' as const, credited: null };
  });
}

/** Calls Stripe only after the transaction that recorded the refund committed.
 * `watched` means a person is waiting for the answer and will see an error. */
export async function executePreparedRefund(prepared: RefundPreparation, provider: PaymentProvider = paymentRuntime.provider, { watched = false } = {}): Promise<RefundStatus> {
  const current = await prisma.paymentRefund.findUniqueOrThrow({ where: { id: prepared.refundId } });
  if (current.status === 'SUCCEEDED') return 'SUCCEEDED';
  let remote: ProviderRefund;
  try {
    remote = current.providerRefundId
      ? await provider.retrieveRefund(current.providerRefundId, { providerAccountReference: prepared.providerAccountReference })
      : await provider.createRefund({
          paymentIntentId: prepared.providerPaymentIntentId, amount: prepared.amount, providerAccountReference: prepared.providerAccountReference,
          idempotencyKey: `courtly:refund:${prepared.refundId}`, reason: 'requested_by_customer',
          metadata: { courtlyPaymentRefundId: prepared.refundId, courtlyPaymentIntentId: prepared.paymentIntentId },
        });
  } catch (error) {
    if (error instanceof PaymentProviderError) {
      const credited = await recordProviderFailure(prepared.refundId, error, watched);
      if (credited) throw new KeptAsCredits(keptAsCreditsWords(credited));
    }
    throw error;
  }
  try { assertMatchingRefund(prepared, remote); }
  catch (error) {
    await prisma.paymentRefund.updateMany({ where: { id: prepared.refundId, status: 'PENDING' }, data: { providerRefundId: remote.id, failureCode: 'PROVIDER_RESPONSE_MISMATCH' } });
    throw error;
  }
  const { status, credited } = await reconcile(prepared.refundId, remote);
  if ((status === 'FAILED' || status === 'CANCELLED') && credited) throw new HttpError(409, keptAsCreditsWords(credited));
  if (status === 'FAILED' || status === 'CANCELLED') throw new HttpError(409, 'Stripe could not complete this refund. Refund it in the club’s Stripe Dashboard, or give the money back another way.');
  return status;
}

function webhookString(object: Readonly<Record<string, unknown>>, field: string) {
  const value = object[field];
  return typeof value === 'string' && value ? value : null;
}

/** Parse only Stripe refund objects; charge events are intentionally ignored. */
export function providerRefundFromWebhook(event: StripeWebhookEvent): ProviderRefund | null {
  if (!['refund.created', 'refund.updated', 'refund.failed'].includes(event.type)) return null;
  const object = event.dataObject;
  const id = webhookString(object, 'id');
  if (id && object.payment_intent === null) return null;
  const paymentIntentId = webhookString(object, 'payment_intent');
  const status = webhookString(object, 'status');
  const currency = webhookString(object, 'currency');
  const amount = object.amount;
  if (!id || !paymentIntentId || !status || !currency
    || typeof amount !== 'number' || !Number.isSafeInteger(amount)) {
    throw new HttpError(400, 'Stripe refund event is malformed');
  }
  const state = status === 'succeeded' ? 'SUCCEEDED'
    : status === 'failed' ? 'FAILED'
    : status === 'canceled' ? 'CANCELLED'
    : status === 'pending' || status === 'requires_action' ? 'PENDING' : null;
  if (!state) throw new HttpError(400, 'Stripe refund event has an unsupported status');
  return {
    id, paymentIntentId, state, providerStatus: status, amount, currency: currency.toUpperCase(),
    failureCode: webhookString(object, 'failure_reason'),
  };
}

export async function applyProviderRefundWebhook(event: StripeWebhookEvent, remote: ProviderRefund) {
  const metadata = event.dataObject.metadata;
  const localId = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? (metadata as Record<string, unknown>).courtlyPaymentRefundId : null;
  const onAccount = { paymentIntent: { providerAccountReference: event.account } };
  const refund = typeof localId === 'string'
    ? await prisma.paymentRefund.findFirst({ where: { id: localId, ...onAccount, OR: [{ providerRefundId: remote.id }, { providerRefundId: null }] } })
    : await prisma.paymentRefund.findFirst({ where: { providerRefundId: remote.id, ...onAccount } });
  const known = refund ?? await adoptDashboardRefund(event.account, remote);
  // The club has its own Stripe account and may refund sales Courtly never saw.
  return known ? reconcileProviderRefund(known.id, remote) : null;
}

/** Refunds made in the club's Stripe Dashboard carry no Courtly metadata. */
async function adoptDashboardRefund(account: string, remote: ProviderRefund) {
  const intent = await prisma.paymentIntent.findFirst({ where: { providerAccountReference: account, providerReference: remote.paymentIntentId } });
  if (!intent) return null;
  if (!['SUCCEEDED', 'REFUNDED'].includes(intent.status)) throw new HttpError(409, 'The refunded payment has not been recorded yet');
  // Stripe sends a refund's "created" and "updated" events together. Whichever
  // arrives second finds the row instead of failing on it, so both are applied.
  await prisma.paymentRefund.createMany({
    data: [{ businessId: intent.businessId, orderId: intent.orderId, paymentIntentId: intent.id, amount: remote.amount, providerRefundId: remote.id, reason: DASHBOARD_REFUND }],
    skipDuplicates: true,
  });
  return prisma.paymentRefund.findUniqueOrThrow({ where: { providerRefundId: remote.id } });
}
