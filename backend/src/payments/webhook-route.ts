import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { applyConnectedAccount, markAccountDeauthorized, syncConnectedAccount } from './connect.js';
import { applyProviderPaymentIntent, providerIntentFromWebhook } from './fulfillment.js';
import { PaymentProviderError, type ConnectProvider } from './provider.js';
import { applyProviderRefundWebhook, providerRefundFromWebhook } from './refunds.js';
import { applyProviderRiskCaseWebhook, providerRiskCaseFromWebhook } from './risk.js';
import { paymentRuntime, providerHttpError, type PaymentRuntime } from './runtime.js';
import { connectedAccountFromStripe } from './stripe.js';
import { assertStripeEventMode, constructStripeWebhookEvent, paymentProviderEventRecord, type StripeWebhookEvent } from './webhooks.js';

/** Stripe's events: verified, stored once, then applied once. */

export function webhookClaimBlockReason(
  event: { availableAt: Date; leasedUntil: Date | null }, now = new Date(),
): 'BACKOFF' | 'LEASED' | null {
  if (event.availableAt > now) return 'BACKOFF';
  if (event.leasedUntil && event.leasedUntil >= now) return 'LEASED';
  return null;
}

/** The newest reading wins, so ask Stripe rather than trust a delivery that
 * may be hours old. Without a provider the signed snapshot is used. */
async function updateConnectedAccount(event: StripeWebhookEvent, connect?: ConnectProvider | null) {
  if (event.type === 'account.application.deauthorized') {
    if (event.account) await markAccountDeauthorized(event.account, event.createdAt ?? new Date());
    return;
  }
  if (event.type !== 'account.updated') return;
  if (typeof event.dataObject.id !== 'string') throw new HttpError(400, 'Stripe account event is malformed');
  const known = await prisma.businessPaymentAccount.findUnique({
    where: { providerAccountId: event.dataObject.id }, select: { deauthorizedAt: true },
  });
  if (!known || known.deauthorizedAt) return;
  if (connect?.enabled) await syncConnectedAccount(connect, event.dataObject.id);
  else await applyConnectedAccount(connectedAccountFromStripe(event.dataObject), event.createdAt ?? new Date());
}

export async function processStripeWebhookEvent(
  event: StripeWebhookEvent, providers: Partial<Pick<PaymentRuntime, 'provider' | 'connect'>> = {},
) {
  const providerRefund = providerRefundFromWebhook(event);
  if (providerRefund) {
    await applyProviderRefundWebhook(event, providerRefund);
    return;
  }
  const providerIntent = providerIntentFromWebhook(event);
  if (providerIntent) {
    const localId = typeof event.dataObject.metadata === 'object' && event.dataObject.metadata
      ? (event.dataObject.metadata as Record<string, unknown>).courtlyPaymentIntentId : undefined;
    const providerReference = event.dataObject.id as string;
    const intent = typeof localId === 'string'
      ? await prisma.paymentIntent.findFirst({ where: {
        id: localId, providerAccountReference: event.account,
        OR: [{ providerReference }, { providerReference: null }],
      } })
      : await prisma.paymentIntent.findFirst({ where: {
        providerAccountReference: event.account, providerReference,
      } });
    if (!intent) {
      // A club may use its own Stripe account for sales outside Courtly, and
      // an account Courtly does not hold belongs to another deployment. Failing
      // those would make Stripe retry for days and then disable the endpoint.
      const ours = typeof localId === 'string' && await prisma.businessPaymentAccount.count({
        where: { providerAccountId: event.account },
      }) > 0;
      if (!ours) return;
      throw new HttpError(404, 'Webhook payment intent is not known');
    }
    if (intent.providerReference === null) {
      await prisma.paymentIntent.updateMany({
        where: { id: intent.id, providerReference: null }, data: { providerReference },
      });
    }
    await applyProviderPaymentIntent(intent.id, providerIntent, event.createdAt ?? new Date(), providers.provider);
    return;
  }
  const providerRiskCase = providerRiskCaseFromWebhook(event);
  if (providerRiskCase) {
    await applyProviderRiskCaseWebhook(event, providerRiskCase);
    return;
  }
  await updateConnectedAccount(event, providers.connect);
}

