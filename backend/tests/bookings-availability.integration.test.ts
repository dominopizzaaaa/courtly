import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app } from '../src/app.js';
import type { CoachingSlots, OpenDates, Quote, TableSlots } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedMove } from './helpers/booking-review.js';
import { clubHour, coachingTarget, newPerson, tableTarget } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

let sample: SampleClub;
beforeAll(async () => { sample = await prisma.$transaction(tx => createSampleClub(tx)); });
afterAll(() => prisma.$disconnect());

const hold = (startAt: string, hours: number, tables: number[], extra: object = {}) => prisma.booking.create({ data: {
  businessId: sample.club.id, outletId: sample.outlet.id, kind: 'BLOCK', startAt, endAt: new Date(Date.parse(startAt) + hours * 3_600_000),
  tables: { create: tables.map(index => ({ tableId: sample.tables[index]!.id, startAt, endAt: startAt })) }, ...extra,
} });
const slots = async (date: string, minutes = 60, tierId?: string, slug = sample.club.slug, outletId = sample.outlet.id) =>
  (await request(app).get(`/api/public/clubs/${slug}/outlets/${outletId}/table-slots`).query({ date, minutes, ...(tierId ? { tierId } : {}) })).body as TableSlots;
const coachSlots = async (date: string) => (await request(app).get(`/api/public/clubs/${sample.club.slug}/coaching-slots`)
  .query({ coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, outletId: sample.outlet.id, date })).body as CoachingSlots;

