import type { Business } from '@prisma/client';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { isBookableTime } from '../src/bookings/availability.js';
import { comesBack, type FullBooking } from '../src/bookings/json.js';
import { answerBy, freeCancelUntil } from '../src/bookings/target.js';
import { atClubMinute } from '../src/club-time.js';
import { sendReminders } from '../src/bookings/jobs.js';
import { config } from '../src/config.js';
import { tablesName } from '../src/money/format.js';
import { deliveryGuardFrom, suppressionFor } from '../src/outbound-guards.js';
import type { CreateBookingInput, MyBooking, TableSlots } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedMove } from './helpers/booking-review.js';
import { balanceOf, clubHour, coachingTarget, newPerson, noticesTo, retryKey, storedMoveRequest, storedRequest, tableTarget } from './helpers/bookings.js';
import { acceptCards, useFakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** Edges of the booking rules found in the QA round of 2026-12-06. */

type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let player: Agent; let coach: Agent; let owner: Agent;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  [player, coach, owner] = await Promise.all([signIn(sample.player), signIn(sample.coach), signIn(sample.owner)]);
  useFakeStripe();
  await acceptCards(sample);
});
afterAll(() => prisma.$disconnect());

const book = (agent: Agent, input: Partial<CreateBookingInput> & Pick<CreateBookingInput, 'target' | 'expectedPrice'>) =>
  agent.post(`/api/clubs/${sample.club.slug}/bookings`).send({ method: 'CREDITS', idempotencyKey: retryKey(), agreed: true, ...input });
const booked = async (...args: Parameters<typeof book>) => {
  const response = await book(...args);
  if (response.status !== 201) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as MyBooking;
};
const mine = async (agent: Agent, placeId: string) => (await agent.get(`/api/me/bookings/${placeId}`)).body as MyBooking;
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
const topUp = (userId: string, amount: number) => prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId }, { amount, source: 'ADMIN', label: 'Test', expiresAt: null }));
/** A player moving their own 1-1, which happens at once (owner decision, 2026-12-08). */
const moveNow = async (placeId: string, startAt: string) => player.post(`/api/me/bookings/${placeId}/move`).send(await reviewedMove(player, placeId, { startAt, expectedPrice: 8000, agreed: true }));
const runOut = (placeId: string) => prisma.place.update({ where: { id: placeId }, data: { holdExpiresAt: new Date(Date.now() - 1) } });

let day = 4;
beforeEach(async () => { day += 1; await topUp(sample.player.id, 20_000); });

/** A confirmed 1-1 at `hour` on today's test day. */
const session = (hour: number) => booked(player, { target: coachingTarget(sample, clubHour(sample, day, hour).at), expectedPrice: 8000 });

describe('a player moving a 1-1', () => {
  it('is not stopped by an unpaid hold that ran out on the same table', async () => {
    const moved = await session(10);
    const to = clubHour(sample, day, 15).at;
    const stranger = await newPerson('Card Giver-up');
    const hold = await booked(await signIn(stranger), { target: tableTarget(sample, to, 0), expectedPrice: 1200, method: 'CARD' });
    await runOut(hold.placeId);
    const answer = await moveNow(moved.placeId, to);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ startAt: to, tables: [{ number: 1 }] });
  });
  it('is not stopped by an old request to the same coach that nobody answered in time', async () => {
    const moved = await session(10);
    const to = clubHour(sample, day, 15).at;
    const other = await newPerson('Old Asker'); await topUp(other.id, 8000);
    await storedRequest(sample, other.id, to, 'CREDITS', { holdExpiresAt: new Date(Date.now() - 1), tableIndex: 1 });
    expect((await moveNow(moved.placeId, to)).body).toMatchObject({ startAt: to });
  });
  it('is stopped by the coach’s Google Calendar, as booking is', async () => {
    const moved = await session(10);
    const to = clubHour(sample, day, 15).at;
    const connection = await prisma.calendarConnection.create({ data: {
      userId: sample.coach.id, providerAccountId: `busy-move-${sample.coach.id}-${day}`, providerEmail: 'coach@sample.test', accessTokenCiphertext: 'x', accessTokenExpiresAt: new Date(), busyCheckEnabled: true,
      busyIntervals: { create: { startAt: to, endAt: new Date(Date.parse(to) + 3_600_000), expiresAt: new Date(Date.now() + 600_000) } },
    } });
    try {
      expect((await moveNow(moved.placeId, to)).body.code).toBe('SLOT_TAKEN');
    } finally { await prisma.calendarConnection.delete({ where: { id: connection.id } }); }
  });
});

