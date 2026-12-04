import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { z } from 'zod';
import { prisma } from './db.js';
import { asyncRoute, HttpError } from './http.js';
import { editablePersonalProfile, updatePersonalProfile } from './account-profile.js';
import { authState } from './serializers.js';
import { config } from './config.js';
import { canReceiveEmail, emailRecipientSelect, type DeliveryGuard } from './outbound-guards.js';
import { queueOutboundEmail } from './outbound-events.js';
import type { TransactionalEmailEvent } from './email-templates.js';

export const accountRouter = Router();
export const notificationPreferencesRouter = Router();
export type BookingAccountAlert =
  | 'CREATED'
  | 'REQUESTED'
  | 'CONFIRMED'
  | 'PENDING'
  | 'COMPLETED'
  | 'PROVIDER_CANCELLED'
  | 'STUDENT_CANCELLED'
  | 'RESCHEDULED'
  | 'CLUB_ASSIGNED'
  | 'COACH_ACCEPTED'
  | 'COACH_DECLINED'
  | 'RESCHEDULE_REQUESTED'
  | 'RESCHEDULE_ACCEPTED'
  | 'RESCHEDULE_DECLINED'
  | 'RESCHEDULE_WITHDRAWN'
  | 'PAYMENT_RECORDED'
  | 'PAYMENT_REVERSED'
  | 'PAYMENT_REVERSED_CANCELLED'
  | 'PAYMENT_AUTO_REFUNDED';

/** Emails that say a session is on, or ask about one, are dropped if that stops being true. */
const emailState: Partial<Record<BookingAccountAlert, DeliveryGuard['state']>> = {
  CREATED: 'LIVE', REQUESTED: 'LIVE', CONFIRMED: 'LIVE', PENDING: 'LIVE', RESCHEDULED: 'LIVE', CLUB_ASSIGNED: 'LIVE',
  COACH_ACCEPTED: 'LIVE', RESCHEDULE_ACCEPTED: 'LIVE', RESCHEDULE_REQUESTED: 'RESCHEDULE_OPEN',
};
const cancellations = new Set<BookingAccountAlert>(['PROVIDER_CANCELLED', 'STUDENT_CANCELLED', 'COACH_DECLINED']);

type Tx = Prisma.TransactionClient;

const accountNotificationInclude = {
  business: { select: { name: true, slug: true } },
} satisfies Prisma.AccountNotificationInclude;

type FullAccountNotification = Prisma.AccountNotificationGetPayload<{ include: typeof accountNotificationInclude }>;

export const accountNotificationJson = (notification: FullAccountNotification) => ({
  id: notification.id,
  userId: notification.userId,
  businessId: notification.businessId,
  bookingId: notification.bookingId,
  packageId: notification.packageId,
  type: notification.type,
  title: notification.title,
  message: notification.message,
  read: notification.read,
  actionNeeded: notification.actionNeeded,
  createdAt: notification.createdAt.toISOString(),
  business: notification.business
    ? { name: notification.business.name, slug: notification.business.slug }
    : null,
});

/**
 * Persist an account-scoped booking alert. Callers can provide explicit users
 * for a new group enrollment or student cancellation; otherwise every active
 * account-backed participant receives the event exactly once.
 */