describe('table times', () => {
  it('offers every half hour the club is open, with the tables that are free', async () => {
    const { date, at } = clubHour(sample, 3, 10);
    await hold(at, 1, [0, 1, 2, 3]);
    const day = await slots(date);
    expect(day.slots[0]!.startAt).toBe(clubHour(sample, 3, 8).at);
    expect(day.slots.at(-1)!.startAt).toBe(clubHour(sample, 3, 21).at);
    expect(day.slots).toHaveLength(27);
    expect(day.slots.find(slot => slot.startAt === at)!.freeTableIds).toEqual(sample.tables.slice(4).map(table => table.id));
    const normal = await slots(date, 60, sample.tiers.normal.id);
    expect(normal.slots.find(slot => slot.startAt === at)!.freeTableIds).toEqual([]);
    // 9:30 to 10:30 runs into it, and 11:00 is free again.
    expect(normal.slots.filter(slot => !slot.freeTableIds.length)).toHaveLength(3);
  });
  it('respects closures, notice, the advance limit and the allowed lengths', async () => {
    const { date, at } = clubHour(sample, 4, 8);
    const closure = await prisma.closure.create({ data: { outletId: sample.outlet.id, startAt: at, endAt: clubHour(sample, 4, 22).at, reason: 'Holiday' } });
    expect((await slots(date)).slots).toEqual([]);
    await prisma.closure.delete({ where: { id: closure.id } });
    expect((await slots(clubHour(sample, 61, 8).date)).slots).toEqual([]);
    expect((await slots(clubHour(sample, 60, 8).date)).slots.length).toBeGreaterThan(0);
    expect((await slots(clubHour(sample, -1, 8).date)).slots).toEqual([]);
    const tooLong = await request(app).get(`/api/public/clubs/${sample.club.slug}/outlets/${sample.outlet.id}/table-slots`).query({ date, minutes: 240 });
    expect([tooLong.status, tooLong.body.error]).toEqual([400, 'Bookings are 1 to 3 hours, in half hours.']);
  });
  it('says which dates still have room', async () => {
    const full = clubHour(sample, 6, 0);
    await hold(full.at, 24, [7]);
    const answer = (await request(app).get(`/api/public/clubs/${sample.club.slug}/open-dates`)
      .query({ outletId: sample.outlet.id, minutes: 60, tierId: sample.tiers.private.id, from: clubHour(sample, 5, 0).date, days: 3 })).body as OpenDates;
    expect(answer.dates).toEqual([5, 6, 7].map(days => ({ date: clubHour(sample, days, 0).date, open: days !== 6 })));
  });
  it('shows times and dates at a staff-chosen length only to the player moving it', async () => {
    const [owner, player] = await Promise.all([signIn(sample.owner), signIn(sample.player)]);
    const { date, at } = clubHour(sample, 20, 10);
    const minutes = sample.club.maxBookingMinutes + 60;
    const tableId = sample.tables[7]!.id;
    const { body } = await owner.post(`/api/clubs/${sample.club.slug}/manage/bookings`).send({
      kind: 'TABLE', outletId: sample.outlet.id, startAt: at, minutes, tableIds: [tableId],
      weeks: 1, notes: '', for: { userId: sample.player.id }, method: 'FREE',
    }).expect(201);
    const { id: placeId } = await prisma.place.findFirstOrThrow({ where: { bookingId: body.bookings[0].id, userId: sample.player.id } });
    const path = `/api/public/clubs/${sample.club.slug}`;
    const later = clubHour(sample, 20, 11).at;
    const slotPath = `${path}/outlets/${sample.outlet.id}/table-slots`;
    const datePath = `${path}/open-dates`;
    const common = { moving: placeId, minutes };
    for (const [url, query] of [[slotPath, { date }], [datePath, { outletId: sample.outlet.id, from: date, days: 1 }]] as const) {
      await request(app).get(url).query({ ...query, ...common }).expect(400);
      await owner.get(url).query({ ...query, ...common }).expect(400);
      await player.get(url).query({ ...query, ...common, minutes: minutes + 30 }).expect(400);
    }
    const listed = await player.get(slotPath).query({ date, ...common }).expect(200);
    expect((listed.body as TableSlots).slots).toContainEqual({ startAt: later, freeTableIds: [tableId] });
    const dates = await player.get(datePath).query({ outletId: sample.outlet.id, from: date, days: 1, ...common }).expect(200);
    expect(dates.body.dates).toEqual([{ date, open: true }]);
    await player.post(`/api/me/bookings/${placeId}/move`).send(await reviewedMove(player, placeId, { startAt: later, minutes, expectedPrice: 0 })).expect(200);
  });
  it('ignores a hold that has run out before anything sweeps it', async () => {
    const { date, at } = clubHour(sample, 8, 12);
    const booking = await hold(at, 1, [0], { kind: 'TABLE' });
    const place = await prisma.place.create({ data: { businessId: sample.club.id, bookingId: booking.id, userId: sample.player.id, status: 'AWAITING_PAYMENT', method: 'CARD', price: 1200, holdExpiresAt: new Date(Date.now() + 60_000) } });
    const isFree = async () => (await slots(date)).slots.find(slot => slot.startAt === at)!.freeTableIds.includes(sample.tables[0]!.id);
    expect(await isFree()).toBe(false);
    await prisma.place.update({ where: { id: place.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    expect(await isFree()).toBe(true);
  });
  it('keeps clubs apart', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const path = (slug: string, outletId: string) => request(app).get(`/api/public/clubs/${slug}/outlets/${outletId}/table-slots`).query({ date: clubHour(sample, 3, 8).date, minutes: 60 });
    expect((await path(sample.club.slug, other.outlet.id)).status).toBe(404);
    await prisma.business.update({ where: { id: other.club.id }, data: { status: 'SUSPENDED' } });
    expect((await path(other.club.slug, other.outlet.id)).status).toBe(404);
  });
});

it('follows the club’s clock through a clock change', async () => {
  const london = await prisma.$transaction(tx => createSampleClub(tx));
  await prisma.business.update({ where: { id: london.club.id }, data: { timezone: 'Europe/London', advanceDays: 365 } });
  // The next last Sunday of March: 8 am is 7 am UTC that day, 8 am UTC the day before.
  const year = new Date().getUTCMonth() >= 2 ? new Date().getUTCFullYear() + 1 : new Date().getUTCFullYear();
  const lastDay = new Date(Date.UTC(year, 2, 31));
  const sunday = new Date(lastDay.getTime() - lastDay.getUTCDay() * 86_400_000).toISOString().slice(0, 10);
  const saturday = new Date(Date.parse(sunday) - 86_400_000).toISOString().slice(0, 10);
  expect((await slots(saturday, 60, undefined, london.club.slug, london.outlet.id)).slots[0]!.startAt).toBe(`${saturday}T08:00:00.000Z`);
  expect((await slots(sunday, 60, undefined, london.club.slug, london.outlet.id)).slots[0]!.startAt).toBe(`${sunday}T07:00:00.000Z`);
});

describe('coach times', () => {
  const has = async (date: string, at: string) => (await coachSlots(date)).slots.some(slot => slot.startAt === at);
  it('hides times the coach teaches at another club or plays themselves, but not a guest’s booking', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const there = await prisma.clubMember.create({ data: { businessId: other.club.id, userId: sample.coach.id, isCoach: true } });
    const teach = clubHour(sample, 9, 10); const play = clubHour(sample, 9, 14); const child = clubHour(sample, 9, 18);
    expect([await has(teach.date, teach.at), await has(play.date, play.at), await has(child.date, child.at)]).toEqual([true, true, true]);
    await prisma.booking.create({ data: {
      businessId: other.club.id, outletId: other.outlet.id, kind: 'COACHING', coachingTypeId: other.coachingType.id, coachMemberId: there.id, coachUserId: sample.coach.id, startAt: teach.at, endAt: new Date(Date.parse(teach.at) + 3_600_000),
      places: { create: { userId: other.player.id, status: 'CONFIRMED', method: 'FREE', price: 0 } },
    } });
    for (const [at, guestName] of [[play.at, ''], [child.at, 'Kid']] as const) await hold(at, 1, [7], {
      kind: 'TABLE', places: { create: { userId: sample.coach.id, guestName, status: 'CONFIRMED', method: 'FREE', price: 0 } },
    });
    expect([await has(teach.date, teach.at), await has(play.date, play.at), await has(child.date, child.at)]).toEqual([false, false, true]);
  });
  it('uses Google busy times only while they are fresh', async () => {
    const { date, at } = clubHour(sample, 10, 10);
    const connection = await prisma.calendarConnection.create({ data: {
      userId: sample.coach.id, providerAccountId: `busy-${sample.coach.id}`, providerEmail: 'coach@sample.test', accessTokenCiphertext: 'x', accessTokenExpiresAt: new Date(), busyCheckEnabled: true,
      busyIntervals: { create: { startAt: at, endAt: new Date(Date.parse(at) + 3_600_000), expiresAt: new Date(Date.now() + 60_000) } },
    } });
    expect(await has(date, at)).toBe(false);
    await prisma.calendarBusyInterval.updateMany({ where: { connectionId: connection.id }, data: { expiresAt: new Date(Date.now() - 1) } });
    expect(await has(date, at)).toBe(true);
    await prisma.calendarConnection.delete({ where: { id: connection.id } });
  });
  it('needs a suitable table, and only the club’s own notice: nobody waits for the coach to answer', async () => {
    await prisma.coachingType.update({ where: { id: sample.coachingType.id }, data: { tierId: sample.tiers.private.id } });
    const { date, at } = clubHour(sample, 11, 10);
    expect(await has(date, at)).toBe(true);
    await hold(at, 1, [7]);
    expect(await has(date, at)).toBe(false);
    await prisma.coachingType.update({ where: { id: sample.coachingType.id }, data: { tierId: null } });
    const today = (await coachSlots(clubHour(sample, 0, 0).date)).slots;
    expect(today.every(slot => Date.parse(slot.startAt) > Date.now())).toBe(true);
  });
});

describe('quotes', () => {
  it('price what is booked and list the ways to pay, best first', async () => {
    const player = await signIn(sample.player);
    const { at } = clubHour(sample, 12, 10);
    const quote = async (target: object) => (await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target })).body as Quote;
    expect(await quote(tableTarget(sample, at, 4, 90))).toMatchObject({
      price: 2100, table: { number: 5 }, needsApproval: null, methods: [{ method: 'CREDITS', balance: 20000, enough: true }], freeCancelUntil: new Date(Date.parse(at) - 72 * 3_600_000).toISOString(),
    });
    // "Any free table" takes the cheapest.
    expect(await quote(tableTarget(sample, at, null))).toMatchObject({ price: 1200, table: { number: 1 } });
    expect(await quote(coachingTarget(sample, at))).toMatchObject({ price: 8000, table: null, needsApproval: null });
    const newcomer = await signIn(await newPerson('New Comer'));
    expect((await newcomer.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: tableTarget(sample, at) })).body.methods).toEqual([{ method: 'CREDITS', balance: 0, enough: false }]);
  });
  it('need a sign-in, a live club and the club’s own ids', async () => {
    const { at } = clubHour(sample, 12, 10);
    expect((await request(app).post(`/api/clubs/${sample.club.slug}/quote`).send({ target: tableTarget(sample, at) })).status).toBe(401);
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const player = await signIn(sample.player);
    for (const target of [tableTarget(other, at), { ...tableTarget(sample, at), tableId: other.tables[0]!.id }, { ...coachingTarget(sample, at), memberId: other.coachMember.id }]) {
      expect((await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target })).status).toBe(404);
    }
  });
});
