import { config } from '../config.js';
import { HttpError } from '../http.js';
import { disabledPaymentProvider, PaymentProviderError, type ConnectProvider, type PaymentProvider } from './provider.js';
import { StripePaymentProvider } from './stripe.js';

export type PaymentRuntime = {
  mode: 'disabled' | 'stripe';
  publishableKey: string;
  webhookSecret: string;
  /** Signing secret of an optional second endpoint for the same URL. */
  connectWebhookSecret: string;
  provider: PaymentProvider;
  connect: ConnectProvider | null;
};

function configured(): PaymentRuntime {
  const { mode, publishableKey, webhookSecret, connectWebhookSecret, secretKey } = config.payments;
  const stripe = mode === 'stripe' ? new StripePaymentProvider({ enabled: true, secretKey }) : null;
  return { mode, publishableKey, webhookSecret, connectWebhookSecret, provider: stripe ?? disabledPaymentProvider, connect: stripe };
}

/** How this process reaches Stripe. Tests replace its fields with a stand-in. */
export const paymentRuntime: PaymentRuntime = configured();

/** A sentence for the person, keeping Stripe's own words out of the answer. */
export function providerHttpError(error: unknown, action = 'this request') {
  if (!(error instanceof PaymentProviderError)) return error;
  const status = error.code === 'PAYMENT_PROVIDER_DISABLED' ? 503 : error.status && error.status >= 400 && error.status < 500 ? 400 : 502;
  return new HttpError(status, error.transient
    ? 'Stripe isn’t answering right now. Please try again in a minute.'
    : `Stripe could not complete ${action}.`, { code: error.code });
}