describe('a coach accepting a move asked for before 2026-12-08', () => {
  it('is not stopped by an unpaid hold that ran out on the same table', async () => {
    const moved = await session(10);
    const to = clubHour(sample, day, 15).at;
    await storedMoveRequest(moved.placeId, to);
    // Someone else started paying by card for the same table and gave up.
    const stranger = await newPerson('Card Quitter');
    const hold = await booked(await signIn(stranger), { target: tableTarget(sample, to, 0), expectedPrice: 1200, method: 'CARD' });
    await runOut(hold.placeId);
    const answer = await coach.post(manage(`/places/${moved.placeId}/accept`)).send({});
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ startAt: to, tables: [{ number: 1 }] });
  });
  it('is not stopped by another request to the same coach that nobody answered in time', async () => {
    const moved = await session(10);
    const to = clubHour(sample, day, 15).at;
    await storedMoveRequest(moved.placeId, to);
    const other = await newPerson('Late Asker'); await topUp(other.id, 8000);
    await storedRequest(sample, other.id, to, 'CREDITS', { holdExpiresAt: new Date(Date.now() - 1), tableIndex: 1 });
    const answer = await coach.post(manage(`/places/${moved.placeId}/accept`)).send({});
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ startAt: to });
  });
  it('is not stopped by Google Calendar, which only hides times from players', async () => {
    const moved = await session(10);
    const to = clubHour(sample, day, 15).at;
    await storedMoveRequest(moved.placeId, to);
    const connection = await prisma.calendarConnection.create({ data: {
      userId: sample.coach.id, providerAccountId: `busy-${sample.coach.id}-${day}`, providerEmail: 'coach@sample.test', accessTokenCiphertext: 'x', accessTokenExpiresAt: new Date(), busyCheckEnabled: true,
      busyIntervals: { create: { startAt: to, endAt: new Date(Date.parse(to) + 3_600_000), expiresAt: new Date(Date.now() + 600_000) } },
    } });
    try {
      const answer = await coach.post(manage(`/places/${moved.placeId}/accept`)).send({});
      expect(answer.status).toBe(200);
      expect(answer.body).toMatchObject({ startAt: to });
    } finally { await prisma.calendarConnection.delete({ where: { id: connection.id } }); }
  });
});

describe('a move nobody answered', () => {
  it('no longer stops the player moving it, before anything sweeps it', async () => {
    const moved = await session(10);
    await storedMoveRequest(moved.placeId, clubHour(sample, day, 15).at, new Date(Date.now() - 25 * 3_600_000));
    expect(await mine(player, moved.placeId)).toMatchObject({ canMove: true, moveToStartAt: null });
    const again = await moveNow(moved.placeId, clubHour(sample, day, 16).at);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ moveToStartAt: null, startAt: clubHour(sample, day, 16).at });
    expect(await prisma.place.findUniqueOrThrow({ where: { id: moved.placeId } })).toMatchObject({ moveToStartAt: null, moveRequestedAt: null });
  });
});


