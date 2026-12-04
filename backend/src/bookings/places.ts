import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * The booking slice owns this file. The money slice calls this when Stripe says
 * an order for a place was paid, holding lockOrder().
 * CONFIRMED: the place is now booked. GONE: it was cancelled or released first,
 * so the caller must refund the card in full.
 */
export async function confirmPaidPlace(_tx: Tx, _placeId: string): Promise<'CONFIRMED' | 'GONE'> {
  throw new Error('confirmPaidPlace is not implemented yet');
}
