import type { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { config } from './config.js';
import type { TransactionalEmailEvent } from './email-templates.js';
import { canReceiveOptionalEmail, optionalEmailRecipientSelect, type DeliveryGuard } from './outbound-guards.js';
import { queueOutboundEmail } from './outbound-events.js';
import { coachScoped, hasClubPermission, type AuthContext } from './http.js';

/**
 * The shared alert vocabulary for both audiences.
 *
 * Provider `Notification` rows and student `AccountNotification` rows are
 * stored separately on purpose, but they are read by the same kind of person
 * doing the same kind of triage, so they draw their `type` from one list. The
 * frontend maps each value to an icon; an unknown value falls back to NOTICE
 * rather than breaking, which keeps old rows readable after a deploy.
 */
export const notificationTypes = [
  'BOOKING',
  'PAYMENT',
  'PAYOUT',
  'RESCHEDULE',
  'CANCELLATION',
  'PENDING_ACTION',
  'INTEGRITY',
  'ATTENDANCE',
  'NOTICE',
] as const;

export type NotificationType = (typeof notificationTypes)[number];

type Tx = Prisma.TransactionClient;

/**
 * One email about an alert. COACH is the alert's own coach; CLUB is the
 * institutional club account. Named staff read alerts in the workspace, so a
 * large office does not receive the same message many times. Never put a price
 * in copy that goes to a coach.
 */
export type WorkspaceEmail = {
  to: 'COACH' | 'CLUB';
  eventType: TransactionalEmailEvent;
  /** Defaults to the alert's own wording. */
  title?: string;
  message?: string;
  actionNeeded?: boolean;
  state?: DeliveryGuard['state'];
  proposedStartAt?: Date;
};

type ProviderAlert = {
  businessId: string;
  instructorId?: string | null;
  bookingId?: string | null;
  integrityFlagId?: string | null;
  type: NotificationType;
  title: string;
  message: string;
  actionNeeded?: boolean;
  /** Email is opt-in per alert, so a new alert never starts mailing by accident. */
  emails?: WorkspaceEmail[];
  /** Whoever caused this already knows, and is not emailed about it. */
  actorUserId?: string | null;
};

/** Closing sentence for alert copy, true whether or not this deployment sends email. */
export const emailDeliveryNote = () => config.email.enabled
  ? 'Email goes to people who verified their address and keep email on.'
  : 'Everyone involved can see this in Courtly. Email is switched off, so no message was sent.';

async function emailWorkspaceAlert(tx: Tx, notificationId: string, alert: ProviderAlert) {
  if (!config.email.enabled || !alert.emails?.length) return;
  const business = await tx.business.findUnique({
    where: { id: alert.businessId }, select: { isDemo: true, legacyReadOnly: true, kind: true, timezone: true },
  });
  if (!business || business.isDemo || business.legacyReadOnly || business.kind !== 'CLUB') return;
  const booking = alert.bookingId ? await tx.booking.findFirst({
    where: { id: alert.bookingId, businessId: alert.businessId },
    select: {
      startAt: true, service: { select: { name: true } },
      instructor: { select: { name: true } }, location: { select: { name: true } },
    },
  }) : null;
  const session = booking
    ? ` Session: ${booking.service.name} with ${booking.instructor.name} at ${booking.location.name}, ${DateTime.fromJSDate(booking.startAt, { zone: business.timezone }).setLocale('en-SG').toFormat("ccc, d LLL yyyy 'at' h:mm a")}.`
    : '';
  const wants = new Set(alert.emails.map(email => email.to));
  const coach = wants.has('COACH') && alert.instructorId ? await tx.membership.findFirst({
    where: {
      businessId: alert.businessId, instructorId: alert.instructorId, active: true, instructor: { active: true },
    },
    select: { user: { select: optionalEmailRecipientSelect } },
  }) : null;
  const club = wants.has('CLUB') ? await tx.membership.findFirst({
    where: { businessId: alert.businessId, active: true, user: { accountType: 'CLUB' } },
    select: { user: { select: optionalEmailRecipientSelect } },
  }) : null;
  const emailed = new Set<string>();
  for (const email of alert.emails) {
    const recipient = (email.to === 'COACH' ? coach : club)?.user;
    if (!canReceiveOptionalEmail(recipient) || recipient.id === alert.actorUserId || emailed.has(recipient.id)) continue;
    emailed.add(recipient.id);
    await queueOutboundEmail(tx, {
      eventType: email.eventType, dedupeKey: `workspace-alert:${notificationId}:${recipient.id}`,
      recipientEmail: recipient.email, recipientName: recipient.name, recipientUserId: recipient.id,
      businessId: alert.businessId, bookingId: alert.bookingId ?? null, notificationId,
      title: email.title ?? alert.title, message: `${email.message ?? alert.message}${session}`,
      actionNeeded: email.actionNeeded ?? alert.actionNeeded ?? false,
      actionUrl: `${config.publicAppOrigin}/?tab=alerts`, actionLabel: 'Open Courtly',
      guard: {
        audience: email.to,
        ...(email.state ? { state: email.state } : {}),
        ...(email.state && booking ? { startAt: booking.startAt.toISOString() } : {}),
        ...(email.proposedStartAt ? { proposedStartAt: email.proposedStartAt.toISOString() } : {}),
      },
    });
  }
}

/**
 * Write one workspace alert. Every provider-facing alert goes through here so
 * that a type is always supplied; the untyped default in the schema exists
 * only for rows written before typed alerts shipped.
 */
export async function notifyWorkspace(tx: Tx, alert: ProviderAlert) {
  const notification = await tx.notification.create({
    data: {
      businessId: alert.businessId,
      instructorId: alert.instructorId ?? null,
      bookingId: alert.bookingId ?? null,
      integrityFlagId: alert.integrityFlagId ?? null,
      type: alert.type,
      title: alert.title,
      message: alert.message,
      actionNeeded: alert.actionNeeded ?? false,
    },
  });
  await emailWorkspaceAlert(tx, notification.id, alert);
  return notification;
}

/** One permission-aware notification scope shared by workspace reads and
 * mark-as-read mutations. Hiding a card in the browser is not authorization. */
export function workspaceNotificationWhere(auth: AuthContext): Prisma.NotificationWhereInput {
  const businessId = auth.business?.id ?? '__none__';
  if (coachScoped(auth)) {
    return {
      businessId, instructorId: auth.membership?.instructorId ?? '__none__',
      type: { notIn: ['INTEGRITY', 'PAYMENT', 'PAYOUT'] },
    };
  }
  const types: string[] = [];
  if (hasClubPermission(auth, 'BOOKINGS_VIEW') || hasClubPermission(auth, 'BOOKINGS_MANAGE')) {
    types.push('BOOKING', 'RESCHEDULE', 'CANCELLATION', 'PENDING_ACTION', 'ATTENDANCE', 'NOTICE');
  }
  if (hasClubPermission(auth, 'PAYMENTS_VIEW')) types.push('PAYMENT', 'PAYOUT');
  if (hasClubPermission(auth, 'INTEGRITY_VIEW')) types.push('INTEGRITY');
  return { businessId, type: { in: [...new Set(types)] } };
}
