import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedCancellation, reviewedMove } from './helpers/booking-review.js';
import { balanceOf, clubHour, newPerson, noticesTo, retryKey } from './helpers/bookings.js';
import { signIn, signedOut } from './helpers/session.js';

type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let player: Agent; let otherBrowser: Agent;
let club: string; let manage: string;
let tierId: string; let bundlePurchaseId: string;

const HOURLY_PRICE = 8000;
const ONE_TO_ONE_PAY = 6000;
const GROUP_PAY = 4500;
const BUNDLE = { minutes: 600, credits: 70_000 };

const hourly = (startAt: string, minutes = 90) =>
  ({ kind: 'COACHING' as const, minutes, memberId: sample.coachMember.id, outletId: sample.outlet.id, startAt });
const bookingOf = async (placeId: string) =>
  (await prisma.place.findUniqueOrThrow({ where: { id: placeId }, include: { booking: true } }));
const remainingMinutes = async () =>
  (await prisma.coachingBundlePurchase.findUniqueOrThrow({ where: { id: bundlePurchaseId } })).remainingMinutes;
const lengthOf = (booking: { startAt: Date; endAt: Date }) => (booking.endAt.getTime() - booking.startAt.getTime()) / 60_000;

beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  [owner, player, otherBrowser] = await Promise.all([signIn(sample.owner), signIn(sample.player), signIn(sample.player)]);
  club = `/api/clubs/${sample.club.slug}`;
  manage = `${club}/manage`;
  await prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId: sample.player.id }, {
    amount: 200_000, source: 'ADMIN', label: 'Test credits', expiresAt: null,
  }));
  await owner.patch(`${manage}/coach-pay/${sample.coachMember.id}/rates`).send({
    oneToOneHourlyPay: ONE_TO_ONE_PAY, groupHourlyPay: GROUP_PAY, was: { oneToOneHourlyPay: null, groupHourlyPay: null },
  }).expect(200);
});
afterAll(() => prisma.$disconnect());

