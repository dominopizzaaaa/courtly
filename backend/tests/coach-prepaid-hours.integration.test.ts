import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedCancellation, reviewedMove } from './helpers/booking-review.js';
import { balanceOf, clubHour, newPerson, noticesTo, retryKey } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

/** Owner decisions, 2026-12-08: coaches and the desk may pay a 1-1 with the player's
 * prepaid hours for the coach's tier, never split with credits; a 1-1 paid with prepaid
 * hours by the minute may change length when moved, the same package paying the difference. */

type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let coach: Agent; let player: Agent;
let club: string; let manage: string; let tierId: string;

const HOURLY_PRICE = 8000;
const RATE = 6000;

const pkg = async (userId: string, minutes: number, options: { tierId?: string; businessId?: string; remainingMinutes?: number } = {}) => (await prisma.coachingBundlePurchase.create({ data: {
  businessId: options.businessId ?? sample.club.id, userId, tierId: options.tierId ?? tierId, coachingTypeId: null,
  sessions: 0, remaining: 0, minutes, remainingMinutes: options.remainingMinutes ?? minutes, credits: 1000, idempotencyKey: retryKey(),
} })).id;
const left = async (id: string) => (await prisma.coachingBundlePurchase.findUniqueOrThrow({ where: { id } })).remainingMinutes;
const knownPlayer = async (name: string) => {
  const person = await newPerson(name);
  await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: person.id } });
  return person;
};
const oneToOne = (startAt: string, userId: string, extra: object = {}) => ({
  kind: 'COACHING', minutes: 60, memberId: sample.coachMember.id, outletId: sample.outlet.id, startAt,
  tableIds: [sample.tables[0]!.id], weeks: 1, notes: '', for: { userId }, method: 'BUNDLE', ...extra,
});
const preview = async (agent: Agent, input: object) => (await agent.post(`${manage}/bookings/preview`).send(input).expect(200)).body;
const placesOf = (userId: string) => prisma.place.findMany({ where: { businessId: sample.club.id, userId }, include: { booking: true }, orderBy: { createdAt: 'asc' } });
const lengthOf = (booking: { startAt: Date; endAt: Date }) => (booking.endAt.getTime() - booking.startAt.getTime()) / 60_000;

beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  [owner, coach, player] = await Promise.all([signIn(sample.owner), signIn(sample.coach), signIn(sample.player)]);
  club = `/api/clubs/${sample.club.slug}`;
  manage = `${club}/manage`;
  const { body: tier } = await owner.post(`${manage}/coach-tiers`).send({ name: 'Senior', price: 0, hourlyPrice: HOURLY_PRICE, memberIds: [sample.coachMember.id], offer: null }).expect(201);
  tierId = tier.id;
  await owner.patch(`${manage}/coach-pay/${sample.coachMember.id}/rates`).send({
    oneToOneHourlyPay: RATE, groupHourlyPay: null, was: { oneToOneHourlyPay: null, groupHourlyPay: null },
  }).expect(200);
});
afterAll(() => prisma.$disconnect());

