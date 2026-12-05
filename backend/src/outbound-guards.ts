import type { PlaceStatus, PrismaClient } from '@prisma/client';

/**
 * Rules for all mail except security messages and invitations. They run when a
 * message is queued and again just before it is sent, because a retry can leave
 * hours later, after the facts it describes have changed.
 */
export type DeliveryGuard = {
  category: 'TRANSACTIONAL' | 'REMINDER';
  actionNeeded: boolean;
  /** News about the person's own booking or money. Sent even to an address they
   * have not verified; everything else needs a verified one. */
  essential: boolean;
  /** Drop the message unless this place (or any of `placeIds`) still has this
   * status and start time, or, with `bookingId`, the booking still runs then. */
  onlyWhile?: { placeId: string; placeIds?: string[]; status: PlaceStatus[]; startAt?: string } | { bookingId: string; startAt: string; coachUserId?: string };
};

type Preference = { emailTransactionalEnabled?: boolean; emailReminderEnabled?: boolean; emailActionNeededEnabled?: boolean } | null | undefined;

export function preferenceAllows(preference: Preference, message: Pick<DeliveryGuard, 'category' | 'actionNeeded'>) {
  if (message.category === 'REMINDER') return preference?.emailReminderEnabled !== false;
  return message.actionNeeded ? preference?.emailActionNeededEnabled !== false : preference?.emailTransactionalEnabled !== false;
}

export function deliveryGuardFrom(payload: Record<string, unknown>): DeliveryGuard | null {
  const guard = payload.guard;
  return guard && typeof guard === 'object' && !Array.isArray(guard) ? guard as DeliveryGuard : null;
}

export type GuardDb = Pick<PrismaClient, 'user' | 'notificationPreference' | 'place' | 'booking'>;

/** Returns the reason to suppress a queued message, or null when it may go. */
export async function suppressionFor(
  db: GuardDb, delivery: { recipientEmail: string; recipientUserId?: string | null }, guard: DeliveryGuard,
): Promise<string | null> {
  if (!delivery.recipientUserId) return 'RECIPIENT_UNAVAILABLE';
  const user = await db.user.findUnique({ where: { id: delivery.recipientUserId }, include: { notificationPreference: true } });
  if (!user || user.email !== delivery.recipientEmail || (!guard.essential && !user.emailVerifiedAt)) return 'RECIPIENT_UNAVAILABLE';
  if (user.notificationPreference?.emailSuppressedAt) return 'HARD_SUPPRESSION';
  if (!preferenceAllows(user.notificationPreference, guard)) return 'USER_PREFERENCE';
  if (!guard.onlyWhile) return null;
  if ('bookingId' in guard.onlyWhile) {
    const { bookingId, startAt, coachUserId } = guard.onlyWhile;
    // With `coachUserId`, only while that person still coaches it.
    const booking = await db.booking.findFirst({ where: { id: bookingId, status: 'ACTIVE', startAt: new Date(startAt), ...(coachUserId ? { coachUserId } : {}) }, select: { id: true } });
    return booking ? null : 'NO_LONGER_RELEVANT';
  }
  const { placeId, placeIds, status, startAt } = guard.onlyWhile;
  const place = await db.place.findFirst({
    where: { id: { in: placeIds ?? [placeId] }, status: { in: status }, ...(startAt ? { booking: { startAt: new Date(startAt) } } : {}) }, select: { id: true },
  });
  return place ? null : 'NO_LONGER_RELEVANT';
}