describe('hourly 1-1 coaching', () => {
  it('only saves an hours bundle that costs less than the same hours booked one by one', async () => {
    const base = { name: 'Hourly tier', price: 0, hourlyPrice: HOURLY_PRICE, memberIds: [sample.coachMember.id], offer: null };
    // Ten hours at S$80 is S$800, so a S$800 bundle saves nothing.
    await owner.post(`${manage}/coach-tiers`).send({ ...base, hourBundle: { minutes: 600, credits: 80_000 } }).expect(400);
    await owner.post(`${manage}/coach-tiers`).send({ ...base, hourBundle: { minutes: 600, credits: 90_000 } }).expect(400);
    // A bundle needs an hourly price to compare against.
    const { hourlyPrice: _unused, ...withoutHourly } = base;
    await owner.post(`${manage}/coach-tiers`).send({ ...withoutHourly, hourBundle: BUNDLE }).expect(400);
    // Bundles go in half hours.
    await owner.post(`${manage}/coach-tiers`).send({ ...base, hourBundle: { minutes: 610, credits: 70_000 } }).expect(400);
    expect(await prisma.coachTier.count({ where: { businessId: sample.club.id } })).toBe(0);

    const { body: tier } = await owner.post(`${manage}/coach-tiers`).send({ ...base, hourBundle: BUNDLE }).expect(201);
    expect(tier).toMatchObject({ hourlyPrice: HOURLY_PRICE, hourBundle: BUNDLE, memberIds: [sample.coachMember.id], offer: null });
    tierId = tier.id;
  });

  it('lists prepaid hours for live tiers with coaches on the public club page', async () => {
    const { body: unassigned } = await owner.post(`${manage}/coach-tiers`).send({
      name: 'Unassigned tier', price: 0, hourlyPrice: HOURLY_PRICE, memberIds: [], offer: null, hourBundle: BUNDLE,
    }).expect(201);
    try {
      const { body: page } = await signedOut.get(`/api/public/clubs/${sample.club.slug}`).expect(200);
      expect(page.coachingHourOffers).toEqual([{
        tierId, tierName: 'Hourly tier', hourlyPrice: HOURLY_PRICE, ...BUNDLE, memberIds: [sample.coachMember.id],
      }]);
    } finally {
      await prisma.coachTier.delete({ where: { id: unassigned.id } });
    }
  });

  it('offers times and quotes the price for 90 minutes', async () => {
    const { date } = clubHour(sample, 6, 10);
    const slots = (await player.get(`/api/public/clubs/${sample.club.slug}/coaching-slots`).query({
      minutes: 90, memberId: sample.coachMember.id, outletId: sample.outlet.id, date,
    }).expect(200)).body;
    expect(slots).toMatchObject({ date, minutes: 90, price: 12_000 });
    expect(slots.slots).toContainEqual({ startAt: clubHour(sample, 6, 10).at });

    const quote = (await player.post(`${club}/quote`).send({ target: hourly(clubHour(sample, 6, 10).at) }).expect(200)).body;
    expect(quote).toMatchObject({ price: 12_000, bundleOffer: { tierId, minutes: BUNDLE.minutes, credits: BUNDLE.credits } });
    expect(Date.parse(quote.endAt) - Date.parse(quote.startAt)).toBe(90 * 60_000);
  });

  it('books 90 minutes at the hourly price and stores the coach’s hourly pay', async () => {
    const before = await balanceOf(sample, sample.player.id);
    const booked = (await player.post(`${club}/bookings`).send({
      target: hourly(clubHour(sample, 6, 10).at), method: 'CREDITS', expectedPrice: 12_000, idempotencyKey: retryKey(), agreed: true,
    }).expect(201)).body;
    expect(booked).toMatchObject({ status: 'CONFIRMED', method: 'CREDITS', price: 12_000 });
    const place = await bookingOf(booked.placeId);
    expect(place.price).toBe(12_000);
    expect(lengthOf(place.booking)).toBe(90);
    expect(place.booking).toMatchObject({ kind: 'COACHING', coachingTypeId: null, coachMemberId: sample.coachMember.id, coachHourlyPay: ONE_TO_ONE_PAY, coachPay: 9000 });
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 12_000);

    // A stale price is refused rather than charged.
    await player.post(`${club}/bookings`).send({
      target: hourly(clubHour(sample, 9, 10).at), method: 'CREDITS', expectedPrice: 8000, idempotencyKey: retryKey(), agreed: true,
    }).expect(409);
  });

  it('sells an hours bundle once, even when two browsers press at the same time', async () => {
    const before = await balanceOf(sample, sample.player.id);
    const purchase = { tierId, expectedMinutes: BUNDLE.minutes, expectedCredits: BUNDLE.credits, idempotencyKey: retryKey() };
    await player.post(`${club}/coaching-bundles`).send({ ...purchase, expectedCredits: 60_000 }).expect(409);
    await player.post(`${club}/coaching-bundles`).send({ ...purchase, expectedMinutes: 300 }).expect(409);
    // Minutes and sessions are two kinds of bundle; one purchase names one.
    await player.post(`${club}/coaching-bundles`).send({ ...purchase, expectedSessions: 10 }).expect(400);
    await player.post(`${club}/coaching-bundles`).send({ ...purchase, expectedMinutes: undefined }).expect(400);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);

    const [first, retry] = await Promise.all([player, otherBrowser].map(browser => browser.post(`${club}/coaching-bundles`).send(purchase).expect(201)));
    bundlePurchaseId = first.body.id;
    expect(retry.body.id).toBe(bundlePurchaseId);
    expect((await player.post(`${club}/coaching-bundles`).send(purchase).expect(201)).body.id).toBe(bundlePurchaseId);
    // The same key with a different bundle is not a retry.
    await player.post(`${club}/coaching-bundles`).send({ ...purchase, expectedMinutes: 300 }).expect(409);
    expect(await balanceOf(sample, sample.player.id)).toBe(before - BUNDLE.credits);
    expect(await prisma.coachingBundlePurchase.count({ where: { businessId: sample.club.id, userId: sample.player.id } })).toBe(1);
    expect(await prisma.coachingBundlePurchase.findUniqueOrThrow({ where: { id: bundlePurchaseId } }))
      .toMatchObject({ coachingTypeId: null, minutes: BUNDLE.minutes, remainingMinutes: BUNDLE.minutes, credits: BUNDLE.credits });

    const quote = (await player.post(`${club}/quote`).send({ target: hourly(clubHour(sample, 7, 10).at) }).expect(200)).body;
    expect(quote.methods).toContainEqual(expect.objectContaining({ method: 'BUNDLE', purchaseId: bundlePurchaseId, remainingMinutes: BUNDLE.minutes }));
    expect(quote.bundleOffer).toBeUndefined();
  });

  it('pays with the bundle’s minutes and gives them back after a cancellation in time', async () => {
    const before = await balanceOf(sample, sample.player.id);
    const key = retryKey();
    const book = () => player.post(`${club}/bookings`).send({
      target: hourly(clubHour(sample, 7, 10).at), method: 'BUNDLE', bundlePurchaseId, expectedPrice: 12_000, idempotencyKey: key, agreed: true,
    }).expect(201);
    const booked = (await book()).body;
    expect(booked).toMatchObject({ status: 'CONFIRMED', method: 'BUNDLE', price: 0 });
    expect((await book()).body.placeId).toBe(booked.placeId);
    expect(await remainingMinutes()).toBe(BUNDLE.minutes - 90);
    const place = await bookingOf(booked.placeId);
    expect(place).toMatchObject({ bundlePurchaseId, bundleMinutesUsed: 90, price: 0 });
    expect(place.booking).toMatchObject({ coachHourlyPay: ONE_TO_ONE_PAY, coachPay: 9000 });

    const cancel = await player.post(`/api/me/bookings/${booked.placeId}/cancel`).send(await reviewedCancellation(player, booked.placeId)).expect(200);
    expect(cancel.body).toMatchObject({ bundleSessionReturned: true, creditsReturned: 0 });
    expect(await remainingMinutes()).toBe(BUNDLE.minutes);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
  });

  it('does not offer or accept the bundle for a booking longer than what is left', async () => {
    await prisma.coachingBundlePurchase.update({ where: { id: bundlePurchaseId }, data: { remainingMinutes: 60 } });
    const startAt = clubHour(sample, 8, 10).at;
    const quote = (minutes: number) => player.post(`${club}/quote`).send({ target: hourly(startAt, minutes) }).expect(200);
    const long = (await quote(90)).body;
    expect(long.price).toBe(12_000);
    expect(long.methods.filter((method: { method: string }) => method.method === 'BUNDLE')).toEqual([]);
    expect((await quote(60)).body.methods).toContainEqual(expect.objectContaining({ method: 'BUNDLE', purchaseId: bundlePurchaseId, remainingMinutes: 60 }));

    const refused = await player.post(`${club}/bookings`).send({
      target: hourly(startAt, 90), method: 'BUNDLE', bundlePurchaseId, expectedPrice: 12_000, idempotencyKey: retryKey(), agreed: true,
    }).expect(409);
    expect(refused.body).toMatchObject({ code: 'QUOTE_CHANGED' });
    expect(await remainingMinutes()).toBe(60);
    expect(await prisma.place.count({ where: { bundlePurchaseId, status: { not: 'CANCELLED' } } })).toBe(0);

    const fits = (await player.post(`${club}/bookings`).send({
      target: hourly(startAt, 60), method: 'BUNDLE', bundlePurchaseId, expectedPrice: 8000, idempotencyKey: retryKey(), agreed: true,
    }).expect(201)).body;
    expect(await remainingMinutes()).toBe(0);
    expect(await bookingOf(fits.placeId)).toMatchObject({ bundleMinutesUsed: 60, booking: { coachPay: 6000, coachHourlyPay: ONE_TO_ONE_PAY } });
  });

  it('lets staff book 1-1 coaching by length and pays the coach for it', async () => {
    const startAt = clubHour(sample, 3, 14).at;
    const input = {
      kind: 'COACHING', minutes: 120, memberId: sample.coachMember.id, outletId: sample.outlet.id, startAt,
      tableIds: [sample.tables[1]!.id], weeks: 1, notes: '', for: { userId: sample.player.id }, method: 'FREE',
    };
    const created = (await owner.post(`${manage}/bookings`).send(input).expect(201)).body;
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: created.bookings[0].id } });
    expect(lengthOf(booking)).toBe(120);
    expect(booking).toMatchObject({ kind: 'COACHING', coachingTypeId: null, coachMemberId: sample.coachMember.id, coachHourlyPay: ONE_TO_ONE_PAY, coachPay: 12_000 });
  });

  it('pays a class coach by their group hourly rate', async () => {
    const created = (await owner.post(`${manage}/bookings`).send({
      kind: 'CLASS', classTypeId: sample.classType.id, memberId: sample.coachMember.id, outletId: sample.outlet.id,
      startAt: clubHour(sample, 4, 10).at, tableIds: [sample.tables[0]!.id], weeks: 1, notes: '',
    }).expect(201)).body;
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id: created.bookings[0].id } });
    // A two-hour class at S$45 an hour, not the class's fixed S$80.
    expect(booking).toMatchObject({ kind: 'CLASS', coachHourlyPay: GROUP_PAY, coachPay: 9000 });
  });

  it('records a session booked without a 1-1 rate without pay, and pays it once the rate is set', async () => {
    const rates = `${manage}/coach-pay/${sample.coachMember.id}/rates`;
    const paid = await prisma.booking.findFirstOrThrow({ where: { businessId: sample.club.id, kind: 'COACHING', coachHourlyPay: ONE_TO_ONE_PAY } });
    await owner.patch(rates).send({ oneToOneHourlyPay: null, was: { oneToOneHourlyPay: ONE_TO_ONE_PAY, groupHourlyPay: GROUP_PAY } }).expect(200);
    const created = (await owner.post(`${manage}/bookings`).send({
      kind: 'COACHING', minutes: 90, memberId: sample.coachMember.id, outletId: sample.outlet.id, startAt: clubHour(sample, 5, 14).at,
      tableIds: [sample.tables[1]!.id], weeks: 1, notes: '', for: { userId: sample.player.id }, method: 'FREE',
    }).expect(201)).body;
    const id = created.bookings[0].id as string;
    expect(await prisma.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({ coachHourlyPay: null, coachPay: 0 });

    await owner.patch(rates).send({ oneToOneHourlyPay: 5000, was: { oneToOneHourlyPay: null, groupHourlyPay: GROUP_PAY } }).expect(200);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({ coachHourlyPay: 5000, coachPay: 7500 });
    // A session that already had a rate keeps it.
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: paid.id } })).toMatchObject({ coachHourlyPay: ONE_TO_ONE_PAY, coachPay: paid.coachPay });
  });

  it('refuses a coaching request that gives both a session type and a length, or neither', async () => {
    const startAt = clubHour(sample, 9, 12).at;
    const both = { ...hourly(startAt), coachingTypeId: sample.coachingType.id };
    const { minutes: _minutes, ...neither } = hourly(startAt);
    for (const target of [both, neither]) {
      await player.post(`${club}/quote`).send({ target }).expect(400);
      await player.post(`${club}/bookings`).send({ target, method: 'CREDITS', expectedPrice: 12_000, idempotencyKey: retryKey() }).expect(400);
    }
    const { date } = clubHour(sample, 9, 12);
    const slotQuery = { memberId: sample.coachMember.id, outletId: sample.outlet.id, date };
    await player.get(`/api/public/clubs/${sample.club.slug}/coaching-slots`).query({ ...slotQuery, minutes: 90, coachingTypeId: sample.coachingType.id }).expect(400);
    await player.get(`/api/public/clubs/${sample.club.slug}/coaching-slots`).query(slotQuery).expect(400);

    const staff = {
      kind: 'COACHING', memberId: sample.coachMember.id, outletId: sample.outlet.id, startAt,
      tableIds: [sample.tables[2]!.id], weeks: 1, notes: '', for: { userId: sample.player.id }, method: 'FREE',
    };
    await owner.post(`${manage}/bookings`).send({ ...staff, minutes: 60, coachingTypeId: sample.coachingType.id }).expect(400);
    await owner.post(`${manage}/bookings`).send(staff).expect(400);
    expect(await prisma.booking.count({ where: { businessId: sample.club.id, startAt: new Date(startAt) } })).toBe(0);
  });
  it('lists coach tiers from the dearest hourly price down, and shows each coach’s tier and pay to the team', async () => {
    const tier = (name: string, hourlyPrice: number) => owner.post(`${manage}/coach-tiers`).send({ name, price: 0, hourlyPrice, memberIds: [], offer: null }).expect(201);
    await tier('Assistant', 4000);
    await tier('Zenith', 15_000);
    const { body: tiers } = await owner.get(`${manage}/coach-tiers`).expect(200);
    expect(tiers.map((item: { hourlyPrice: number }) => item.hourlyPrice)).toEqual([15_000, HOURLY_PRICE, 4000]);

    const saved = await prisma.clubMember.findUniqueOrThrow({ where: { id: sample.coachMember.id } });
    const { body: members } = await owner.get(`${manage}/members`).expect(200);
    expect(members.find((member: { id: string }) => member.id === sample.coachMember.id)).toMatchObject({
      coachTierName: 'Hourly tier', hourlyPay: { oneToOne: saved.oneToOneHourlyPay, group: GROUP_PAY },
    });
    expect(saved.oneToOneHourlyPay).not.toBeNull();
  });
});