export async function createBookingAccountAlerts(
  tx: Tx,
  bookingId: string,
  event: BookingAccountAlert,
  explicitUserIds?: Array<string | null | undefined>,
  // A reschedule request talks about a time the booking does not hold yet, so
  // the caller can supply the instant the copy should describe.
  // `series` describes one of several sessions booked together, which are one
  // event to a person: only the first is emailed. `email: false` is for an
  // event the same person is already being emailed about.
  options: { whenAt?: Date; email?: boolean; series?: { index: number; count: number } } = {},
) {
  const booking = await tx.booking.findUniqueOrThrow({
    where: { id: bookingId },
    select: {
      id: true, businessId: true, startAt: true, status: true,
      business: { select: { name: true, timezone: true } },
      service: { select: { name: true } },
      instructor: { select: { name: true } },
      location: { select: { name: true } },
      participants: {
        where: { cancelledAt: null },
        select: { student: { select: { userId: true } } },
      },
    },
  });
  const userIds = [...new Set((explicitUserIds
    ?? booking.participants.map(participant => participant.student.userId))
    .filter((userId): userId is string => typeof userId === 'string'))];
  if (!userIds.length) return 0;

  const when = DateTime.fromJSDate(options.whenAt ?? booking.startAt, { zone: booking.business.timezone })
    .setLocale('en-SG')
    .toFormat("ccc, d LLL yyyy 'at' h:mm a");
  const lesson = `${booking.service.name} with ${booking.instructor.name} at ${booking.location.name}`;
  const reschedulePending = booking.status === 'PENDING';
  const copy: Record<BookingAccountAlert, { type: TransactionalEmailEvent; title: string; message: string; actionNeeded: boolean }> = {
    CREATED: {
      type: 'BOOKING_CREATED', title: 'Booking confirmed',
      message: `${lesson} is confirmed for ${when}.`, actionNeeded: false,
    },
    REQUESTED: {
      type: 'BOOKING_REQUESTED', title: 'Booking request received',
      message: `${lesson} was requested for ${when} and is awaiting confirmation from ${booking.business.name}.`, actionNeeded: false,
    },
    CONFIRMED: {
      type: 'BOOKING_CONFIRMED', title: 'Booking confirmed',
      message: `${booking.business.name} confirmed ${lesson} for ${when}.`, actionNeeded: false,
    },
    PENDING: {
      type: 'BOOKING_PENDING', title: 'Booking awaiting confirmation',
      message: `${booking.business.name} marked ${lesson} for ${when} as pending confirmation. No action is needed from you while they review it.`, actionNeeded: false,
    },
    COMPLETED: {
      type: 'BOOKING_COMPLETED', title: 'Session completed',
      message: `${lesson}, scheduled for ${when}, was marked complete.`, actionNeeded: false,
    },
    PROVIDER_CANCELLED: {
      type: 'BOOKING_CANCELLED', title: 'Booking cancelled',
      message: `${booking.business.name} cancelled ${lesson}, previously scheduled for ${when}.`, actionNeeded: true,
    },
    STUDENT_CANCELLED: {
      type: 'BOOKING_CANCELLED', title: 'Booking cancelled',
      message: `You cancelled ${lesson}, previously scheduled for ${when}.`, actionNeeded: false,
    },
    RESCHEDULED: {
      type: 'BOOKING_RESCHEDULED',
      title: reschedulePending ? 'Booking rescheduled · confirmation pending' : 'Booking rescheduled',
      message: reschedulePending
        ? `${lesson} was rescheduled to ${when} and is awaiting venue confirmation from ${booking.business.name}. No action is needed from you while the venue is confirmed.`
        : `${lesson} was rescheduled to ${when}. Please review the updated time.`,
      actionNeeded: !reschedulePending,
    },
    CLUB_ASSIGNED: {
      type: 'BOOKING_ASSIGNED', title: 'Your club booked a lesson for you',
      message: `${booking.business.name} scheduled ${lesson} for ${when}. Your coach is confirming it; nothing is needed from you.`,
      actionNeeded: false,
    },
    COACH_ACCEPTED: {
      type: 'BOOKING_CONFIRMED', title: 'Your coach confirmed the lesson',
      message: `${lesson} on ${when} is confirmed.`, actionNeeded: false,
    },
    COACH_DECLINED: {
      type: 'BOOKING_CANCELLED', title: 'Your coach could not take this lesson',
      message: `${lesson} on ${when} was declined by the coach. ${booking.business.name} will arrange an alternative.`,
      actionNeeded: true,
    },
    RESCHEDULE_REQUESTED: {
      type: 'RESCHEDULE_REQUESTED', title: 'A new time was proposed',
      message: `${booking.business.name} asked to move ${lesson} to ${when}. Accept or decline the proposed time.`,
      actionNeeded: true,
    },
    RESCHEDULE_ACCEPTED: {
      type: 'RESCHEDULE_ACCEPTED', title: 'Your reschedule request was accepted',
      message: `${lesson} now takes place on ${when}.`, actionNeeded: false,
    },
    RESCHEDULE_DECLINED: {
      type: 'RESCHEDULE_DECLINED', title: 'Your reschedule request was declined',
      message: `${lesson} keeps its original time. Contact ${booking.business.name} to find another option.`,
      actionNeeded: true,
    },
    RESCHEDULE_WITHDRAWN: {
      type: 'RESCHEDULE_WITHDRAWN', title: 'A reschedule request was withdrawn',
      message: `The proposed new time for ${lesson} was withdrawn. The session keeps its original time.`,
      actionNeeded: false,
    },
    PAYMENT_RECORDED: {
      type: 'PAYMENT_RECORDED', title: 'Payment recorded',
      message: `${booking.business.name} recorded your payment for ${lesson} on ${when}.`,
      actionNeeded: false,
    },
    PAYMENT_REVERSED: {
      type: 'PAYMENT_REVERSED', title: 'A recorded payment was reversed',
      message: `${booking.business.name} reversed a payment recorded for ${lesson} on ${when}. This session is marked unpaid again.`,
      actionNeeded: true,
    },
    PAYMENT_REVERSED_CANCELLED: {
      type: 'PAYMENT_REVERSED', title: 'A recorded payment was reversed',
      message: `${booking.business.name} reversed the payment recorded for ${lesson} on ${when}, which was cancelled. Contact the club if you have a question about it.`,
      actionNeeded: false,
    },
    PAYMENT_AUTO_REFUNDED: {
      type: 'PAYMENT_REVERSED', title: 'Your card payment is being refunded',
      message: `Your card payment to ${booking.business.name} for ${lesson} on ${when} went through after the session was cancelled, changed or already paid. It is being refunded in full to the same card.`,
      actionNeeded: false,
    },
  };
  // Someone who already paid needs to know who decides about the money. The
  // club does, under its own policy; Courtly must not promise a refund.
  const payers = cancellations.has(event) ? new Set((await tx.payment.findMany({
    where: {
      bookingId: booking.id, kind: { not: 'CLUB_TO_COACH' }, reversedAt: null, student: { userId: { in: userIds } },
      refunds: { none: { status: 'PENDING' } },
    },
    select: { student: { select: { userId: true } } },
  })).map(payment => payment.student?.userId)) : new Set<string | null | undefined>();
  const alertFor = (userId: string) => payers.has(userId) ? {
    ...copy[event],
    message: `${copy[event].message} ${booking.business.name} decides what happens to your payment under its cancellation policy.`,
  } : copy[event];
  const { series } = options;
  if (!config.email.enabled || options.email === false || (series && series.index > 0)) {
    const result = await tx.accountNotification.createMany({
      data: userIds.map(userId => ({ userId, businessId: booking.businessId, bookingId: booking.id, ...alertFor(userId) })),
    });
    return result.count;
  }
  const recipients = await tx.user.findMany({ where: { id: { in: userIds } }, select: emailRecipientSelect });
  for (const recipient of recipients) {
    const alert = alertFor(recipient.id);
    const notification = await tx.accountNotification.create({
      data: { userId: recipient.id, businessId: booking.businessId, bookingId: booking.id, ...alert },
    });
    // Managed children have no direct email address. Keep their in-app alert,
    // but do not invent a delivery address or enqueue an undeliverable email.
    // News about someone's own booking is essential, so it does not wait for a
    // verified address, but a deactivated account gets nothing.
    if (!canReceiveEmail(recipient, { essential: true })) continue;
    await queueOutboundEmail(tx, {
      eventType: alert.type, dedupeKey: `booking:${booking.id}:${event}:${notification.id}`,
      recipientEmail: recipient.email, recipientName: recipient.name, recipientUserId: recipient.id,
      businessId: booking.businessId, bookingId: booking.id, accountNotificationId: notification.id,
      title: alert.title, actionNeeded: alert.actionNeeded,
      message: series && series.count > 1
        ? `${alert.message} This is the first of ${series.count} sessions booked together. Open Courtly to see every date.`
        : alert.message,
      actionUrl: `${config.publicAppOrigin}/manage?tab=alerts`, actionLabel: 'Open Courtly',
      guard: {
        audience: 'ACCOUNT', essential: true,
        ...(emailState[event] ? { state: emailState[event], startAt: booking.startAt.toISOString() } : {}),
        ...(event === 'RESCHEDULE_REQUESTED' && options.whenAt ? { proposedStartAt: options.whenAt.toISOString() } : {}),
      },
    });
  }
  return recipients.length;
}

