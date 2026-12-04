import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bookingsJobs, sendReminders } from '../src/bookings/jobs.js';
import { lapseMoveRequests } from '../src/bookings/places.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { newPerson, noticesTo } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

vi.mock('../src/money/orders.js', async () => (await import('./helpers/bookings.js')).fakeOrders());

const HOUR = 3_600_000;
const emailEnabled = config.email.enabled;
let sample: SampleClub;
beforeAll(async () => { config.email.enabled = true; sample = await prisma.$transaction(tx => createSampleClub(tx)); });
afterAll(async () => { config.email.enabled = emailEnabled; await prisma.$disconnect(); });
/** The next whole hour from now, plus some. */
const soon = (hours: number) => new Date((Math.ceil(Date.now() / HOUR) + hours) * HOUR);

describe('reminders', () => {
  const reminders = async (userId: string) => (await noticesTo(userId)).filter(notice => notice.type === 'BOOKING_REMINDER').length;
  const emails = (bookingId: string) => prisma.outboundDelivery.count({ where: { bookingId, eventType: 'BOOKING_REMINDER' } });
  it('go out once per start time, to each person once', async () => {
    const person = await newPerson('Reminded Player'); const late = await newPerson('Late Booker');
    const startAt = soon(20);
    const booking = await prisma.booking.create({ data: {
      businessId: sample.club.id, outletId: sample.outlet.id, kind: 'CLASS', classTypeId: sample.classType.id, capacity: 6, startAt, endAt: new Date(startAt.getTime() + 2 * HOUR), coachMemberId: sample.coachMember.id, coachUserId: sample.coach.id,
      tables: { create: [{ tableId: sample.tables[0]!.id, startAt, endAt: startAt }] },
      places: { create: [
        ...['', 'Kid'].map(guestName => ({ userId: person.id, guestName, status: 'CONFIRMED' as const, method: 'FREE' as const, price: 0, createdAt: new Date(Date.now() - 72 * HOUR) })),
        { userId: late.id, status: 'CONFIRMED' as const, method: 'FREE' as const, price: 0 },
      ] },
    } });
    await Promise.all([sendReminders(), sendReminders()]);
    await sendReminders();
    expect([await reminders(person.id), await reminders(late.id), await reminders(sample.coach.id), await emails(booking.id)]).toEqual([1, 0, 1, 2]);

    // A new time is worth another reminder. Coming back to the first one is not.
    const owner = await signIn(sample.owner);
    const moveTo = async (at: Date) => owner.post(`/api/clubs/${sample.club.slug}/manage/bookings/${booking.id}/move`).send({ startAt: at.toISOString(), tableIds: [sample.tables[0]!.id], series: false }).expect(200);
    await moveTo(soon(60));
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).reminderSentAt).toBeNull();
    await sendReminders();
    expect(await reminders(person.id)).toBe(1);
    await sendReminders(new Date(soon(60).getTime() - 20 * HOUR));
    expect(await reminders(person.id)).toBe(2);
    await moveTo(soon(90)); await moveTo(startAt);
    await prisma.booking.update({ where: { id: booking.id }, data: { reminderSentAt: null } });
    await sendReminders();
    expect(await reminders(person.id)).toBe(2);
  });
});

it('lets an unanswered move lapse and leaves the session as it was', async () => {
  const startAt = soon(72);
  const booking = await prisma.booking.create({ data: {
    businessId: sample.club.id, outletId: sample.outlet.id, kind: 'COACHING', coachingTypeId: sample.coachingType.id, coachMemberId: sample.coachMember.id, coachUserId: sample.coach.id, startAt, endAt: new Date(startAt.getTime() + HOUR),
    places: { create: { userId: sample.player.id, status: 'CONFIRMED', method: 'FREE', price: 0, moveToStartAt: soon(80), moveRequestedAt: new Date(Date.now() - 23 * HOUR) } },
  }, include: { places: true } });
  const waiting = async () => (await prisma.place.findUniqueOrThrow({ where: { id: booking.places[0]!.id } })).moveToStartAt;
  await lapseMoveRequests();
  expect(await waiting()).not.toBeNull();
  await lapseMoveRequests(new Date(Date.now() + 2 * HOUR));
  expect(await waiting()).toBeNull();
  expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).startAt).toEqual(startAt);
  expect((await noticesTo(sample.player.id)).at(-1)).toMatchObject({ type: 'REQUEST_EXPIRED', title: 'Not moved: 1-1 coaching with Chen Coach' });
});

it('runs every job twice at once without trouble', async () => {
  await Promise.all([...bookingsJobs, ...bookingsJobs].map(job => job.run()));
  expect(bookingsJobs.map(job => job.name)).toEqual(['booking-holds', 'booking-move-requests', 'booking-reminders', 'calendar-sync']);
});