/** Owner decision, 2026-12-08: players move a 1-1 at once and may change its length;
 * a coach may change the length of their own. */
describe('moving an hourly 1-1', () => {
  let coach: Agent;
  const RATE = 5000;
  beforeAll(async () => {
    coach = await signIn(sample.coach);
    await prisma.clubMember.update({ where: { id: sample.coachMember.id }, data: { oneToOneHourlyPay: RATE } });
  });
  const book = async (startAt: string, minutes: number, expectedPrice: number, extra: object = {}) => (await player.post(`${club}/bookings`).send({
    target: hourly(startAt, minutes), method: 'CREDITS', expectedPrice, idempotencyKey: retryKey(), agreed: true, ...extra,
  }).expect(201)).body as { placeId: string };
  const quoteMoving = (placeId: string, startAt: string, minutes: number) => player.post(`${club}/quote`).send({ target: hourly(startAt, minutes), moving: placeId });
  const move = async (placeId: string, body: object) => player.post(`/api/me/bookings/${placeId}/move`).send(await reviewedMove(player, placeId, { agreed: true, ...body }));

  it('makes it longer or shorter at once, at the price its quote showed, and tells the coach', async () => {
    const at = clubHour(sample, 10, 10).at; const later = clubHour(sample, 10, 14).at;
    const session = await book(at, 60, 8000);
    const before = await balanceOf(sample, sample.player.id);
    const longer = (await quoteMoving(session.placeId, at, 120).expect(200)).body;
    expect(longer.price).toBe(16_000);
    const lengthened = await move(session.placeId, { startAt: at, minutes: 120, expectedPrice: longer.price });
    expect(lengthened.status).toBe(200);
    expect(lengthened.body).toMatchObject({ startAt: at, price: 16_000, status: 'CONFIRMED' });
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 8000);
    const place = await bookingOf(session.placeId);
    expect(lengthOf(place.booking)).toBe(120);
    expect(place.booking).toMatchObject({ coachHourlyPay: RATE, coachPay: 10_000 });
    expect((await noticesTo(sample.coach.id)).at(-1)).toMatchObject({ type: 'BOOKING_MOVED' });

    // Shorter and later: the difference comes back as credits.
    const shorter = (await quoteMoving(session.placeId, later, 60).expect(200)).body;
    expect(shorter.price).toBe(8000);
    expect((await move(session.placeId, { startAt: later, minutes: 60, expectedPrice: shorter.price })).body).toMatchObject({ startAt: later, price: 8000 });
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    expect((await bookingOf(session.placeId)).booking).toMatchObject({ coachPay: 5000 });
  });
  it('keeps its price when it keeps its length, and charges today’s price for a new one', async () => {
    const at = clubHour(sample, 11, 10).at;
    const session = await book(at, 60, 8000);
    await prisma.coachTier.update({ where: { id: tierId }, data: { hourlyPrice: 9000 } });
    try {
      expect((await quoteMoving(session.placeId, clubHour(sample, 11, 12).at, 60).expect(200)).body.price).toBe(8000);
      const resized = (await quoteMoving(session.placeId, at, 90).expect(200)).body;
      expect(resized.price).toBe(13_500);
      expect((await move(session.placeId, { startAt: at, minutes: 90, expectedPrice: 12_000 })).body).toMatchObject({ code: 'QUOTE_CHANGED', price: 13_500 });
      expect((await move(session.placeId, { startAt: at, minutes: 90, expectedPrice: resized.price })).body).toMatchObject({ price: 13_500 });
    } finally { await prisma.coachTier.update({ where: { id: tierId }, data: { hourlyPrice: HOURLY_PRICE } }); }
  });
  it('refuses a move the player has not checked with the coach', async () => {
    const at = clubHour(sample, 12, 10).at;
    const session = await book(at, 60, 8000);
    const unticked = await move(session.placeId, { startAt: at, minutes: 90, expectedPrice: 12_000, agreed: false });
    expect([unticked.status, unticked.body.error]).toEqual([400, 'Please confirm you have checked this with your coach.']);
    expect(lengthOf((await bookingOf(session.placeId)).booking)).toBe(60);
  });
  it('pays a new length of a session paid from a bundle with the same bundle', async () => {
    await prisma.coachingBundlePurchase.update({ where: { id: bundlePurchaseId }, data: { remainingMinutes: 600 } });
    const at = clubHour(sample, 13, 10).at;
    const session = await book(at, 60, 8000, { method: 'BUNDLE', bundlePurchaseId });
    expect((await quoteMoving(session.placeId, at, 90).expect(200)).body).toMatchObject({ price: 0, movingBundle: { extraMinutes: 30, remainingMinutes: 540, enough: true } });
    expect((await move(session.placeId, { startAt: at, minutes: 90, expectedPrice: 0 })).body).toMatchObject({ price: 0 });
    expect(await remainingMinutes()).toBe(600 - 90);
    const later = clubHour(sample, 13, 12).at;
    expect((await quoteMoving(session.placeId, later, 90).expect(200)).body.price).toBe(0);
    expect((await move(session.placeId, { startAt: later, expectedPrice: 0 })).body).toMatchObject({ startAt: later, price: 0 });
    expect(await remainingMinutes()).toBe(600 - 90);
  });
  it('lets a coach change the length of their own 1-1, and nobody else’s', async () => {
    const at = clubHour(sample, 14, 10).at;
    const session = await book(at, 60, 8000);
    const { booking } = await bookingOf(session.placeId);
    const tableIds = [(await prisma.bookingTable.findFirstOrThrow({ where: { bookingId: booking.id } })).tableId];
    await coach.post(`${manage}/bookings/${booking.id}/move`).send({ startAt: at, minutes: 90, tableIds, series: false }).expect(200);
    const after = await bookingOf(session.placeId);
    expect(lengthOf(after.booking)).toBe(90);
    // A coach's or the desk's move leaves what the player paid as it was.
    expect(after).toMatchObject({ price: 8000, booking: { coachHourlyPay: RATE, coachPay: 7500 } });
    expect((await noticesTo(sample.player.id)).at(-1)).toMatchObject({ type: 'BOOKING_MOVED' });

    const other = await newPerson('Olive Othercoach');
    const otherMember = await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: other.id, isCoach: true } });
    const staffBook = async (input: object) => (await owner.post(`${manage}/bookings`).send({
      outletId: sample.outlet.id, tableIds: [sample.tables[3]!.id], weeks: 1, notes: '', for: { userId: sample.player.id }, method: 'FREE', ...input,
    }).expect(201)).body.bookings[0].id as string;
    const theirs = await staffBook({ kind: 'COACHING', coachingTypeId: sample.coachingType.id, memberId: otherMember.id, startAt: clubHour(sample, 14, 14).at });
    const table = await staffBook({ kind: 'TABLE', minutes: 60, startAt: clubHour(sample, 14, 16).at });
    for (const [id, startAt] of [[theirs, clubHour(sample, 14, 14).at], [table, clubHour(sample, 14, 16).at]] as const) {
      expect((await coach.post(`${manage}/bookings/${id}/move`).send({ startAt, minutes: 90, tableIds: [sample.tables[3]!.id], series: false })).status).toBe(403);
    }
  });
});
