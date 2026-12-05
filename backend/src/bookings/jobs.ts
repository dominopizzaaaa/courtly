import { runCalendarWorkerOnce } from '../calendar-sync.js';
import { config } from '../config.js';
import { prisma, retryingTransaction } from '../db.js';
import type { Job } from '../jobs.js';
import { DAY } from './availability.js';
import { releaseExpiredHolds } from './ending.js';
import { bookingInclude, type FullPlace } from './json.js';
import { reminderKey, tellCoachReminder, tellReminder } from './news.js';
import { lapseMoveRequests } from './places.js';

/** Remind everyone once, a day before the start. Moving to another day clears
 * reminderSentAt, so the new time gets its own reminder. */
export async function sendReminders(now = new Date(), limit = 200, until = Infinity) {
  const dayBefore = new Date(now.getTime() + DAY);
  const due = await prisma.booking.findMany({
    where: { status: 'ACTIVE', reminderSentAt: null, kind: { not: 'BLOCK' }, startAt: { gt: now, lte: dayBefore } }, select: { id: true }, orderBy: { startAt: 'asc' }, take: limit,
  });
  let sent = 0;
  for (const { id } of due) {
    // A background pass leaves the rest for the next one rather than starve the jobs after it.
    if (Date.now() >= until) break;
    sent += 1;
    await retryingTransaction(async tx => {
      // Two passes may run at once. Only the one that marks the row sends.
      const marked = await tx.booking.updateMany({ where: { id, status: 'ACTIVE', reminderSentAt: null, startAt: { gt: now, lte: dayBefore } }, data: { reminderSentAt: now } });
      if (!marked.count) return;
      const booking = await tx.booking.findUniqueOrThrow({ where: { id }, include: bookingInclude });
      // Moved away and back again: this start was already announced.
      if (await tx.outboundDelivery.findFirst({ where: { bookingId: id, dedupeKey: { in: [reminderKey(booking), `coach-${reminderKey(booking)}`] } }, select: { id: true } })) return;
      const confirmed = booking.places.filter(place => place.status === 'CONFIRMED');
      if (!confirmed.length) return;
      // One message each, however many places someone booked. Whoever booked in
      // the last day was told the time just now.
      const perPerson = new Map<string, FullPlace>();
      for (const place of confirmed) if (place.userId && booking.startAt.getTime() - place.createdAt.getTime() > DAY && !perPerson.has(place.userId)) perPerson.set(place.userId, place);
      for (const place of perPerson.values()) await tellReminder(tx, booking, place, confirmed.filter(mine => mine.userId === place.userId).map(mine => mine.id));
      await tellCoachReminder(tx, booking, confirmed);
    });
  }
  return sent;
}

/** Repeated work of this slice. Each job must be safe to run twice at once. */
export const bookingsJobs: Job[] = [
  { name: 'booking-holds', run: until => releaseExpiredHolds({}, new Date(), 100, until) },
  { name: 'booking-move-requests', run: until => lapseMoveRequests(new Date(), 100, until) },
  { name: 'booking-reminders', run: until => sendReminders(new Date(), 200, until) },
  // A disconnect must finish even after Google Calendar is switched off.
  { name: 'calendar-sync', run: until => runCalendarWorkerOnce(until), afterWrites: () => config.googleCalendar.enabled },
];