/** Every Stripe endpoint signs with its own secret; accept any configured one. */
function constructSignedEvent(rawBody: Buffer, signatureHeader: string | undefined, secrets: Array<string | undefined>) {
  const configured = secrets.filter((secret): secret is string => Boolean(secret));
  for (const [index, webhookSecret] of configured.entries()) {
    try { return constructStripeWebhookEvent({ rawBody, signatureHeader, webhookSecret }); } catch (error) {
      const wrongSecret = error instanceof PaymentProviderError && error.code === 'WEBHOOK_SIGNATURE_INVALID';
      if (!wrongSecret || index === configured.length - 1) throw error;
    }
  }
  throw new PaymentProviderError('WEBHOOK_SIGNATURE_INVALID', { status: 400 });
}

export function createStripeWebhookHandler(runtime: PaymentRuntime = paymentRuntime): RequestHandler {
  return asyncRoute(async (req, res) => {
    if (runtime.mode !== 'stripe' || !runtime.webhookSecret) {
      throw new HttpError(503, 'Stripe webhooks are not configured');
    }
    if (!Buffer.isBuffer(req.body)) throw new HttpError(415, 'Stripe webhook requires a raw request body');
    let event: StripeWebhookEvent;
    try {
      event = constructSignedEvent(
        req.body, req.get('stripe-signature'), [runtime.webhookSecret, runtime.connectWebhookSecret],
      );
      assertStripeEventMode(event, runtime.publishableKey);
    } catch (error) { throw providerHttpError(error); }

    const account = event.account ? await prisma.businessPaymentAccount.findUnique({
      where: { providerAccountId: event.account }, select: { businessId: true },
    }) : null;
    const record = paymentProviderEventRecord(event, account?.businessId ?? null);
    const identity = {
      provider: record.provider, providerAccountReference: record.providerAccountReference,
      providerEventId: record.providerEventId,
    };
    const existing = await prisma.paymentProviderEvent.findUnique({
      where: { provider_providerAccountReference_providerEventId: identity },
    });
    if (existing?.payloadHash !== undefined && existing.payloadHash !== record.payloadHash) {
      throw new HttpError(409, 'Webhook event identifier was reused with different content');
    }
    const inbox = existing ?? await prisma.paymentProviderEvent.upsert({
      where: { provider_providerAccountReference_providerEventId: identity },
      create: record, update: {},
    });
    if (inbox.payloadHash !== record.payloadHash) {
      throw new HttpError(409, 'Webhook event identifier was reused with different content');
    }
    if (!inbox.processedAt) {
      const now = new Date();
      const blocked = webhookClaimBlockReason(inbox, now);
      if (blocked === 'BACKOFF') {
        throw new HttpError(503, 'Webhook processing is backing off and must be retried');
      }
      if (blocked === 'LEASED') {
        throw new HttpError(503, 'Webhook processing is already in progress; retry later');
      }
      const leaseToken = randomUUID();
      const claimed = await prisma.paymentProviderEvent.updateMany({
        where: {
          id: inbox.id, processedAt: null, availableAt: { lte: now },
          OR: [{ leasedUntil: null }, { leasedUntil: { lt: now } }],
        },
        data: { leaseToken, leasedUntil: new Date(Date.now() + 30_000) },
      });
      if (!claimed.count) {
        throw new HttpError(503, 'Webhook processing state changed; retry later');
      }
      try {
        await processStripeWebhookEvent(event, runtime);
        await prisma.paymentProviderEvent.updateMany({ where: { id: inbox.id, leaseToken }, data: {
          processedAt: new Date(), attempts: { increment: 1 }, lastErrorCode: null,
          leaseToken: null, leasedUntil: null,
        } });
      } catch (error) {
        const code = error instanceof HttpError ? `HTTP_${error.status}` : 'PROCESSING_FAILED';
        await prisma.paymentProviderEvent.updateMany({ where: { id: inbox.id, leaseToken }, data: {
          attempts: { increment: 1 }, lastErrorCode: code, availableAt: new Date(Date.now() + 60_000),
          leaseToken: null, leasedUntil: null,
        } });
        throw error;
      }
    }
    res.json({ received: true });
  });
}

export const stripeWebhookHandler = createStripeWebhookHandler();
