import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarBooking, CreateBookingInput, MyBooking } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { lockOutlets } from '../src/locks.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { balanceOf, clubHour, newPerson, retryKey, tableTarget } from './helpers/bookings.js';
import { acceptCards, useFakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** Edges of the booking rules found in the QA round of 2026-12-07. */

type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let elsewhere: SampleClub; let player: Agent; let coach: Agent; let owner: Agent;
beforeAll(async () => {
  [sample, elsewhere] = await Promise.all([prisma.$transaction(tx => createSampleClub(tx)), prisma.$transaction(tx => createSampleClub(tx))]);
  [player, coach, owner] = await Promise.all([signIn(sample.player), signIn(sample.coach), signIn(sample.owner)]);
  useFakeStripe();
  await acceptCards(sample);
});
afterEach(() => vi.useRealTimers());
afterAll(() => prisma.$disconnect());

const book = (agent: Agent, input: Partial<CreateBookingInput> & Pick<CreateBookingInput, 'target' | 'expectedPrice'>, club = sample) =>
  agent.post(`/api/clubs/${club.club.slug}/bookings`).send({ method: 'CREDITS', idempotencyKey: retryKey(), ...input });
const booked = async (...args: Parameters<typeof book>) => {
  const response = await book(...args);
  if (response.status !== 201) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as MyBooking;
};
const quote = (agent: Agent, target: CreateBookingInput['target']) => agent.post(`/api/clubs/${sample.club.slug}/quote`).send({ target });
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
const topUp = (userId: string, amount: number, club = sample) => prisma.$transaction(tx => grantCredits(tx, { businessId: club.club.id, userId }, { amount, source: 'ADMIN', label: 'Test', usableFor: [], expiresAt: null }));
const staffBooks = async (input: object) => {
  const response = await owner.post(manage('/bookings')).send({ outletId: sample.outlet.id, weeks: 1, notes: '', ...input });
  if (response.status !== 201) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return (response.body as { bookings: CalendarBooking[] }).bookings;
};
const aClass = (startAt: string, more: object = {}) => staffBooks({ kind: 'CLASS', startAt, tableIds: [sample.tables[0]!.id], classTypeId: sample.classType.id, memberId: sample.coachMember.id, ...more });

let day = 4;
beforeEach(async () => { day += 1; await topUp(sample.player.id, 20_000); });

describe('staff cancelling for a player', () => {
  it('reads the clock after waiting for the booking, so waiting cannot stretch the free time', async () => {
    const booking = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at), expectedPrice: 1200 });
    const cutoff = Date.parse(booking.freeCancelUntil);
    // Keep this synthetic browser signed in when the test moves the clock.
    await prisma.authSession.updateMany({ where: { userId: sample.owner.id }, data: { lastSeenAt: new Date(cutoff), expiresAt: new Date(cutoff + 86_400_000) } });
    const before = await balanceOf(sample, sample.player.id);

    // Observe PostgreSQL actually waiting, rather than guessing with a sleep.
    let held!: () => void; let release!: () => void;
    const ready = new Promise<void>(resolve => { held = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const blocker = prisma.$transaction(async tx => { await lockOutlets(tx, sample.outlet.id); held(); await gate; }, { timeout: 10_000 });
    await ready;
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(cutoff - 1));
    const answer = Promise.resolve(owner.post(manage(`/places/${booking.placeId}/cancel`)).send({ reason: '', giveBack: false }));
    try {
      await expect.poll(async () => {
        const [row] = await prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'`;
        return Number(row!.count);
      }, { timeout: 3000 }).toBeGreaterThan(0);
      vi.setSystemTime(new Date(cutoff + 1));
    } finally { release(); await blocker; }

    expect((await answer).status).toBe(200);
    vi.useRealTimers();
    expect(await prisma.place.findUniqueOrThrow({ where: { id: booking.placeId } })).toMatchObject({ status: 'CANCELLED', lateCancel: true });
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
  });
});

