import type { Prisma } from '@prisma/client';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockOrder } from '../locks.js';
import { DUPLICATE_PAYMENT, dealStoodAt, deliverOrder, saleChange } from '../money/orders.js';
import { formatMoney } from '../money/format.js';
import { notify, teamWith } from '../notify.js';
import type { PaymentProvider, ProviderPaymentIntent } from './provider.js';
import { issuePaymentReceipt } from './receipts.js';
import { AUTOMATIC_REFUND, executePreparedRefund, resumableRefund, type RefundPreparation } from './refunds.js';
import { paymentRuntime } from './runtime.js';
import type { StripeWebhookEvent } from './webhooks.js';

type Tx = Prisma.TransactionClient;

/** Stripe's payment and Courtly's record disagree. A person has to look. */
const mismatch = () => new HttpError(409, 'The Stripe payment does not match the checkout it belongs to. Check it in Stripe before retrying.');

export function providerIntentFromWebhook(event: StripeWebhookEvent): ProviderPaymentIntent | null {
  if (!event.type.startsWith('payment_intent.')) return null;
  const object = event.dataObject;
  if (typeof object.id !== 'string' || typeof object.status !== 'string'
    || typeof object.amount !== 'number' || !Number.isSafeInteger(object.amount) || typeof object.currency !== 'string') {
    throw new HttpError(400, 'Stripe payment intent event is malformed');
  }
  const state = event.type === 'payment_intent.succeeded' ? 'SUCCEEDED'
    : event.type === 'payment_intent.payment_failed' ? 'FAILED'
      : event.type === 'payment_intent.canceled' ? 'CANCELLED' : null;
  if (!state) return null;
  const lastError = object.last_payment_error && typeof object.last_payment_error === 'object'
    ? object.last_payment_error as Record<string, unknown> : {};
  return {
    id: object.id, state, providerStatus: object.status, amount: object.amount, currency: object.currency.toUpperCase(), clientSecret: null,
    latestChargeId: typeof object.latest_charge === 'string' ? object.latest_charge : null,
    failureCode: typeof lastError.code === 'string' ? lastError.code : null,
    // The event carries the charge only by its id. Stripe makes this event at
    // the moment the payment succeeds and signs that time, however late it is delivered.
    paidAt: state === 'SUCCEEDED' ? event.createdAt : null,
  };
}

/** Take the order's lock, then read: every decision below is about rows nobody
 * else is changing. */
async function lockedIntent(tx: Tx, intentId: string, provider: ProviderPaymentIntent) {
  const { orderId } = await tx.paymentIntent.findUniqueOrThrow({ where: { id: intentId }, select: { orderId: true } });
  await lockOrder(tx, orderId);
  const intent = await tx.paymentIntent.findUniqueOrThrow({ where: { id: intentId }, include: { order: true, business: true } });
  if (intent.providerReference !== provider.id || intent.amount !== provider.amount || intent.currency !== provider.currency) throw mismatch();
  return intent;
}

/**
 * The money has arrived. Deliver the order once, or record a full refund in the
 * same transaction when it can no longer be delivered. Delivering and refunding
 * are never both possible, however often or late Stripe reports the success.
 */
