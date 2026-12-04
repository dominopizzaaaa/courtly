import { config } from '../config.js';
import { prisma } from '../db.js';
import { CHECKOUT_LIFETIME_MS, closeCheckoutAttempt } from './checkout.js';
import type { PaymentProvider } from './provider.js';
import { configuredProvider, executePreparedRefund, resumableRefund } from './refunds.js';

const RETRY_AFTER_MS = 5 * 60_000;

/**
 * Close card checkouts that must no longer be payable and finish refunds that
 * a provider problem interrupted.
 *
 * Cancellation code never calls Stripe. This pass finds its result instead, so
 * every way of cancelling a class, now or later, is covered by one rule. If a
 * student pays in the gap, fulfilment refunds them automatically.
 */
export async function sweepStripePayments(
  provider: PaymentProvider = configuredProvider(),
  options: { now?: Date; limit?: number; businessIds?: string[] } = {},
) {
  if (!provider.enabled) return { closed: 0, refunds: 0, failed: 0 };
  const now = options.now ?? new Date();
  const take = options.limit ?? 25;
  const retryBefore = new Date(now.getTime() - RETRY_AFTER_MS);
  const scope = options.businessIds ? { businessId: { in: options.businessIds } } : {};
  const result = { closed: 0, refunds: 0, failed: 0 };

  const stale = await prisma.paymentIntent.findMany({
    where: {
      ...scope, provider: 'STRIPE', status: { in: ['REQUIRES_CONFIRMATION', 'FAILED'] },
      AND: [
        { OR: [{ closeAttemptedAt: null }, { closeAttemptedAt: { lt: retryBefore } }] },
        { OR: [
          { expiresAt: { lte: now } },
          { expiresAt: null, createdAt: { lte: new Date(now.getTime() - CHECKOUT_LIFETIME_MS) } },
          { participant: { OR: [
            { cancelledAt: { not: null } }, { paid: true }, { packageId: { not: null } }, { booking: { status: 'CANCELLED' } },
          ] } },
          { packageOffer: { active: false } },
          { business: { paymentAccount: { OR: [{ checkoutDisabledAt: { not: null } }, { deauthorizedAt: { not: null } }] } } },
        ] },
      ],
    },
    orderBy: [{ closeAttemptedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
    take, select: { id: true, closeAttemptedAt: true },
  });
  for (const intent of stale) {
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
      ...scope, status: 'PENDING', updatedAt: { lt: retryBefore }, paymentIntent: { provider: 'STRIPE' },
      business: { paymentAccount: { deauthorizedAt: null } },
    },
    include: { paymentIntent: true }, orderBy: { updatedAt: 'asc' }, take,
  });
  for (const refund of refunds) {
    const claimed = await prisma.paymentRefund.updateMany({
      where: { id: refund.id, status: 'PENDING', updatedAt: refund.updatedAt }, data: { updatedAt: new Date() },
    });
    if (!claimed.count) continue;
    try { await executePreparedRefund(resumableRefund(refund, refund.paymentIntent), provider); result.refunds += 1; }
    catch (error) {
      result.failed += 1;
      console.error(`Could not finish refund ${refund.id}`, error instanceof Error ? error.message : 'unknown error');
    }
  }
  return result;
}

export function startStripePaymentWorker(intervalMs = 60_000): () => void {
  if (config.payments.mode !== 'stripe') return () => undefined;
  let running = false;
  let stopped = false;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try { await sweepStripePayments(); }
    catch (error) { console.error('Stripe payment sweep failed', error); }
    finally { running = false; }
  };
  const timer = setInterval(() => { void tick(); }, intervalMs);
  timer.unref();
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}