describe('moving the later dates of a series', () => {
  it('is not stopped by a request to a stand-in coach at another club that nobody answered in time', async () => {
    const standIn = await newPerson('Stan Standin');
    const here = await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: standIn.id, isCoach: true } });
    const there = await prisma.clubMember.create({ data: { businessId: elsewhere.club.id, userId: standIn.id, isCoach: true } });
    const [first, second] = await aClass(clubHour(sample, day, 10).at, { weeks: 2 });
    await owner.post(manage(`/bookings/${second!.id}/move`)).send({ startAt: second!.startAt, tableIds: [sample.tables[0]!.id], memberId: here.id, series: false }).expect(200);

    // Where the second date is about to go, the stand-in has a request that ran out.
    const later = (at: string) => new Date(Date.parse(at) + 3 * 3_600_000).toISOString();
    const asker = await newPerson('Ann Asker');
    await topUp(asker.id, 8000, elsewhere);
    const request = await booked(await signIn(asker), { expectedPrice: 8000, target: { kind: 'COACHING', coachingTypeId: elsewhere.coachingType.id, memberId: there.id, outletId: elsewhere.outlet.id, startAt: later(second!.startAt) } }, elsewhere);
    await prisma.place.update({ where: { id: request.placeId }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });

    await owner.post(manage(`/bookings/${first!.id}/move`)).send({ startAt: later(first!.startAt), tableIds: [sample.tables[0]!.id], series: true }).expect(200);
    const moved = await prisma.booking.findMany({ where: { id: { in: [first!.id, second!.id] } }, orderBy: { startAt: 'asc' } });
    expect(moved.map(row => row.startAt.toISOString())).toEqual([later(first!.startAt), later(second!.startAt)]);
    expect(moved[1]!.coachUserId).toBe(standIn.id);
    // The request that ran out gave its credits back.
    expect(await prisma.place.findUniqueOrThrow({ where: { id: request.placeId } })).toMatchObject({ status: 'CANCELLED', cancelledBy: 'SYSTEM' });
    expect(await balanceOf(elsewhere, asker.id)).toBe(8000);
  });

  it('says that dates would run into each other, not that someone took the time', async () => {
    const at = clubHour(sample, day, 10).at;
    const eightDays = 8 * 24 * 60;
    const block = { kind: 'BLOCK', outletId: sample.outlet.id, startAt: at, tableIds: [sample.tables[7]!.id], notes: '', title: 'Works' };
    const tooLong = await owner.post(manage('/bookings')).send({ ...block, minutes: eightDays, weeks: 2 }).expect(400);
    expect(tooLong.body).toMatchObject({ error: expect.stringContaining('run into the next') });
    expect(tooLong.body.code).toBeUndefined();
    expect(await prisma.booking.count({ where: { businessId: sample.club.id, kind: 'BLOCK' } })).toBe(0);
    // One date that long is fine, and so is a week of it every week.
    await owner.post(manage('/bookings')).send({ ...block, minutes: 7 * 24 * 60, weeks: 2 }).expect(201);

    const [first] = await staffBooks({ ...block, tableIds: [sample.tables[6]!.id], minutes: 60, weeks: 3 });
    const stretched = await owner.post(manage(`/bookings/${first!.id}/move`)).send({ startAt: at, minutes: eightDays, tableIds: [sample.tables[6]!.id], series: true }).expect(400);
    expect(stretched.body.code).toBeUndefined();
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: first!.id } })).endAt.getTime() - Date.parse(at)).toBe(3_600_000);
  });
});

describe('a no-show marked by mistake', () => {
  it('owes the coach again once corrected, also when the club changed its rule in between', async () => {
    const setRule = (payCoachForLateCancel: boolean) => prisma.business.update({ where: { id: sample.club.id }, data: { payCoachForLateCancel } });
    await setRule(false);
    try {
      const started = new Date(Math.floor(Date.now() / 1_800_000) * 1_800_000 - 3_600_000).toISOString();
      const [session] = await staffBooks({ kind: 'COACHING', startAt: started, tableIds: [], coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, for: { userId: sample.player.id }, method: 'CREDITS' });
      const due = async () => (await prisma.booking.findUniqueOrThrow({ where: { id: session!.id } })).coachPayDue;
      const mark = (attendance: string) => coach.post(manage(`/places/${session!.places[0]!.id}/attendance`)).send({ attendance }).expect(200);
      await mark('ABSENT');
      expect(await due()).toBe(false);
      await setRule(true);
      await mark('PRESENT');
      expect(await due()).toBe(true);
      // Under the new rule a no-show is paid, and the old rule still stops it.
      await mark('ABSENT');
      expect(await due()).toBe(true);
      await setRule(false);
      await mark('UNMARKED');
      await mark('ABSENT');
      expect(await due()).toBe(false);
    } finally { await setRule(true); }
  });
});

describe('a table that was named', () => {
  it('is quoted as itself when the kind chosen before was another', async () => {
    const at = clubHour(sample, day, 10).at;
    const answer = await quote(player, { ...tableTarget(sample, at, 0), tierId: sample.tiers.premium.id }).expect(200);
    expect(answer.body).toMatchObject({ price: 1200, table: { id: sample.tables[0]!.id, tierId: sample.tiers.normal.id } });
    // The kind still narrows "any free table".
    const any = await quote(player, { ...tableTarget(sample, at, null), tierId: sample.tiers.premium.id }).expect(200);
    expect(any.body).toMatchObject({ price: 1400, table: { tierId: sample.tiers.premium.id } });
  });
});