async function applySuccess(tx: Tx, intentId: string, provider: ProviderPaymentIntent, eventAt: Date): Promise<RefundPreparation | null> {
  const intent = await lockedIntent(tx, intentId, provider);
  if (intent.status === 'SUCCEEDED' || intent.status === 'REFUNDED') return null;
  // Nothing at Stripe comes after a success, so it is applied whatever was
  // recorded before it and whatever the clocks say: the money has been taken.
  // A locally closed attempt that Stripe still reports as paid gets the same
  // treatment as an open one: deliver it if it can be delivered, or refund it.
  const { order } = intent;
  const alreadyPaid = order.status === 'PAID' || order.status === 'REFUNDED' || (order.status === 'CANCELLED' && order.placeId !== null
    && await tx.order.count({ where: { placeId: order.placeId, status: { in: ['PENDING', 'PAID'] } } }) > 0);
  // An open purchase never keeps an old deal: money for a package or membership
  // the club has since changed or stopped selling goes back, also when nobody
  // had closed the order yet. Except money Stripe took while that deal still
  // stood and only the news was late: that is honoured on the terms it was sold,
  // also when the page has closed the order in the meantime. Stripe's own
  // payment time decides, and without one the money goes back.
  const changed = alreadyPaid || !['PENDING', 'CANCELLED'].includes(order.status) ? null : await saleChange(tx, order);
  const honoured = changed !== null && provider.paidAt !== null && await dealStoodAt(tx, order, provider.paidAt);
  const closed = order.status === 'CANCELLED' && !honoured;
  const refundReason = alreadyPaid ? 'another payment already covers it'
    : intent.business.status !== 'LIVE' ? 'the club is no longer taking bookings'
      : closed ? order.kind === 'PLACE' ? 'the place was released before the payment arrived' : 'the purchase was closed before the payment arrived'
        : changed === 'PRICE_CHANGED' && !honoured ? 'the club changed its price before the payment arrived'
          : changed === 'NO_LONGER_ON_SALE' && !honoured ? 'the club stopped selling it before the payment arrived'
            : await deliverOrder(tx, order, eventAt) === 'GONE'
              ? order.kind === 'PLACE' ? 'the place was released before the payment arrived' : 'the purchase was closed before the payment arrived'
              : null;
  const paid = await tx.paymentIntent.update({ where: { id: intent.id }, data: {
    status: 'SUCCEEDED', confirmedAt: eventAt, failedAt: null, failureCode: alreadyPaid ? DUPLICATE_PAYMENT : null,
    lastProviderEventAt: eventAt, providerChargeReference: provider.latestChargeId,
  } });
  // An order that is refunded at once is still shown as paid first: the money
  // did arrive, and the club's sales should show it arriving and leaving.
  if (!alreadyPaid) {
    const settled = await tx.order.update({ where: { id: order.id }, data: { status: 'PAID', paidAt: eventAt } });
    await issuePaymentReceipt(tx, { intent: paid, order: settled, issuedAt: eventAt, email: !refundReason });
  }
  if (!refundReason) return null;

  const refund = await tx.paymentRefund.create({ data: {
    businessId: intent.businessId, orderId: order.id, paymentIntentId: intent.id, amount: intent.amount, reason: `${AUTOMATIC_REFUND} ${refundReason}.`,
  } });
  const amount = formatMoney(intent.amount, intent.currency);
  await notify(tx, [intent.userId], {
    type: 'PAYMENT_REFUNDED', businessId: intent.businessId, title: `Your ${amount} is being refunded`,
    body: `Your payment for ${order.description} at ${intent.business.name} could not be used because ${refundReason}. All of it goes back to how you paid. Banks can take up to 10 days to show it.`,
    href: `/orders/${order.id}`, email: { key: `auto-refund:${refund.id}`, actionLabel: 'See the payment', essential: true },
  });
  await notify(tx, await teamWith(tx, intent.businessId, 'MONEY', intent.userId), {
    type: 'PAYMENT_REFUNDED', businessId: intent.businessId, title: 'An online payment was refunded automatically',
    body: `${amount} for ${order.description} could not be used because ${refundReason}. Courtly asked Stripe to return all of it.`,
    href: `/manage/${intent.business.slug}/orders`, email: null,
  });
  return resumableRefund(refund, paid);
}

export async function applyProviderPaymentIntent(
  intentId: string, provider: ProviderPaymentIntent, eventAt = new Date(), refundProvider: PaymentProvider = paymentRuntime.provider,
) {
  if (provider.state === 'SUCCEEDED') {
    const refund = await retryingTransaction(tx => applySuccess(tx, intentId, provider, eventAt));
    if (refund && refundProvider.enabled) {
      // The refund is already durable. A provider problem leaves it for the
      // sweep, so it must not undo or repeat the delivery decision.
      try { await executePreparedRefund(refund, refundProvider); }
      catch { console.error(`Automatic refund ${refund.refundId} did not complete; the sweep will follow it up`); }
    }
    return;
  }
  await retryingTransaction(async tx => {
    const intent = await lockedIntent(tx, intentId, provider);
    if (!['REQUIRES_CONFIRMATION', 'FAILED'].includes(intent.status) || provider.state === 'PROCESSING') return;
    // Stripe keeps an attempt usable after a failed card, so FAILED can reopen.
    if (provider.state === intent.status || (provider.state === 'REQUIRES_CONFIRMATION' && intent.status !== 'FAILED')) return;
    await tx.paymentIntent.update({ where: { id: intent.id }, data: {
      status: provider.state, failureCode: provider.state === 'REQUIRES_CONFIRMATION' ? null : provider.failureCode,
      failedAt: provider.state === 'FAILED' ? eventAt : null, lastProviderEventAt: eventAt,
      ...(provider.latestChargeId ? { providerChargeReference: provider.latestChargeId } : {}),
    } });
  });
}
