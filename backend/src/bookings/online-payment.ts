import type { Business } from '@prisma/client';
import { config } from '../config.js';
import { liveCheckoutBlockReasons, merchantMissingFields } from '../payments/compliance.js';
import type { Db } from './availability.js';

/** Stripe refuses anything smaller. */
const SMALLEST_CARD_PAYMENT = 50;

/** Whether a player can be offered "pay by card" for this price right now. The
 * checkout decides again; this only keeps people from a dead end. */
export async function takesCards(db: Db, club: Business, price: number) {
  if (price < SMALLEST_CARD_PAYMENT || config.payments.mode !== 'stripe' || liveCheckoutBlockReasons().length || merchantMissingFields(club).length) return false;
  const account = await db.businessPaymentAccount.findUnique({ where: { businessId: club.id } });
  return Boolean(account?.chargesEnabled && !account.checkoutDisabledAt && !account.deauthorizedAt && account.settlementCurrency === club.currency);
}
