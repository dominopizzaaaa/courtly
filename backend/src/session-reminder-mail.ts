import type { Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import { config } from './config.js';
import { queueOutboundEmail } from './outbound-events.js';
import { canReceiveOptionalEmail, optionalEmailRecipientSelect } from './outbound-guards.js';

/**
 * Email the day-before reminder to the coach and every student on a session.
 * Called by the chat reminder in its own transaction, so one sweep decides once
 * per start time and no second worker is needed.
 */
export async function emailSessionReminder(tx: Prisma.TransactionClient, bookingId: string, now: Date) {
  if (!config.email.enabled) return 0;
  const booking = await tx.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true, businessId: true, startAt: true, createdAt: true, status: true,
      business: { select: { name: true, timezone: true, isDemo: true } },
      service: { select: { name: true } }, location: { select: { name: true } },
      instructor: { select: {
        name: true, active: true, membership: { select: { active: true, user: { select: optionalEmailRecipientSelect } } },
      } },
      participants: {
        where: { cancelledAt: null }, select: { student: { select: { user: { select: optionalEmailRecipientSelect } } } },
      },
    },
  });
  if (!booking || booking.business.isDemo) return 0;
  // A session booked inside its last day has just been confirmed by email; a
  // reminder minutes later would say the same thing again.
  if (booking.createdAt.getTime() > booking.startAt.getTime() - 24 * 3_600_000) return 0;

  const start = DateTime.fromJSDate(booking.startAt, { zone: booking.business.timezone }).setLocale('en-SG');
  const days = Math.round(start.startOf('day').diff(
    DateTime.fromJSDate(now, { zone: booking.business.timezone }).startOf('day'), 'days',
  ).days);
  const day = days === 0 ? 'today' : days === 1 ? 'tomorrow' : start.toFormat('cccc');
  const message = `${booking.service.name} with ${booking.instructor.name} at ${booking.location.name} is ${day}, ${start.toFormat("ccc, d LLL 'at' h:mm a")}.`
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
    if (!canReceiveOptionalEmail(user)) continue;
    const dedupeKey = `session-reminder:${booking.id}:${booking.startAt.toISOString()}:${user.id}`;
    // A session moved away and back reaches the same start time twice. The
    // unique key would abort the whole sweep for it, so look first.
    if (await tx.outboundDelivery.findFirst({ where: { channel: 'EMAIL', dedupeKey }, select: { id: true } })) continue;
    await queueOutboundEmail(tx, {
      eventType: 'BOOKING_REMINDER', category: 'REMINDER', dedupeKey,
      recipientEmail: user.email, recipientName: user.name, recipientUserId: user.id,
      businessId: booking.businessId, bookingId: booking.id,
      title: `Reminder: ${booking.service.name} ${day}`, message,
      actionUrl: `${config.publicAppOrigin}${path}`, actionLabel: 'Open Courtly',
      guard: { audience, state: 'UPCOMING', startAt: booking.startAt.toISOString() },
    });
    queued += 1;
  }
  return queued;
}
