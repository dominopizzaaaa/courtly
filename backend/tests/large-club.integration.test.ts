import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { OpenDates, TableSlots } from '../src/contract.js';
import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { clubHour } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

/** A club with years of history and thousands of bookings gets the same answers. */
let sample: SampleClub;
const PLACES = 7000;
beforeAll(async () => {
  config.e2eRateLimitBypass = true;
  sample = await prisma.$transaction(tx => createSampleClub(tx), { timeout: 30_000 });
  const businessId = sample.club.id;
  // Two-hour bookings on every table, one after another, from yesterday on.
  const rows = Array.from({ length: PLACES }, (_, index) => {
    const startAt = new Date(Date.parse(clubHour(sample, -1, 0).at) + Math.floor(index / 7) * 7_200_000);
    return { id: randomUUID(), placeId: randomUUID(), tableId: sample.tables[index % 7]!.id, startAt, endAt: new Date(startAt.getTime() + 7_200_000) };
  });
  await prisma.booking.createMany({ data: rows.map(({ id, startAt, endAt }) => ({ id, businessId, outletId: sample.outlet.id, kind: 'TABLE' as const, startAt, endAt })) });
  await prisma.bookingTable.createMany({ data: rows.map(({ id, tableId, startAt, endAt }) => ({ bookingId: id, tableId, startAt, endAt })) });
  await prisma.place.createMany({ data: rows.map(({ id, placeId }) => ({ id: placeId, businessId, bookingId: id, userId: sample.player.id, status: 'CONFIRMED' as const, method: 'COUNTER' as const, price: 1200 })) });
  await prisma.order.createMany({ data: rows.map(({ placeId }, index) => ({ businessId, userId: sample.player.id, kind: 'PLACE' as const, status: 'PAID' as const, method: 'COUNTER' as const, placeId, description: `Sale ${index}`, snapshot: {}, amount: 1200, currency: 'SGD', paidAt: new Date() })) });
}, 60_000);
afterAll(() => prisma.$disconnect());

it('downloads every sale, once', async () => {
  const owner = await signIn(sample.owner);
  const csv = (await owner.get(`/api/clubs/${sample.club.slug}/manage/orders.csv`).expect(200)).text.trim().split('\r\n');
  expect(csv).toHaveLength(PLACES + 1);
  expect(new Set(csv.slice(1).map(line => line.split(',')[0])).size).toBe(PLACES);
}, 30_000);

it('shows two weeks of its calendar and refuses more', async () => {
  const owner = await signIn(sample.owner);
  const calendar = (days: number) => owner.get(`/api/clubs/${sample.club.slug}/manage/calendar`).query({ from: clubHour(sample, 0, 0).date, to: clubHour(sample, days - 1, 0).date });
  expect((await calendar(14)).body.bookings.length).toBeGreaterThan(1100);
  expect((await calendar(15)).status).toBe(400);
}, 30_000);

it('says a date is open exactly when it has a start time, also across a clock change', async () => {
  await prisma.business.update({ where: { id: sample.club.id }, data: { timezone: 'Europe/London', advanceDays: 365 } });
  const club = `/api/public/clubs/${sample.club.slug}`;
  // Tables 1 to 7 are full for 143 days, so only Table 8 is ever free before then.
  await prisma.booking.create({ data: { businessId: sample.club.id, outletId: sample.outlet.id, kind: 'BLOCK', startAt: clubHour(sample, 2, 0).at, endAt: clubHour(sample, 6, 0).at, tables: { create: [{ tableId: sample.tables[7]!.id, startAt: new Date(), endAt: new Date() }] } } });
  const spring = new Date().getUTCFullYear() + 1;
  for (const [from, days] of [[clubHour(sample, -1, 0).date, 9], [`${spring}-03-24`, 8], [clubHour(sample, 362, 0).date, 7]] as const) {
    const { dates } = (await request(app).get(`${club}/open-dates`).query({ outletId: sample.outlet.id, minutes: 60, from, days }).expect(200)).body as OpenDates;
    expect(dates).toHaveLength(days);
    for (const { date, open } of dates) {
      const { slots } = (await request(app).get(`${club}/outlets/${sample.outlet.id}/table-slots`).query({ date, minutes: 60 }).expect(200)).body as TableSlots;
      expect([date, open]).toEqual([date, slots.some(slot => slot.freeTableIds.length > 0)]);
    }
  }
}, 30_000);