describe('a coach or the desk paying with prepaid hours', () => {
  it('only counts the player’s own package for this coach’s tier at this club, and says only yes or no', async () => {
    const at = clubHour(sample, 3, 10).at;
    // Packages that are not theirs to spend here.
    const stranger = await knownPlayer('Stella Stranger');
    const elsewhere = await prisma.$transaction(tx => createSampleClub(tx));
    const { body: otherTier } = await owner.post(`${manage}/coach-tiers`).send({ name: 'Junior', price: 0, hourlyPrice: 5000, memberIds: [], offer: null }).expect(201);
    const theirs = await pkg(stranger.id, 600);
    const atOtherClub = await pkg(sample.player.id, 600, { businessId: elsewhere.club.id, tierId: (await prisma.coachTier.create({ data: { businessId: elsewhere.club.id, name: 'Senior', price: 0, hourlyPrice: 8000 } })).id });
    const otherTierPackage = await pkg(sample.player.id, 600, { tierId: otherTier.id });

    const shown = await preview(coach, oneToOne(at, sample.player.id, { method: 'CREDITS' }));
    expect(shown).toMatchObject({ prepaidHours: false, enough: true });
    expect(Object.keys(shown)).not.toContain('remainingMinutes');
    expect(await preview(owner, { ...oneToOne(at, sample.player.id), for: { walkIn: 'Wally Walkin' }, method: 'COUNTER', price: 8000 })).toMatchObject({ prepaidHours: null, prepaidStatus: null });
    expect((await preview(owner, { kind: 'TABLE', minutes: 60, outletId: sample.outlet.id, startAt: at, tableIds: [sample.tables[1]!.id], weeks: 1, notes: '', for: { userId: sample.player.id }, method: 'CREDITS' })).prepaidHours).toBeNull();

    const before = await balanceOf(sample, sample.player.id);
    const refused = await coach.post(`${manage}/bookings`).send(oneToOne(at, sample.player.id)).expect(409);
    expect(refused.body).toMatchObject({ code: 'NOT_ENOUGH_HOURS' });
    expect(await placesOf(sample.player.id)).toEqual([]);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    for (const id of [theirs, atOtherClub, otherTierPackage]) expect(await left(id)).toBe(600);
    // A walk-in has no prepaid hours.
    await owner.post(`${manage}/bookings`).send({ ...oneToOne(at, sample.player.id), for: { walkIn: 'Wally Walkin' } }).expect(400);
  });

  it('lets the coach book a whole session from the player’s package, paying the coach as usual', async () => {
    const purchase = await pkg(sample.player.id, 120);
    const at = clubHour(sample, 4, 10).at;
    const input = oneToOne(at, sample.player.id, { minutes: 90 });
    expect((await preview(coach, input)).prepaidHours).toBe(true);
    const before = await balanceOf(sample, sample.player.id);
    await coach.post(`${manage}/bookings`).send(input).expect(201);

    const [place] = await placesOf(sample.player.id);
    expect(place).toMatchObject({ method: 'BUNDLE', price: 0, status: 'CONFIRMED', bundlePurchaseId: purchase, bundleMinutesUsed: 90 });
    expect(place!.booking).toMatchObject({ coachHourlyPay: RATE, coachPay: 9000 });
    expect(await left(purchase)).toBe(30);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    expect((await noticesTo(sample.player.id)).at(-1)!.body).toContain('Paid with 1 hour 30 minutes of your Senior prepaid hours.');
    const audit = await prisma.businessAuditEvent.findFirstOrThrow({ where: { businessId: sample.club.id, action: 'BOOKING_CREATED' }, orderBy: { createdAt: 'desc' } });
    expect(audit.summary).toContain('paid with their prepaid hours');

    // 30 minutes left never pays part of an hour: nothing is split with credits.
    const next = oneToOne(clubHour(sample, 4, 14).at, sample.player.id);
    // The coach sees what the package holds and what is needed (owner decision, 2026-12-08).
    expect(await preview(coach, next)).toMatchObject({ prepaidHours: false, prepaidStatus: { tierName: 'Senior', unit: 'MINUTES', left: 30, largest: 30, need: 60, dates: 1, packages: 1 } });
    const short = (await coach.post(`${manage}/bookings`).send(next).expect(409)).body;
    expect(short).toMatchObject({ code: 'NOT_ENOUGH_HOURS' });
    expect(short.error).toContain('The player has 30 minutes of Senior prepaid time left, and this needs 1 hour.');
    expect(await left(purchase)).toBe(30);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    // So the coach uses their credits for the whole of it.
    await coach.post(`${manage}/bookings`).send({ ...next, method: 'CREDITS' }).expect(201);
    expect(await balanceOf(sample, sample.player.id)).toBe(before - HOURLY_PRICE);
    expect(await left(purchase)).toBe(30);

    // Cancelled in time, the minutes go back to the same package.
    await player.post(`/api/me/bookings/${place!.id}/cancel`).send(await reviewedCancellation(player, place!.id)).expect(200);
    expect(await left(purchase)).toBe(120);
  });

  it('books nothing when neither prepaid hours nor credits are enough', async () => {
    const broke = await knownPlayer('Bree Broke');
    const input = oneToOne(clubHour(sample, 5, 10).at, broke.id, { method: 'CREDITS' });
    expect(await preview(coach, input)).toMatchObject({ enough: false, prepaidHours: false });
    expect((await coach.post(`${manage}/bookings`).send(input).expect(409)).body).toMatchObject({ code: 'NOT_ENOUGH_CREDITS' });
    expect((await coach.post(`${manage}/bookings`).send({ ...input, method: 'BUNDLE' }).expect(409)).body).toMatchObject({ code: 'NOT_ENOUGH_HOURS' });
    expect(await placesOf(broke.id)).toEqual([]);
  });

  it('lets a coach without the booking desk pay only with the player’s credits or prepaid hours', async () => {
    const input = oneToOne(clubHour(sample, 5, 14).at, sample.player.id);
    await coach.post(`${manage}/bookings`).send({ ...input, method: 'FREE' }).expect(403);
    await coach.post(`${manage}/bookings`).send({ ...input, method: 'COUNTER', price: 8000 }).expect(403);
  });

  it('refuses a weekly booking unless the packages cover every date, never counting the same time twice', async () => {
    const sam = await knownPlayer('Sam Series');
    const first = await pkg(sam.id, 90);
    const weekly = oneToOne(clubHour(sample, 6, 10).at, sam.id, { weeks: 2 });
    // 90 minutes covers one hour, then only 30 minutes are left for the second date.
    expect(await preview(owner, weekly)).toMatchObject({ prepaidHours: false, prepaidStatus: { left: 90, largest: 90, need: 60, dates: 2 } });
    const refusedWeekly = (await owner.post(`${manage}/bookings`).send(weekly).expect(409)).body;
    expect(refusedWeekly).toMatchObject({ code: 'NOT_ENOUGH_HOURS' });
    expect(refusedWeekly.error).toContain('this needs 1 hour on each of 2 dates');
    expect(await placesOf(sam.id)).toEqual([]);
    expect(await left(first)).toBe(90);

    // A second package covers the second date; the oldest pays first.
    const second = await pkg(sam.id, 60);
    expect((await preview(owner, weekly)).prepaidHours).toBe(true);
    await owner.post(`${manage}/bookings`).send(weekly).expect(201);
    expect((await placesOf(sam.id)).map(place => place.bundlePurchaseId).sort()).toEqual([first, second].sort());
    expect([await left(first), await left(second)]).toEqual([30, 0]);
  });

  it('spends the last hour once when two bookings race for it', async () => {
    const cora = await knownPlayer('Cora Concurrent');
    const purchase = await pkg(cora.id, 60);
    const results = await Promise.all([
      coach.post(`${manage}/bookings`).send(oneToOne(clubHour(sample, 8, 10).at, cora.id)),
      owner.post(`${manage}/bookings`).send(oneToOne(clubHour(sample, 8, 14).at, cora.id, { tableIds: [sample.tables[1]!.id] })),
    ]);
    expect(results.map(result => result.status).sort()).toEqual([201, 409]);
    expect(results.find(result => result.status === 409)!.body).toMatchObject({ code: 'NOT_ENOUGH_HOURS' });
    expect(await left(purchase)).toBe(0);
    expect((await placesOf(cora.id)).filter(place => place.status !== 'CANCELLED')).toHaveLength(1);
  });
});