describe('the club’s own clock, far from the server’s', () => {
  let far: SampleClub; let farPlayer: Agent; let farOwner: Agent;
  const at = (days: number, minute: number) => {
    const date = DateTime.now().setZone('Pacific/Honolulu').plus({ days }).toISODate()!;
    return { date, at: atClubMinute({ timezone: 'Pacific/Honolulu' }, date, minute).toISOString() };
  };
  const quoteFor = (startAt: string, minutes = 60) => farPlayer.post(`/api/clubs/${far.club.slug}/quote`).send({ target: { kind: 'TABLE', outletId: far.outlet.id, startAt, minutes, tableId: far.tables[0]!.id, tierId: null } });
  const slotsOn = async (date: string, minutes = 60) => (await farPlayer.get(`/api/public/clubs/${far.club.slug}/outlets/${far.outlet.id}/table-slots`).query({ date, minutes })).body as TableSlots;
  const local = (iso: string) => DateTime.fromISO(iso, { zone: 'Pacific/Honolulu' }).toFormat('HH:mm');
  beforeAll(async () => {
    far = await prisma.$transaction(tx => createSampleClub(tx));
    await prisma.business.update({ where: { id: far.club.id }, data: { timezone: 'Pacific/Honolulu', advanceDays: 10 } });
    [farPlayer, farOwner] = await Promise.all([signIn(far.player), signIn(far.owner)]);
  });

  it('offers the last start that still ends by closing, and no later one', async () => {
    const { date } = at(3, 0);
    const starts = (await slotsOn(date)).slots.map(slot => local(slot.startAt));
    expect([starts[0], starts.at(-1)]).toEqual(['08:00', '21:00']);
    expect((await quoteFor(at(3, 21 * 60).at)).status).toBe(200);
    const late = await quoteFor(at(3, 21 * 60 + 30).at);
    expect([late.status, late.body.code]).toEqual([409, 'TIME_NOT_BOOKABLE']);
  });
  it('books across midnight when both days are open, priced by each half hour’s own day', async () => {
    const { date, at: start } = at(4, 23 * 60 + 30);
    const next = DateTime.fromISO(date, { zone: 'Pacific/Honolulu' }).plus({ days: 1 });
    await prisma.openingHour.deleteMany({ where: { outletId: far.outlet.id } });
    await prisma.openingHour.createMany({ data: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ outletId: far.outlet.id, weekday, startMinute: 0, endMinute: 1440 })) });
    // Only the early hours of the next day are peak.
    await prisma.peakPrice.create({ data: { tierId: far.tiers.normal.id, weekdays: [next.weekday % 7], startMinute: 0, endMinute: 360, hourlyPrice: 2400 } });
    try {
      expect((await slotsOn(date, 90)).slots.map(slot => local(slot.startAt))).toContain('23:30');
      const quote = await quoteFor(start, 90);
      expect(quote.body).toMatchObject({ price: 600 + 2400 });
      const made = await farPlayer.post(`/api/clubs/${far.club.slug}/bookings`).send({ method: 'CREDITS', idempotencyKey: retryKey(), target: { kind: 'TABLE', outletId: far.outlet.id, startAt: start, minutes: 90, tableId: far.tables[0]!.id, tierId: null }, expectedPrice: 3000 });
      expect(made.status).toBe(201);
      // The half hour after it, on the next day, is still free on that table.
      const after = (await slotsOn(next.toISODate()!, 60)).slots.find(slot => local(slot.startAt) === '01:00');
      expect(after?.freeTableIds).toContain(far.tables[0]!.id);
    } finally {
      await prisma.peakPrice.deleteMany({ where: { tierId: far.tiers.normal.id } });
      await prisma.openingHour.deleteMany({ where: { outletId: far.outlet.id } });
      await prisma.openingHour.createMany({ data: [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ outletId: far.outlet.id, weekday, startMinute: 480, endMinute: 1320 })) });
    }
  });
  it('lets people book on the last day of the advance limit, in the club’s calendar', async () => {
    expect((await quoteFor(at(10, 20 * 60).at)).status).toBe(200);
    const beyond = await quoteFor(at(11, 9 * 60).at);
    expect([beyond.status, beyond.body.code]).toEqual([409, 'TIME_NOT_BOOKABLE']);
    expect((await slotsOn(at(11, 0).date)).slots).toEqual([]);
  });
  it('reads weekday 0 as Sunday', async () => {
    const sunday = DateTime.now().setZone('Pacific/Honolulu').plus({ days: 2 }).startOf('week').plus({ days: 6 }).toISODate()!;
    await prisma.openingHour.updateMany({ where: { outletId: far.outlet.id, weekday: 0 }, data: { startMinute: 600, endMinute: 720 } });
    try {
      expect((await slotsOn(sunday)).slots.map(slot => local(slot.startAt))).toEqual(['10:00', '10:30', '11:00']);
    } finally { await prisma.openingHour.updateMany({ where: { outletId: far.outlet.id, weekday: 0 }, data: { startMinute: 480, endMinute: 1320 } }); }
  });
  it('keeps weekly staff bookings at the same wall-clock time across a clock change', async () => {
    await prisma.business.update({ where: { id: far.club.id }, data: { timezone: 'America/New_York' } });
    try {
      const first = atClubMinute({ timezone: 'America/New_York' }, '2027-02-26', 19 * 60).toISOString();
      const made = await farOwner.post(`/api/clubs/${far.club.slug}/manage/bookings`).send({
        kind: 'TABLE', outletId: far.outlet.id, startAt: first, minutes: 60, tableIds: [far.tables[1]!.id], weeks: 4, notes: '', for: { walkIn: 'Weekly Walker' }, method: 'FREE',
      });
      expect(made.status).toBe(201);
      const starts = (made.body.bookings as Array<{ startAt: string }>).map(row => DateTime.fromISO(row.startAt, { zone: 'America/New_York' }).toFormat('ccc HH:mm'));
      expect(starts).toEqual(['Fri 19:00', 'Fri 19:00', 'Fri 19:00', 'Fri 19:00']);
    } finally { await prisma.business.update({ where: { id: far.club.id }, data: { timezone: 'Pacific/Honolulu' } }); }
  });
});

