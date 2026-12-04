import type { Business } from '@prisma/client';
import { onlinePaymentAvailable } from '../payments/connect.js';
import type { Db } from './availability.js';

/** Stripe refuses anything smaller. */
const SMALLEST_CARD_PAYMENT = 50;

/** Whether a player can be offered "pay by card" for this price right now. The
 * checkout decides again; this only keeps people from a dead end. */
export async function takesCards(db: Db, club: Business, price: number) {
  if (price < SMALLEST_CARD_PAYMENT) return false;
  return onlinePaymentAvailable({ ...club, paymentAccount: await db.businessPaymentAccount.findUnique({ where: { businessId: club.id } }) });
}
