import type { Business, BusinessPaymentAccount } from '@prisma/client';
import { config } from '../config.js';
import { liveCheckoutBlockReasons, merchantMissingFields } from '../payments/compliance.js';

// TEMP until connect.ts is ported
const acceptsOnlinePayments = (account: BusinessPaymentAccount | null, currency: string) => Boolean(account && account.provider === 'STRIPE' && account.chargesEnabled
  && !account.checkoutDisabledAt && !account.deauthorizedAt && account.settlementCurrency === currency);

/** Whether a player at this club can pay by card or PayNow right now: Courtly's
 * own gates, the club's connected account and its business details. */
export const takesOnlinePayment = (club: Business & { paymentAccount: BusinessPaymentAccount | null }) =>
  config.payments.mode === 'stripe' && !liveCheckoutBlockReasons().length
  && acceptsOnlinePayments(club.paymentAccount, club.currency) && !merchantMissingFields(club).length;
