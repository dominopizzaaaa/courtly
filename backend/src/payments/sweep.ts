import { prisma } from '../db.js';
import { OPEN_STATUSES, closeCheckoutAttempt } from './checkout.js';
import type { PaymentProvider } from './provider.js';
import { closeUnknownRefund, executePreparedRefund, resumableRefund } from './refunds.js';
import { paymentRuntime } from './runtime.js';

const RETRY_AFTER_MS = 5 * 60_000;

/**
 * Close card checkouts that must no longer be payable and finish refunds that
 * a provider problem interrupted.
 *
 * Cancellation code never calls Stripe. This pass finds its result instead, so
 * every way of cancelling a booking, now or later, is covered by one rule. If a
 * player pays in the gap, fulfilment refunds them automatically.
 */
export async function sweepStripePayments(
  provider: PaymentProvider = paymentRuntime.provider,
  options: { now?: Date; limit?: number; businessIds?: string[]; until?: number } = {},
) {
  if (!provider.enabled) return { closed: 0, refunds: 0, failed: 0 };
  const now = options.now ?? new Date();
  const outOfTime = () => options.until !== undefined && Date.now() >= options.until;
  const take = options.limit ?? 25;
  const retryBefore = new Date(now.getTime() - RETRY_AFTER_MS);
  const scope = options.businessIds ? { businessId: { in: options.businessIds } } : {};
  const result = { closed: 0, refunds: 0, failed: 0 };

  const stale = await prisma.paymentIntent.findMany({
    where: {
      ...scope, status: { in: OPEN_STATUSES },
      AND: [
        { OR: [{ closeAttemptedAt: null }, { closeAttemptedAt: { lt: retryBefore } }] },
        { OR: [
          { expiresAt: { lte: now } },
          { order: { status: { not: 'PENDING' } } },
          { order: { place: { status: { not: 'AWAITING_PAYMENT' } } } },
          { business: { status: { not: 'LIVE' } } },
          { business: { paymentAccount: { OR: [{ checkoutDisabledAt: { not: null } }, { deauthorizedAt: { not: null } }] } } },
        ] },
      ],
    },
    orderBy: [{ closeAttemptedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    take, select: { id: true, closeAttemptedAt: true },
  });
  for (const intent of stale) {
    if (outOfTime()) return result;
    // Conditional on the value just read, so overlapping passes split the work.
    const claimed = await prisma.paymentIntent.updateMany({
      where: { id: intent.id, closeAttemptedAt: intent.closeAttemptedAt }, data: { closeAttemptedAt: now },
    });
    if (!claimed.count) continue;
    try { await closeCheckoutAttempt(provider, intent.id); result.closed += 1; }
    catch (error) {
      result.failed += 1;
      console.error(`Could not close card checkout ${intent.id}`, error instanceof Error ? error.message : 'unknown error');
    }
  }

  const refunds = await prisma.paymentRefund.findMany({
    where: {
      ...scope, status: 'PENDING', updatedAt: { lt: retryBefore }, paymentIntentId: { not: null },
    },
    include: { paymentIntent: true, business: { select: { paymentAccount: true } } }, orderBy: { updatedAt: 'asc' }, take,
  });
  for (const refund of refunds) {
    if (outOfTime()) return result;
    const claimed = await prisma.paymentRefund.updateMany({
      where: { id: refund.id, status: 'PENDING', updatedAt: refund.updatedAt }, data: { updatedAt: new Date() },
    });
    if (!claimed.count) continue;
    // Stripe only answers for the account the payment was made on, while the
    // club still has it connected. Once it is disconnected or replaced, Stripe
    // refuses every question, and a refusal says nothing about the refund: a
    // pending one was sent, and may have gone through. So Stripe is not asked,
    // and the refund is closed as unknown without giving anything back.
    const account = refund.business.paymentAccount;
    const reachable = account && !account.deauthorizedAt && account.providerAccountId === refund.paymentIntent!.providerAccountReference;
    try {
      if (reachable) await executePreparedRefund(resumableRefund(refund, refund.paymentIntent!), provider);
      else await closeUnknownRefund(refund.id);
      result.refunds += 1;
    }
    catch (error) {
      result.failed += 1;
      console.error(`Could not finish refund ${refund.id}`, error instanceof Error ? error.message : 'unknown error');
    }
  }
  return result;
}