describe('exact limits', () => {
  const club = { timezone: 'Asia/Singapore', noticeMinutes: 120, advanceDays: 14, tableCancelHours: 72, classCancelHours: 24, coachingCancelHours: 24 } as unknown as Business;
  const now = new Date('2026-12-07T01:00:00.000Z');
  it('takes a start exactly at the notice limit, and not one half hour sooner', () => {
    expect(isBookableTime(club, new Date('2026-12-07T03:00:00.000Z'), now)).toBe(true);
    expect(isBookableTime(club, new Date('2026-12-07T02:30:00.000Z'), now)).toBe(false);
  });
  it('gives everything back until the very moment of the limit', () => {
    const startAt = new Date('2026-12-10T01:00:00.000Z');
    const booking = { kind: 'TABLE', business: club, startAt } as unknown as FullBooking;
    const until = freeCancelUntil(club, 'TABLE', startAt, 72);
    expect(until.toISOString()).toBe('2026-12-07T01:00:00.000Z');
    expect(comesBack(booking, { status: 'CONFIRMED', cancelHours: 72 }, until)).toBe(true);
    expect(comesBack(booking, { status: 'CONFIRMED', cancelHours: 72 }, new Date(until.getTime() + 1))).toBe(false);
  });
  it('ends a request after 24 hours or 2 hours before the start, whichever is sooner', () => {
    expect(answerBy(new Date('2026-12-09T01:00:00.000Z'), now).toISOString()).toBe('2026-12-08T01:00:00.000Z');
    expect(answerBy(new Date('2026-12-07T10:00:00.000Z'), now).toISOString()).toBe('2026-12-07T08:00:00.000Z');
  });
});

