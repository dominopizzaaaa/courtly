/**
 * Rules for optional mail: everything except security messages and receipts.
 * They run when a message is queued and again just before it is sent, because
 * a retry can leave hours later, after the facts it describes have changed.
 */
export type DeliveryCategory = 'TRANSACTIONAL' | 'REMINDER';

/** Non-secret context stored in an outbox payload for the pre-send check. */
export type DeliveryGuard = {
  /** ACCOUNT is a student or guardian; the others must still work at the club. */
  audience: 'ACCOUNT' | 'COACH' | 'CLUB';
  category: DeliveryCategory;
  actionNeeded: boolean;
  /**
   * What must still be true of the booking. LIVE: not cancelled. UPCOMING: also
   * confirmed (or waiting only for a venue) and not started. AWAITING_COACH and
   * RESCHEDULE_OPEN: the question the message asks is still unanswered.
   */
  state?: 'LIVE' | 'UPCOMING' | 'AWAITING_COACH' | 'RESCHEDULE_OPEN';
  /** The booking's start when the message was written; a move supersedes it. */
  startAt?: string;
  proposedStartAt?: string;
};

export const optionalEmailRecipientSelect = {
  id: true, name: true, email: true, emailVerifiedAt: true, accountStatus: true, accountControl: true, passwordHash: true,
} as const;

export type OptionalEmailRecipient = {
  id: string; name: string; email: string | null; emailVerifiedAt: Date | null;
  accountStatus: string; accountControl: string; passwordHash: string | null;
};

/**
 * Optional mail goes only to an address its owner has proved, on an account
 * that can still sign in. A managed child has no address and never qualifies.
 */
export function canReceiveOptionalEmail(
  user: OptionalEmailRecipient | null | undefined,
): user is OptionalEmailRecipient & { email: string } {
  return !!user?.email && !!user.emailVerifiedAt && !!user.passwordHash
    && user.accountStatus === 'ACTIVE' && user.accountControl === 'SELF';
}

type Preference = {
  emailTransactionalEnabled?: boolean; emailReminderEnabled?: boolean;
  emailActionNeededEnabled?: boolean; emailSuppressedAt?: Date | null;
} | null | undefined;

export function preferenceAllows(preference: Preference, message: { category: DeliveryCategory; actionNeeded: boolean }) {
  if (message.category === 'REMINDER') return preference?.emailReminderEnabled !== false;
  return message.actionNeeded
    ? preference?.emailActionNeededEnabled !== false
    : preference?.emailTransactionalEnabled !== false;
}

type GuardedDelivery = {
  recipientEmail: string; recipientUserId?: string | null; businessId?: string | null; bookingId?: string | null;
};

export type GuardDb = {
  user?: { findUnique(args: unknown): Promise<unknown> };
  notificationPreference?: { findUnique(args: unknown): Promise<unknown> };
  membership?: { findFirst(args: unknown): Promise<unknown> };
  booking?: { findFirst(args: unknown): Promise<unknown> };
};

export function deliveryGuardFrom(payload: Record<string, unknown>): DeliveryGuard | null {
  const guard = payload.guard;
  return guard && typeof guard === 'object' && !Array.isArray(guard) ? guard as DeliveryGuard : null;
}

/** Returns the reason to suppress a queued message, or null when it may go. */
export async function suppressionFor(
  db: GuardDb, delivery: GuardedDelivery, guard: DeliveryGuard, now: Date,
): Promise<string | null> {
  const userId = delivery.recipientUserId;
  if (!userId || !db.user || !db.notificationPreference || !db.membership || !db.booking) return 'RECIPIENT_UNAVAILABLE';
  const user = await db.user.findUnique({
    where: { id: userId }, select: optionalEmailRecipientSelect,
  }) as OptionalEmailRecipient | null;
  if (!canReceiveOptionalEmail(user) || user.email.trim().toLowerCase() !== delivery.recipientEmail) {
    return 'RECIPIENT_UNAVAILABLE';
  }
  const preference = await db.notificationPreference.findUnique({ where: { userId } }) as Preference;
  if (preference?.emailSuppressedAt) return 'HARD_SUPPRESSION';
  if (!preferenceAllows(preference, guard)) return 'USER_PREFERENCE';

  if (guard.audience !== 'ACCOUNT') {
    const membership = await db.membership.findFirst({
      where: {
        userId, businessId: delivery.businessId ?? '__none__', active: true,
        business: { kind: 'CLUB', legacyReadOnly: false },
        ...(guard.audience === 'COACH' ? { instructor: { active: true } } : { user: { accountType: 'CLUB' } }),
      },
      select: { id: true },
    });
    if (!membership) return 'RECIPIENT_NO_LONGER_AT_CLUB';
  }

  if (!guard.state) return null;
  const booking = await db.booking.findFirst({
    where: {
      id: delivery.bookingId ?? '__none__',
      status: { not: 'CANCELLED' },
      ...(guard.startAt ? { startAt: new Date(guard.startAt) } : {}),
      ...(guard.audience === 'ACCOUNT'
        ? { participants: { some: { cancelledAt: null, student: { userId } } } } : {}),
      ...(guard.audience === 'COACH' ? { instructor: { membership: { userId } } } : {}),
      ...(guard.state === 'UPCOMING' ? {
        AND: [{ startAt: { gt: now } }, { OR: [
          { status: 'CONFIRMED' }, { status: 'PENDING', coachAcceptance: { not: 'PENDING' } },
        ] }],
      } : {}),
      ...(guard.state === 'AWAITING_COACH' ? { status: 'PENDING', coachAcceptance: 'PENDING', endAt: { gt: now } } : {}),
      ...(guard.state === 'RESCHEDULE_OPEN' ? {
        rescheduleRequests: { some: {
          status: 'PENDING', ...(guard.proposedStartAt ? { proposedStartAt: new Date(guard.proposedStartAt) } : {}),
        } },
      } : {}),
    },
    select: { id: true },
  });
  return booking ? null : 'NO_LONGER_RELEVANT';
}