/**
 * Account alerts that are not about a booking's own lifecycle: coach feedback,
 * waitlist offers, and package reminders. Like createBookingAccountAlerts this
 * owns all of the copy, so the frontend alert vocabulary test can read it.
 * `subjectName` names a guardian-managed child when the recipient is the
 * child's guardian rather than the learner.
 */
export type AccountAlert =
  | {
    kind: 'FEEDBACK_SHARED'; userId: string; businessId: string; bookingId: string;
    coachName: string; serviceName: string; startAt: Date; timezone: string; subjectName?: string;
  }
  | {
    kind: 'WAITLIST_OFFERED'; userId: string; businessId: string; bookingId: string;
    serviceName: string; startAt: Date; expiresAt: Date; timezone: string;
  }
  | {
    kind: 'WAITLIST_CLOSED'; userId: string; businessId: string; bookingId: string;
    serviceName: string; startAt: Date; timezone: string; reason: string;
  }
  | { kind: 'PACKAGE_LOW'; userId: string; businessId: string; packageId: string; packageName: string; remaining: number }
  | {
    kind: 'PACKAGE_EXPIRING'; userId: string; businessId: string; packageId: string; packageName: string;
    remaining: number; expiresAt: Date; timezone: string;
  };

const alertWhen = (value: Date, timezone: string) => DateTime.fromJSDate(value, { zone: timezone })
  .setLocale('en-SG').toFormat("ccc, d LLL yyyy 'at' h:mm a");