describe('another club’s ids', () => {
  it('answer 404 on every booking route, and nothing changes', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const otherOwner = await signIn(other.owner);
    const theirs = await (await signIn(other.player)).post(`/api/clubs/${other.club.slug}/bookings`).send({ method: 'CREDITS', idempotencyKey: retryKey(), target: tableTarget(other, clubHour(other, day, 10).at), expectedPrice: 1200 });
    const theirPlace = theirs.body.placeId as string;
    const theirBooking = (await prisma.place.findUniqueOrThrow({ where: { id: theirPlace } })).bookingId;
    const ours = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at), expectedPrice: 1200 });
    const ourBooking = (await prisma.place.findUniqueOrThrow({ where: { id: ours.placeId } })).bookingId;
    const statuses = await Promise.all([
      owner.get(manage(`/bookings/${theirBooking}`)),
      owner.post(manage(`/bookings/${theirBooking}/move`)).send({ startAt: clubHour(sample, day, 12).at, tableIds: [sample.tables[0]!.id], series: false }),
      owner.post(manage(`/bookings/${ourBooking}/move`)).send({ startAt: clubHour(sample, day, 12).at, tableIds: [other.tables[0]!.id], series: false }),
      owner.get(manage(`/bookings/${theirBooking}/cancel`)),
      owner.post(manage(`/bookings/${theirBooking}/cancel`)).send({ reason: '', series: false }),
      owner.patch(manage(`/bookings/${theirBooking}`)).send({ notes: 'x' }),
      owner.post(manage(`/places/${theirPlace}/cancel`)).send({ reason: '', giveBack: true }),
      owner.post(manage(`/places/${theirPlace}/accept`)).send({}),
      owner.post(manage(`/places/${theirPlace}/decline`)).send({ reason: '' }),
      owner.post(manage(`/places/${theirPlace}/attendance`)).send({ attendance: 'PRESENT' }),
      owner.post(manage(`/bookings/${theirBooking}/places`)).send({ idempotencyKey: retryKey(), for: { walkIn: 'Nobody' }, method: 'FREE' }),
      owner.post(manage('/bookings')).send({ kind: 'TABLE', outletId: other.outlet.id, startAt: clubHour(sample, day, 14).at, minutes: 60, tableIds: [other.tables[0]!.id], weeks: 1, notes: '', for: { walkIn: 'Nobody' }, method: 'FREE' }),
      owner.post(manage('/bookings')).send({ kind: 'TABLE', outletId: sample.outlet.id, startAt: clubHour(sample, day, 14).at, minutes: 60, tableIds: [sample.tables[0]!.id], weeks: 1, notes: '', for: { userId: other.player.id }, method: 'FREE' }),
      player.get(`/api/me/bookings/${theirPlace}`),
      player.post(`/api/me/bookings/${theirPlace}/cancel`).send({ revision: 'x', expectedCreditsBack: 0, expectedLateCancel: false }),
      player.post(`/api/me/bookings/${theirPlace}/move`).send({ revision: 'x', startAt: clubHour(sample, day, 12).at, expectedPrice: 1200 }),
      player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: tableTarget(other, clubHour(sample, day, 12).at) }),
      player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: { ...tableTarget(sample, clubHour(sample, day, 12).at), tableId: other.tables[0]!.id } }),
      player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: { kind: 'CLASS', bookingId: theirBooking } }),
      player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: { ...coachingTarget(sample, clubHour(sample, day, 12).at), memberId: other.coachMember.id } }),
    ]);
    expect(statuses.map(response => response.status)).toEqual(statuses.map(() => 404));
    expect(await prisma.place.findUniqueOrThrow({ where: { id: theirPlace } })).toMatchObject({ status: 'CONFIRMED', attendance: 'UNMARKED' });
    expect((await otherOwner.get(`/api/clubs/${other.club.slug}/manage/bookings/${theirBooking}`)).body).toMatchObject({ notes: '', places: [{ status: 'CONFIRMED' }] });
  });
  it('a signed-out request is refused with SIGNED_OUT before anything is booked', async () => {
    const { signedOut } = await import('./helpers/session.js');
    const before = await prisma.place.count();
    const answer = await signedOut.post(`/api/clubs/${sample.club.slug}/bookings`).send({ method: 'CREDITS', idempotencyKey: retryKey(), target: tableTarget(sample, clubHour(sample, day, 16).at), expectedPrice: 1200 });
    expect([answer.status, answer.body.code]).toEqual([401, 'SIGNED_OUT']);
    expect(await prisma.place.count()).toBe(before);
  });
});

