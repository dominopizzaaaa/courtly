import { createHash } from 'node:crypto';
import type { Order, PaymentIntent, Prisma } from '@prisma/client';
import { clubDate, type ClubClock } from '../club-time.js';
import type { Receipt } from '../contract.js';
import { config } from '../config.js';
import { refundPending } from '../money/orders.js';
import { formatMoney } from '../money/format.js';
import { queueOutboundEmail } from '../outbound-events.js';
import type { AcceptedReview } from './compliance.js';

type Tx = Prisma.TransactionClient;

/** Dated on the club's own calendar, like everything else on the receipt. */
export function paymentReceiptNumber(paymentIntentId: string, issuedAt: Date, club: ClubClock) {
  const date = clubDate(club, issuedAt).replaceAll('-', '');
  const identity = createHash('sha256').update(`courtly-payment-receipt-v1:${paymentIntentId}`).digest('hex').slice(0, 20).toUpperCase();
  return `RCT-${date}-${identity}`;
}

/** One immutable receipt per paid card order, copied from what the buyer
 * accepted and issued in the same transaction that records the payment. */
export async function issuePaymentReceipt(tx: Tx, input: { intent: PaymentIntent; order: Order; issuedAt: Date; email: boolean }) {
  const { intent, issuedAt } = input;
  const { review } = intent.checkoutSnapshot as unknown as { review: AcceptedReview };
  const club = await tx.business.findUniqueOrThrow({ where: { id: intent.businessId }, select: { timezone: true } });
  const receipt = await tx.paymentReceipt.create({ data: {
    receiptNumber: paymentReceiptNumber(intent.id, issuedAt, club), userId: intent.userId, businessId: intent.businessId, orderId: intent.orderId,
    paymentIntentId: intent.id, amount: intent.amount, currency: intent.currency, paymentProvider: intent.provider, checkoutReviewHash: review.reviewHash,
    merchantSnapshot: review.merchant, purchaserSnapshot: review.purchaser, itemSnapshot: review.item, platformSnapshot: review.platform,
    cancellationSnapshot: review.cancellation, policiesSnapshot: review.policies, issuedAt,
  } });
  if (input.email && config.email.enabled) await queueOutboundEmail(tx, {
    eventType: 'PAYMENT_RECEIPT', dedupeKey: `payment-receipt:${receipt.id}`,
    recipientEmail: review.purchaser.email, recipientName: review.purchaser.name, recipientUserId: intent.userId, businessId: intent.businessId,
    title: `Receipt for ${review.item.name}`,
    message: `${review.merchant.name} received your payment of ${formatMoney(review.amount, review.currency)} for ${review.item.name}. Your receipt number is ${receipt.receiptNumber}. This is a payment receipt, not a tax invoice.`,
    actionUrl: `${config.publicAppOrigin}/orders/${encodeURIComponent(intent.orderId)}/receipt`, actionLabel: 'See your receipt',
  });
  return receipt;
}

export async function receiptJson(tx: Tx, where: { id: string; userId: string }): Promise<Receipt | null> {
  const row = await tx.paymentReceipt.findFirst({ where, include: { order: true, business: { select: { slug: true, name: true, timezone: true } } } });
  if (!row) return null;
  const merchant = row.merchantSnapshot as unknown as AcceptedReview['merchant'];
  return {
    id: row.id, number: row.receiptNumber, issuedAt: row.issuedAt.toISOString(), orderId: row.orderId, amount: row.amount, currency: row.currency,
    club: row.business,
    merchant: {
      name: merchant.name, legalName: merchant.legalName, registrationNumber: merchant.registrationNumber, supportEmail: merchant.supportEmail,
      supportAddress: merchant.supportAddress, gstRegistrationNumber: merchant.gstRegistrationNumber, pricesIncludeGst: merchant.pricesIncludeGst,
    },
    purchaser: row.purchaserSnapshot as Receipt['purchaser'], item: row.itemSnapshot as Receipt['item'], cancellation: row.cancellationSnapshot as Receipt['cancellation'],
    refundedAmount: row.order.refundedAmount, refundPending: await refundPending(tx, row.orderId),
  };
}
