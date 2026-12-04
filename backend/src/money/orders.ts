import type { Order, Place, Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Purchases. The money slice owns this file; the signatures below are what the
 * booking engine relies on, so change them only together with it.
 */

/** An unpaid card place needs a PENDING order the player can pay. Called inside
 * the booking transaction. `description` is what the receipt will say. */
export async function openPlaceOrder(_tx: Tx, _place: Place, _description: string): Promise<Order> {
  throw new Error('openPlaceOrder is not implemented yet');
}

/** An admin took money for this place at the counter: a PAID COUNTER order. */
export async function recordCounterPlaceOrder(_tx: Tx, _place: Place, _description: string, _actorId: string): Promise<Order> {
  throw new Error('recordCounterPlaceOrder is not implemented yet');
}

/** The place was cancelled before it was paid. The Stripe sweep closes any open
 * payment attempt afterwards; never call Stripe here. */
export async function cancelUnpaidPlaceOrder(_tx: Tx, _placeId: string): Promise<void> {
  throw new Error('cancelUnpaidPlaceOrder is not implemented yet');
}