describe('changing the length of a 1-1 paid with prepaid hours', () => {
  it('lets the player move it longer or shorter, the same package paying the difference', async () => {
    const pia = await knownPlayer('Pia Prepaid');
    const pia_ = await signIn(pia);
    const purchase = await pkg(pia.id, 180);
    const at = clubHour(sample, 9, 10).at;
    const target = (minutes: number) => ({ kind: 'COACHING', minutes, memberId: sample.coachMember.id, outletId: sample.outlet.id, startAt: at });
    const booked = (await pia_.post(`${club}/bookings`).send({
      target: target(60), method: 'BUNDLE', bundlePurchaseId: purchase, expectedPrice: HOURLY_PRICE, idempotencyKey: retryKey(), agreed: true,
    }).expect(201)).body;
    expect(await left(purchase)).toBe(120);
    const quote = async (minutes: number) => (await pia_.post(`${club}/quote`).send({ target: target(minutes), moving: booked.placeId }).expect(200)).body;
    const move = async (minutes: number) => pia_.post(`/api/me/bookings/${booked.placeId}/move`).send(await reviewedMove(pia_, booked.placeId, { startAt: at, minutes, expectedPrice: 0, agreed: true }));

    expect(await quote(120)).toMatchObject({ price: 0, movingBundle: { extraMinutes: 60, remainingMinutes: 120, enough: true } });
    expect((await move(120)).status).toBe(200);
    let place = await prisma.place.findUniqueOrThrow({ where: { id: booked.placeId }, include: { booking: true } });
    expect(place).toMatchObject({ price: 0, bundleMinutesUsed: 120, booking: { coachPay: 12_000 } });
    expect(lengthOf(place.booking)).toBe(120);
    expect(await left(purchase)).toBe(60);

    // Not enough left for a longer one: refused, nothing changes.
    await prisma.coachingBundlePurchase.update({ where: { id: purchase }, data: { remainingMinutes: 30 } });
    expect(await quote(180)).toMatchObject({ movingBundle: { extraMinutes: 60, remainingMinutes: 30, enough: false } });
    const refused = await move(180);
    expect([refused.status, refused.body.code]).toEqual([409, 'NOT_ENOUGH_HOURS']);
    expect(await left(purchase)).toBe(30);
    expect(lengthOf((await prisma.booking.findUniqueOrThrow({ where: { id: place.bookingId } })))).toBe(120);

    // Shorter gives the time back, and cancelling returns what it holds now.
    expect(await quote(60)).toMatchObject({ movingBundle: { extraMinutes: -60, remainingMinutes: 30, enough: true } });
    expect((await move(60)).status).toBe(200);
    place = await prisma.place.findUniqueOrThrow({ where: { id: booked.placeId }, include: { booking: true } });
    expect(place.bundleMinutesUsed).toBe(60);
    expect(await left(purchase)).toBe(90);
    await pia_.post(`/api/me/bookings/${booked.placeId}/cancel`).send(await reviewedCancellation(pia_, booked.placeId)).expect(200);
    expect(await left(purchase)).toBe(150);
  });

  it('lets the desk and the coach resize it too, and tells the player what their hours paid', async () => {
    const ray = await knownPlayer('Ray Resize');
    const purchase = await pkg(ray.id, 150);
    const at = clubHour(sample, 10, 10).at;
    const id = (await owner.post(`${manage}/bookings`).send(oneToOne(at, ray.id)).expect(201)).body.bookings[0].id as string;
    expect(await left(purchase)).toBe(90);
    const tableIds = [sample.tables[0]!.id];

    await owner.post(`${manage}/bookings/${id}/move`).send({ startAt: at, minutes: 120, tableIds, series: false }).expect(200);
    expect(await left(purchase)).toBe(30);
    expect((await prisma.place.findFirstOrThrow({ where: { bookingId: id } })).bundleMinutesUsed).toBe(120);
    expect((await noticesTo(ray.id)).at(-1)).toMatchObject({ type: 'BOOKING_MOVED' });
    expect((await noticesTo(ray.id)).at(-1)!.body).toContain('1 hour more came from your prepaid hours.');

    const refused = await coach.post(`${manage}/bookings/${id}/move`).send({ startAt: at, minutes: 180, tableIds, series: false }).expect(409);
    expect(refused.body).toMatchObject({ code: 'NOT_ENOUGH_HOURS' });
    expect(lengthOf(await prisma.booking.findUniqueOrThrow({ where: { id } }))).toBe(120);
    expect(await left(purchase)).toBe(30);

    await coach.post(`${manage}/bookings/${id}/move`).send({ startAt: at, minutes: 30, tableIds, series: false }).expect(200);
    expect(await left(purchase)).toBe(120);
    expect(await prisma.place.findFirstOrThrow({ where: { bookingId: id } })).toMatchObject({ bundleMinutesUsed: 30, price: 0 });
    expect((await noticesTo(ray.id)).at(-1)!.body).toContain('1 hour 30 minutes went back to your prepaid hours.');
  });

  it('keeps the length of a session from an older per-session bundle', async () => {
    const olga = await knownPlayer('Olga Oldbundle');
    const purchase = (await prisma.coachingBundlePurchase.create({ data: {
      businessId: sample.club.id, userId: olga.id, tierId, coachingTypeId: sample.coachingType.id, sessions: 2, remaining: 2, credits: 1000, idempotencyKey: retryKey(),
    } })).id;
    const at = clubHour(sample, 11, 10).at;
    const { minutes: _minutes, ...typed } = oneToOne(at, olga.id, { coachingTypeId: sample.coachingType.id });
    expect((await preview(coach, typed)).prepaidHours).toBe(true);
    const id = (await coach.post(`${manage}/bookings`).send(typed).expect(201)).body.bookings[0].id as string;
    expect(await prisma.place.findFirstOrThrow({ where: { bookingId: id } })).toMatchObject({ method: 'BUNDLE', bundlePurchaseId: purchase, bundleMinutesUsed: null });
    expect((await prisma.coachingBundlePurchase.findUniqueOrThrow({ where: { id: purchase } })).remaining).toBe(1);
    const refused = await owner.post(`${manage}/bookings/${id}/move`).send({ startAt: at, minutes: 90, tableIds: [sample.tables[0]!.id], series: false }).expect(409);
    expect(refused.body.error).toBe('Keep the length of a session paid for with a coaching bundle.');
  });
});