describe('the last place in a class', () => {
  it('reads as theirs to pay for, not as full, to the person it is held for', async () => {
    const [session] = await aClass(clubHour(sample, day, 10).at);
    await prisma.booking.update({ where: { id: session!.id }, data: { capacity: 1 } });
    const target = { kind: 'CLASS' as const, bookingId: session!.id };
    const held = await booked(player, { target, expectedPrice: 7000, method: 'CARD' });
    expect(held.status).toBe('AWAITING_PAYMENT');

    for (const answer of [await quote(player, target), await book(player, { target, expectedPrice: 7000, method: 'CARD' })]) {
      expect(answer.status).toBe(409);
      expect(answer.body).toMatchObject({ code: 'ALREADY_YOURS', placeId: held.placeId, error: expect.stringContaining('held until you pay') });
    }
    // Anyone else still reads that it is full.
    expect((await quote(owner, target).expect(409)).body.code).toBe('SLOT_TAKEN');
    // A hold that ran out is nobody's: the place can be booked again.
    await prisma.place.update({ where: { id: held.placeId }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    await quote(player, target).expect(200);
    // With a place of their own they come to add a child, and then full is full.
    await booked(player, { target, expectedPrice: 7000 });
    expect((await quote(player, target).expect(409)).body.code).toBe('SLOT_TAKEN');
  });
});

describe('a time nobody could mean', () => {
  it('is refused as not valid on every booking route, and never becomes a server error', async () => {
    const booking = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at), expectedPrice: 1200 });
    const row = await prisma.place.findUniqueOrThrow({ where: { id: booking.placeId } });
    const block = { kind: 'BLOCK', outletId: sample.outlet.id, minutes: 60, tableIds: [sample.tables[7]!.id], title: '', weeks: 1, notes: '' };
    // The last day of year 9999: one more day, or one more week, is past what a date can hold.
    for (const startAt of ['9999-12-31T10:00:00.000Z', '9999-12-30T10:00:00.000Z', '2200-01-01T00:00:00.000Z', '1999-12-31T23:30:00.000Z']) {
      const answers = [
        await quote(player, tableTarget(sample, startAt)),
        await book(player, { target: tableTarget(sample, startAt), expectedPrice: 1200 }),
        await book(player, { target: { kind: 'COACHING', coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, outletId: sample.outlet.id, startAt }, expectedPrice: 8000 }),
        await player.post(`/api/me/bookings/${booking.placeId}/move`).send({ revision: booking.revision, startAt, expectedPrice: 1200 }),
        await owner.post(manage('/bookings')).send({ ...block, startAt, weeks: 52 }),
        await owner.post(manage('/bookings/preview')).send({ ...block, startAt, minutes: 31 * 24 * 60 }),
        await owner.post(manage(`/bookings/${row.bookingId}/move`)).send({ startAt, tableIds: [sample.tables[0]!.id], series: false }),
      ];
      expect(answers.map(answer => [answer.status, answer.body.error])).toEqual(answers.map(() => [400, 'Please choose a valid time.']));
    }
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: row.bookingId } })).startAt.toISOString()).toBe(booking.startAt);
    expect(await prisma.booking.count({ where: { businessId: sample.club.id, kind: 'BLOCK', startAt: { gt: new Date('2100-01-01') } } })).toBe(0);
  });
});

describe('saving a booking with nothing changed', () => {
  it('does not send a player who is confirming a cancellation back to review it', async () => {
    const booking = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at), expectedPrice: 1200 });
    const row = await prisma.place.findUniqueOrThrow({ where: { id: booking.placeId } });
    await coach.patch(manage(`/bookings/${row.bookingId}`)).send({}).expect(200);
    await owner.patch(manage(`/bookings/${row.bookingId}`)).send({ notes: '', notesWere: '' }).expect(200);
    await player.post(`/api/me/bookings/${booking.placeId}/cancel`).send({ revision: booking.revision, expectedCreditsBack: 1200, expectedLateCancel: false }).expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ status: 'CANCELLED', creditsReturned: 1200 }));
    // A real change still does.
    const other = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 12).at), expectedPrice: 1200 });
    const otherRow = await prisma.place.findUniqueOrThrow({ where: { id: other.placeId } });
    await owner.patch(manage(`/bookings/${otherRow.bookingId}`)).send({ notes: 'Left-handed', notesWere: '' }).expect(200);
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: otherRow.bookingId } })).notes).toBe('Left-handed');
  });
});