describe('moving a table without naming one', () => {
  it('lands on the table its quote showed when its own is taken then', async () => {
    const from = clubHour(sample, day, 10).at; const to = clubHour(sample, day, 19).at;
    const moved = await booked(player, { target: tableTarget(sample, from, 0), expectedPrice: 1200 });
    const stranger = await newPerson('Table Taker'); await topUp(stranger.id, 5000);
    await booked(await signIn(stranger), { target: tableTarget(sample, to, 0), expectedPrice: 1200 });
    const quote = await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ moving: moved.placeId, target: { ...tableTarget(sample, to, null), tierId: sample.tiers.normal.id } });
    expect(quote.body.table).toMatchObject({ number: 2 });
    const answer = await player.post(`/api/me/bookings/${moved.placeId}/move`).send(await reviewedMove(player, moved.placeId, { startAt: to, expectedPrice: quote.body.price }));
    expect([answer.status, answer.body.tables]).toMatchObject([200, [{ number: 2 }]]);
  });
});

describe('a late 1-1 cancellation the club gives back', () => {
  /** A confirmed 1-1 an hour from tomorrow's start, which is always late for a limit of 48 hours. */
  async function lateSession(hour: number) {
    const made = await session(hour);
    const booking = await prisma.booking.findFirstOrThrow({ where: { places: { some: { id: made.placeId } } } });
    await prisma.booking.update({ where: { id: booking.id }, data: { startAt: clubHour(sample, 1, hour).at, endAt: clubHour(sample, 1, hour + 1).at } });
    await prisma.place.update({ where: { id: made.placeId }, data: { cancelHours: 48 } });
    return { placeId: made.placeId, bookingId: booking.id };
  }
  it('still pays the coach, whether staff give it back while cancelling or afterwards', async () => {
    await prisma.business.update({ where: { id: sample.club.id }, data: { coachingCancelHours: 48 } });
    try {
      const atOnce = await lateSession(10);
      const before = await balanceOf(sample, sample.player.id);
      await owner.post(manage(`/places/${atOnce.placeId}/cancel`)).send({ reason: 'Sick', giveBack: true }).expect(200);
      expect(await balanceOf(sample, sample.player.id)).toBe(before + 8000);
      const afterwards = await lateSession(13);
      await owner.post(manage(`/places/${afterwards.placeId}/cancel`)).send({ reason: 'Sick', giveBack: false }).expect(200);
      await owner.post(manage(`/places/${afterwards.placeId}/cancel`)).send({ reason: '', giveBack: true }).expect(200);
      const due = async (id: string) => (await prisma.booking.findUniqueOrThrow({ where: { id } })).coachPayDue;
      expect([await due(atOnce.bookingId), await due(afterwards.bookingId)]).toEqual([true, true]);
      expect((await noticesTo(sample.coach.id)).filter(notice => notice.title === 'Pat Player cancelled').slice(-2).map(notice => notice.body.endsWith('It was a late cancellation.'))).toEqual([true, true]);
    } finally { await prisma.business.update({ where: { id: sample.club.id }, data: { coachingCancelHours: 24 } }); }
  });
});

describe('coach pay a money person decided', () => {
  it('stays as they set it when attendance is marked afterwards', async () => {
    await prisma.business.update({ where: { id: sample.club.id }, data: { payCoachForLateCancel: false } });
    try {
      const made = await session(10);
      const booking = await prisma.booking.findFirstOrThrow({ where: { places: { some: { id: made.placeId } } } });
      // It has ended.
      await prisma.booking.update({ where: { id: booking.id }, data: { startAt: new Date(Date.now() - 3 * 3_600_000), endAt: new Date(Date.now() - 2 * 3_600_000) } });
      await owner.patch(manage(`/bookings/${booking.id}`)).send({ coachPayDue: false }).expect(200);
      const mark = (attendance: string) => coach.post(manage(`/places/${made.placeId}/attendance`)).send({ attendance }).expect(200);
      await mark('ABSENT'); await mark('PRESENT');
      expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).coachPayDue).toBe(false);
    } finally { await prisma.business.update({ where: { id: sample.club.id }, data: { payCoachForLateCancel: true } }); }
  });
});