function accountAlertCopy(alert: AccountAlert): {
  type: string; title: string; message: string; actionNeeded: boolean;
  email: TransactionalEmailEvent; category: 'TRANSACTIONAL' | 'REMINDER'; tab: string;
} {
  switch (alert.kind) {
    case 'FEEDBACK_SHARED': {
      const learner = alert.subjectName ? `${alert.subjectName}'s` : 'your';
      return {
        type: 'FEEDBACK_SHARED', title: alert.subjectName ? `New coach feedback for ${alert.subjectName}` : 'New coach feedback',
        message: `${alert.coachName} shared feedback on ${learner} ${alert.serviceName} session on ${alertWhen(alert.startAt, alert.timezone)}.`,
        actionNeeded: false, email: 'COACH_FEEDBACK', category: 'TRANSACTIONAL', tab: 'progress',
      };
    }
    case 'WAITLIST_OFFERED':
      return {
        type: 'WAITLIST_OFFERED', title: 'A place opened up for you',
        message: `A place is being held for you in ${alert.serviceName} on ${alertWhen(alert.startAt, alert.timezone)}. Confirm it before ${alertWhen(alert.expiresAt, alert.timezone)} or it passes to the next person.`,
        actionNeeded: true, email: 'WAITLIST_OFFERED', category: 'TRANSACTIONAL', tab: 'home',
      };
    case 'WAITLIST_CLOSED':
      return {
        type: 'WAITLIST_CLOSED', title: 'Waitlist closed',
        message: `The waitlist for ${alert.serviceName} on ${alertWhen(alert.startAt, alert.timezone)} has closed: ${alert.reason}`,
        actionNeeded: false, email: 'WAITLIST_CLOSED', category: 'TRANSACTIONAL', tab: 'home',
      };
    case 'PACKAGE_LOW':
      return {
        type: 'PACKAGE_LOW', title: alert.remaining === 0 ? 'Package credits used up' : 'One package credit left',
        message: alert.remaining === 0
          ? `You have used every credit in ${alert.packageName}. Buy another package from the club to keep booking with credits.`
          : `${alert.packageName} has 1 credit left.`,
        actionNeeded: false, email: 'PACKAGE_REMINDER', category: 'REMINDER', tab: 'profile',
      };
    case 'PACKAGE_EXPIRING':
      return {
        type: 'PACKAGE_EXPIRING', title: 'Package credits expiring soon',
        message: `${alert.remaining} credit${alert.remaining === 1 ? '' : 's'} in ${alert.packageName} expire on ${DateTime.fromJSDate(alert.expiresAt, { zone: alert.timezone }).setLocale('en-SG').toFormat('d LLL yyyy')}. Book a session to use ${alert.remaining === 1 ? 'it' : 'them'}.`,
        actionNeeded: false, email: 'PACKAGE_REMINDER', category: 'REMINDER', tab: 'profile',
      };
  }
}

