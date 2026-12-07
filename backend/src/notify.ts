import type { ClubStatus, Prisma, User } from '@prisma/client';
import type { NotificationType } from './contract.js';
import { can } from './access.js';
import { config } from './config.js';
import { queueOutboundEmail } from './outbound-events.js';
import type { DeliveryGuard } from './outbound-guards.js';

type Tx = Prisma.TransactionClient;

export type Notice = {
  type: NotificationType; businessId?: string | null;
  title: string; body: string;
  /** Path inside Courtly. Also the email's button. */
  href: string;
  /**
   * Null sends no email. `key` makes the email once-only per person, so name
   * the fact it reports: `confirmed:<placeId>`, `reminder:<bookingId>:<startAt>`.
   */
  email: null | { key: string; category?: 'TRANSACTIONAL' | 'REMINDER'; actionLabel?: string; actionNeeded?: boolean; essential?: boolean };
  bookingId?: string | null;
  /** Rechecked just before the email leaves, because a retry can be hours late. */
  onlyWhile?: DeliveryGuard['onlyWhile'];
};

/**
 * Where a message's link leads for its reader. A club's own page (`/c/<slug>…`)
 * answers "not found" while the club is not live, also to its players. Messages
 * about what they hold there keep going, so their link opens the person's own
 * credits and memberships instead. Senders go on naming the club's page: this is
 * the one place that decides, for the alert when it is read and the email when
 * it is queued.
 */
export const HIDDEN_CLUB_HREF = '/wallet';
const HIDDEN_CLUB_ACTION = 'See what you have';
export const openHref = (href: string, clubStatus: ClubStatus | null | undefined) =>
  href.startsWith('/c/') && clubStatus && clubStatus !== 'LIVE' ? HIDDEN_CLUB_HREF : href;

/** Tell people something happened: an alert in Courtly and, usually, an email.
 * Call it inside the transaction that made it true. The only writer of
 * Notification. Never notify someone about their own click. */
export async function notify(tx: Tx, userIds: Iterable<string>, notice: Notice) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return;
  const people: Array<Pick<User, 'id' | 'name' | 'email'>> = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
  const club = notice.email && notice.businessId && notice.href.startsWith('/c/') ? await tx.business.findUnique({ where: { id: notice.businessId }, select: { status: true } }) : null;
  const href = openHref(notice.href, club?.status);
  for (const person of people) {
    const alert = await tx.notification.create({ data: {
      userId: person.id, businessId: notice.businessId ?? null, type: notice.type, title: notice.title, body: notice.body, href: notice.href,
    } });
    if (!notice.email || !config.email.enabled) continue;
    await queueOutboundEmail(tx, {
      eventType: notice.type, dedupeKey: notice.email.key, recipientUserId: person.id, recipientEmail: person.email, recipientName: person.name,
      businessId: notice.businessId ?? null, bookingId: notice.bookingId ?? null, notificationId: alert.id,
      title: notice.title, message: notice.body, actionUrl: `${config.publicAppOrigin}${href}`, actionLabel: href === notice.href ? notice.email.actionLabel : HIDDEN_CLUB_ACTION,
      category: notice.email.category ?? 'TRANSACTIONAL', actionNeeded: notice.email.actionNeeded ?? false,
      guard: { essential: notice.email.essential ?? false, onlyWhile: notice.onlyWhile },
    });
  }
}

/** Everyone at the club whose role covers this permission, for club-side news. */
export async function teamWith(tx: Tx, businessId: string, permission: Parameters<typeof can>[1], except?: string | null) {
  const members = await tx.clubMember.findMany({ where: { businessId, active: true } });
  return members.filter(member => can(member, permission) && member.userId !== except).map(member => member.userId);
}
