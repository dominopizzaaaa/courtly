import type { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { config } from './config.js';
import { queueOutboundEmail } from './outbound-events.js';
import { canReceiveEmail, emailRecipientSelect } from './outbound-guards.js';

/**
 * Email the day-before reminder to the coach and every student on a session.
 * Called by the chat reminder in its own transaction, so one sweep decides once
 * per start time and no second worker is needed.
 */
export async function emailSessionReminder(tx: Prisma.TransactionClient, bookingId: string) {
  if (!config.email.enabled) return 0;
  const booking = await tx.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true, businessId: true, startAt: true, createdAt: true, status: true,
      business: { select: { name: true, timezone: true, isDemo: true } },
      service: { select: { name: true } }, location: { select: { name: true } },
      instructor: { select: {
        name: true, active: true, membership: { select: { active: true, user: { select: emailRecipientSelect } } },
      } },
      participants: {
        where: { cancelledAt: null }, select: { student: { select: { user: { select: emailRecipientSelect } } } },
      },
    },
  });
  if (!booking || booking.business.isDemo) return 0;
  // Someone told about this time during its last day does not need telling
  // again minutes later. A new session, a move and a late acceptance all count.
  const lastDay = new Date(booking.startAt.getTime() - 24 * 3_600_000);
  if (booking.createdAt > lastDay) return 0;
  const justTold = new Set((await tx.outboundDelivery.findMany({
    where: {
      bookingId: booking.id, createdAt: { gt: lastDay }, status: { not: 'SUPPRESSED' }, eventType: { in: [
        'BOOKING_CREATED', 'BOOKING_REQUESTED', 'BOOKING_CONFIRMED', 'BOOKING_ASSIGNED', 'COACH_ASSIGNED',
        'BOOKING_RESCHEDULED', 'RESCHEDULE_ACCEPTED',
      ] },
    },
    select: { recipientUserId: true },
  })).map(row => row.recipientUserId));

  // Dates rather than "tomorrow": sweeps run every half hour and a retried
  // message can arrive on the next calendar day.
  const when = DateTime.fromJSDate(booking.startAt, { zone: booking.business.timezone })
    .setLocale('en-SG').toFormat("ccc, d LLL 'at' h:mm a");
  const message = `${booking.service.name} with ${booking.instructor.name} at ${booking.location.name} is on ${when}.`
    + (booking.status === 'PENDING' ? ` ${booking.business.name} is still confirming the venue.` : '');

  const coach = booking.instructor.active && booking.instructor.membership?.active ? booking.instructor.membership.user : null;
  const recipients = [
    { user: coach, audience: 'COACH' as const, path: '/?tab=calendar' },
    // Managed children have no address, and guardians are not participants.
    ...booking.participants.map(({ student }) => ({
      user: student.user, audience: 'ACCOUNT' as const, path: '/manage?tab=home',
    })),
  ];
  let queued = 0;
  for (const { user, audience, path } of recipients) {
    if (!canReceiveEmail(user) || justTold.has(user.id)) continue;
    const dedupeKey = `session-reminder:${booking.id}:${booking.startAt.toISOString()}:${user.id}`;
    // A session moved away and back reaches the same start time twice. The
    // unique key would abort the whole sweep for it, so look first.
    if (await tx.outboundDelivery.findFirst({ where: { channel: 'EMAIL', dedupeKey }, select: { id: true } })) continue;
    await queueOutboundEmail(tx, {
      eventType: 'BOOKING_REMINDER', category: 'REMINDER', dedupeKey,
      recipientEmail: user.email, recipientName: user.name, recipientUserId: user.id,
      businessId: booking.businessId, bookingId: booking.id,
      title: `Reminder: ${booking.service.name}, ${when}`, message,
      actionUrl: `${config.publicAppOrigin}${path}`, actionLabel: 'Open Courtly',
      guard: { audience, state: 'UPCOMING', startAt: booking.startAt.toISOString() },
    });
    queued += 1;
  }
  return queued;
}