describe('reminder emails', () => {
  const guardOf = (deliveryKey: string) => prisma.outboundDelivery.findFirstOrThrow({ where: { dedupeKey: deliveryKey } });
  const stillGoes = async (key: string, userId: string) => {
    const delivery = await guardOf(key);
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    return suppressionFor(prisma, { recipientEmail: delivery.recipientEmail, recipientUserId: userId }, deliveryGuardFrom(delivery.payload as Record<string, unknown>)!);
  };
  it('still reach the coach when one player leaves the class, and a parent whose child still goes', async () => {
    const emailWas = config.email.enabled; config.email.enabled = true;
    try {
      const startAt = new Date(Date.now() + 20 * 3_600_000);
      const parent = await newPerson('Class Parent'); const other = await newPerson('Class Other');
      const old = new Date(Date.now() - 72 * 3_600_000);
      const booking = await prisma.booking.create({ data: {
        businessId: sample.club.id, outletId: sample.outlet.id, kind: 'CLASS', classTypeId: sample.classType.id, capacity: 6, startAt, endAt: new Date(startAt.getTime() + 2 * 3_600_000),
        coachMemberId: sample.coachMember.id, coachUserId: sample.coach.id, tables: { create: [{ tableId: sample.tables[6]!.id, startAt, endAt: startAt }] },
        places: { create: [
          { userId: other.id, status: 'CONFIRMED', method: 'FREE', price: 0, createdAt: old },
          { userId: parent.id, status: 'CONFIRMED', method: 'FREE', price: 0, createdAt: new Date(old.getTime() + 1) },
          { userId: parent.id, guestName: 'Child', status: 'CONFIRMED', method: 'FREE', price: 0, createdAt: new Date(old.getTime() + 2) },
        ] },
      }, include: { places: { orderBy: { createdAt: 'asc' } } } });
      await sendReminders(new Date(), 200);
      // The first player and the parent themselves leave before the emails go out.
      await prisma.place.updateMany({ where: { id: { in: [booking.places[0]!.id, booking.places[1]!.id] } }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: 'PLAYER' } });
      const key = `reminder:${booking.id}:${startAt.toISOString()}`;
      expect(await stillGoes(`coach-${key}`, sample.coach.id)).toBeNull();
      const parentEmail = await prisma.outboundDelivery.findFirstOrThrow({ where: { dedupeKey: key, recipientUserId: parent.id } });
      expect(await suppressionFor(prisma, { recipientEmail: parentEmail.recipientEmail, recipientUserId: parent.id }, deliveryGuardFrom(parentEmail.payload as Record<string, unknown>)!)).toBeNull();
      // Another coach takes the class over: the old coach's reminder no longer goes.
      const other2 = await newPerson('Other Coach');
      await prisma.booking.update({ where: { id: booking.id }, data: { coachUserId: other2.id } });
      expect(await stillGoes(`coach-${key}`, sample.coach.id)).toBe('NO_LONGER_RELEVANT');
      await prisma.booking.update({ where: { id: booking.id }, data: { coachUserId: sample.coach.id } });
      expect(await stillGoes(`coach-${key}`, sample.coach.id)).toBeNull();
      // Once the class itself is called off, neither goes.
      await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
      await prisma.place.update({ where: { id: booking.places[2]!.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: 'CLUB' } });
      expect(await stillGoes(`coach-${key}`, sample.coach.id)).toBe('NO_LONGER_RELEVANT');
      expect(await suppressionFor(prisma, { recipientEmail: parentEmail.recipientEmail, recipientUserId: parent.id }, deliveryGuardFrom(parentEmail.payload as Record<string, unknown>)!)).toBe('NO_LONGER_RELEVANT');
    } finally { config.email.enabled = emailWas; }
  });
});

describe('several tables', () => {
  it('are each called by their kind and number', () => {
    const normal = { name: 'Normal' }; const premium = { name: 'Premium' };
    expect(tablesName([{ number: 3, tier: normal }])).toBe('Normal Table 3');
    expect(tablesName([{ number: 3, tier: normal }, { number: 4, tier: normal }, { number: 5, tier: premium }])).toBe('Normal Table 3, Normal Table 4 and Premium Table 5');
    expect(tablesName([])).toBe('No table');
  });
});