export async function createAccountAlert(tx: Tx, alert: AccountAlert) {
  const copy = accountAlertCopy(alert);
  const notification = await tx.accountNotification.create({
    data: {
      userId: alert.userId, businessId: alert.businessId,
      bookingId: 'bookingId' in alert ? alert.bookingId : null,
      packageId: 'packageId' in alert ? alert.packageId : null,
      type: copy.type, title: copy.title, message: copy.message, actionNeeded: copy.actionNeeded,
    },
  });
  if (!config.email.enabled) return notification;
  const recipient = await tx.user.findUnique({ where: { id: alert.userId }, select: emailRecipientSelect });
  // Managed children have no direct address; guardians receive their own alert.
  // A held place expires, so that news is essential. Feedback and package
  // reminders are optional and need an address the person has proved is theirs.
  const essential = alert.kind === 'WAITLIST_OFFERED' || alert.kind === 'WAITLIST_CLOSED';
  if (!canReceiveEmail(recipient, { essential })) return notification;
  await queueOutboundEmail(tx, {
    eventType: copy.email, category: copy.category,
    dedupeKey: `account-alert:${copy.type}:${notification.id}`,
    recipientEmail: recipient.email, recipientName: recipient.name, recipientUserId: recipient.id,
    businessId: alert.businessId, bookingId: 'bookingId' in alert ? alert.bookingId : null,
    accountNotificationId: notification.id,
    title: copy.title, message: copy.message, actionNeeded: copy.actionNeeded,
    actionUrl: `${config.publicAppOrigin}/manage?tab=${copy.tab}`, actionLabel: 'Open Courtly',
    guard: { audience: 'ACCOUNT', essential },
  });
  return notification;
}

// Personal details belong to the student account, not to a selected club.
// Student-only account routes and account-wide notification preferences are
// mounted separately so coaches and named staff retain control of email.
accountRouter.patch('/profile', asyncRoute(async (req, res) => {
  const input = editablePersonalProfile.parse(req.body);
  await updatePersonalProfile(req.auth.user.id, input);
  res.json(await authState(req.auth.user.id, null));
}));

accountRouter.get('/notifications', asyncRoute(async (req, res) => {
  const notifications = await prisma.accountNotification.findMany({
    where: { userId: req.auth.user.id },
    include: accountNotificationInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 100,
  });
  res.json({ notifications: notifications.map(accountNotificationJson) });
}));

notificationPreferencesRouter.get('/notification-preferences', asyncRoute(async (req, res) => {
  const preferences = await prisma.notificationPreference.findUnique({ where: { userId: req.auth.user.id } });
  res.json({
    emailAvailable: config.email.enabled,
    preferences: {
      emailTransactionalEnabled: preferences?.emailTransactionalEnabled ?? true,
      emailReminderEnabled: preferences?.emailReminderEnabled ?? true,
      emailActionNeededEnabled: preferences?.emailActionNeededEnabled ?? true,
    },
  });
}));

notificationPreferencesRouter.patch('/notification-preferences', asyncRoute(async (req, res) => {
  const input = z.object({
    emailTransactionalEnabled: z.boolean(), emailReminderEnabled: z.boolean(), emailActionNeededEnabled: z.boolean(),
  }).strict().parse(req.body);
  const preferences = await prisma.notificationPreference.upsert({
    where: { userId: req.auth.user.id }, create: { userId: req.auth.user.id, ...input }, update: input,
  });
  res.json({ emailAvailable: config.email.enabled, preferences: input, updatedAt: preferences.updatedAt.toISOString() });
}));

const notificationId = z.string().trim().min(1).max(200);
accountRouter.patch('/notifications/read', asyncRoute(async (req, res) => {
  const input = z.object({ ids: z.array(notificationId).max(1000).optional() }).strict().parse(req.body ?? {});
  const count = await prisma.$transaction(async tx => {
    const ids = input.ids ? [...new Set(input.ids)] : undefined;
    if (ids) {
      const accessible = await tx.accountNotification.count({
        where: { userId: req.auth.user.id, id: { in: ids } },
      });
      if (accessible !== ids.length) throw new HttpError(404, 'Notification not found or inaccessible');
    }
    const result = await tx.accountNotification.updateMany({
      where: {
        userId: req.auth.user.id, read: false,
        ...(ids ? { id: { in: ids } } : {}),
      },
      data: { read: true },
    });
    return result.count;
  });
  res.json({ ok: true, count });
}));
