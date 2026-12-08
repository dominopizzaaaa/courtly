import { afterAll, beforeAll, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedCancellation } from './helpers/booking-review.js';
import { balanceOf, clubHour, coachingTarget, retryKey, tableTarget } from './helpers/bookings.js';
import { seedHistoricalBundle } from './helpers/historical-bundle.js';
import { signIn } from './helpers/session.js';

let sample: SampleClub;
beforeAll(async () => { sample = await prisma.$transaction(tx => createSampleClub(tx)); });
afterAll(() => prisma.$disconnect());

it('clears retired bundle offers when lowering an hourly tier price', async () => {
  const owner = await signIn(sample.owner);
  const tiers = `/api/clubs/${sample.club.slug}/manage/coach-tiers`;
  const before = { name: 'Tier with retired offers', price: 10_000, hourlyPrice: 10_000, memberIds: [] };
  const { body: tier } = await owner.post(tiers).send(before).expect(201);
  await prisma.coachTier.update({ where: { id: tier.id }, data: {
    hourBundleMinutes: 600, hourBundleCredits: 90_000,
    bundleTypeId: sample.coachingType.id, bundleSessions: 10, bundleCredits: 90_000,
  } });

  const { body: saved } = await owner.put(`${tiers}/${tier.id}`).send({ was: before, hourlyPrice: 8000 }).expect(200);
  expect(saved).toMatchObject({ ...before, hourlyPrice: 8000 });
  expect(await prisma.coachTier.findUniqueOrThrow({ where: { id: tier.id } })).toMatchObject({
    hourBundleMinutes: null, hourBundleCredits: null,
    bundleTypeId: null, bundleSessions: null, bundleCredits: null,
  });
});

it('rejects another hourly price set from a per-session tier snapshot', async () => {
  const [first, second] = await Promise.all([signIn(sample.owner), signIn(sample.owner)]);
  const tiers = `/api/clubs/${sample.club.slug}/manage/coach-tiers`;
  const before = { name: 'Per-session tier', price: 10_000, memberIds: [] };
  const { body: tier } = await first.post(tiers).send(before).expect(201);
  const url = `${tiers}/${tier.id}`;
  const { body: unpriced } = await second.get(tiers).expect(200);
  expect(unpriced.find((item: { id: string }) => item.id === tier.id)).not.toHaveProperty('hourlyPrice');

  await first.put(url).send({ was: before, hourlyPrice: 8000 }).expect(200);
  for (const was of [before, { ...before, hourlyPrice: null }]) {
    const { body } = await second.put(url).send({ was, hourlyPrice: 9000 }).expect(409);
    expect(body).toMatchObject({ code: 'CHANGED_SINCE', latest: { ...before, hourlyPrice: 8000 } });
  }
  expect(await prisma.coachTier.findUniqueOrThrow({ where: { id: tier.id } })).toMatchObject({ hourlyPrice: 8000 });
});

it('retires session bundle sales and preserves tier pricing and refundable sessions', async () => {
  const [owner, player] = await Promise.all([signIn(sample.owner), signIn(sample.player)]);
  const club = `/api/clubs/${sample.club.slug}`;
  const manage = `${club}/manage`;
  const typeId = sample.coachingType.id;
  const lot = await prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId: sample.player.id }, {
    amount: 100_000, source: 'ADMIN', label: 'Test credits', expiresAt: null,
  }));
  const before = await balanceOf(sample, sample.player.id);
  const input = { name: 'Tier 1', price: 10_000, memberIds: [sample.coachMember.id] };
  const health = await request(app).get('/api/health').expect(200);
  expect(health.body).toMatchObject({ schema: 'ready', capabilities: { coachTiers: true } });
  const offer = { coachingTypeId: typeId, sessions: 10, credits: 90_000 };
  await owner.post(`${manage}/coach-tiers`).send({ ...input, offer }).expect(400);
  const { body: tier } = await owner.post(`${manage}/coach-tiers`).send(input).expect(201);
  const start = clubHour(sample, 6, 10).at;
  const target = coachingTarget(sample, start);
  const quote = () => player.post(`${club}/quote`).send({ target }).expect(200);
  const quoted = (await quote()).body;
  expect(quoted.price).toBe(10_000);
  expect(quoted).not.toHaveProperty('bundleOffer');
  const publicClub = (await request(app).get(`/api/public/clubs/${sample.club.slug}`).expect(200)).body;
  expect(publicClub.coaches).toContainEqual(expect.objectContaining({ memberId: sample.coachMember.id, tierName: 'Tier 1' }));
  expect(publicClub.coachingTypes.find((item: { id: string }) => item.id === typeId).coachPrices).toContainEqual({ memberId: sample.coachMember.id, price: 10_000 });

  const purchase = { tierId: tier.id, coachingTypeId: typeId, expectedSessions: 10, expectedCredits: 90_000, idempotencyKey: retryKey() };
  await player.post(`${club}/coaching-bundles`).send(purchase).expect(410);
  expect(await balanceOf(sample, sample.player.id)).toBe(before);
  const bundlePurchaseId = await prisma.$transaction(tx => seedHistoricalBundle(tx, lot.id, {
    businessId: sample.club.id, userId: sample.player.id, tierId: tier.id,
    ...offer, remaining: offer.sessions, idempotencyKey: purchase.idempotencyKey,
  }));
  expect((await player.post(`${club}/coaching-bundles`).send(purchase).expect(201)).body.id).toBe(bundlePurchaseId);
  expect(await balanceOf(sample, sample.player.id)).toBe(before - 90_000);
  expect(await prisma.creditEntry.count({ where: { bundlePurchaseId, reason: 'BUNDLE_PURCHASE' } })).toBeGreaterThan(0);
  expect((await quote()).body.methods).toContainEqual({ method: 'BUNDLE', tierName: 'Tier 1', purchaseId: bundlePurchaseId, remaining: 10 });

  // Tier edits must still preserve what players already bought.
  await prisma.coachTier.update({ where: { id: tier.id }, data: { bundleTypeId: typeId, bundleSessions: offer.sessions, bundleCredits: offer.credits } });
  await owner.put(`${manage}/coach-tiers/${tier.id}`).send({ was: input, memberIds: [] }).expect(409);
  await owner.patch(`${manage}/coaching/${typeId}`).send({ minutes: 30 }).expect(409);
  await owner.delete(`${manage}/coaching/${typeId}`).expect(409);
  await owner.put(`${manage}/coach-tiers/${tier.id}`).send({ was: { ...input, offer }, offer: null, name: 'Tier 1 renamed' }).expect(200);
  expect((await player.post(`${club}/coaching-bundles`).send(purchase).expect(201)).body.id).toBe(bundlePurchaseId);

  const book = (at: string, idempotencyKey = retryKey()) => player.post(`${club}/bookings`).send({
    target: coachingTarget(sample, at), expectedPrice: input.price, method: 'BUNDLE', bundlePurchaseId, idempotencyKey, agreed: true,
  }).expect(201);
  const key = retryKey();
  const booking = (await book(start, key)).body;
  expect(booking).toMatchObject({ status: 'CONFIRMED', method: 'BUNDLE', price: 0, bundleSessionBack: true });
  expect((await book(start, key)).body.placeId).toBe(booking.placeId);
  const remaining = async () => (await prisma.coachingBundlePurchase.findUniqueOrThrow({ where: { id: bundlePurchaseId } })).remaining;
  expect(await remaining()).toBe(9);
  const cancel = await player.post(`/api/me/bookings/${booking.placeId}/cancel`).send(await reviewedCancellation(player, booking.placeId)).expect(200);
  expect(cancel.body).toMatchObject({ bundleSessionReturned: true, creditsReturned: 0 });
  expect(await remaining()).toBe(10);

  const next = (await book(clubHour(sample, 7, 10).at)).body;
  const nextBooking = await prisma.place.findUniqueOrThrow({ where: { id: next.placeId } });
  await owner.post(`${manage}/bookings/${nextBooking.bookingId}/cancel`).send({ reason: 'Unavailable', series: false }).expect(200);
  expect(await remaining()).toBe(10);
  await player.post(`${club}/bookings`).send({
    target: tableTarget(sample, clubHour(sample, 8, 10).at), expectedPrice: 1200,
    method: 'BUNDLE', bundlePurchaseId, idempotencyKey: retryKey(),
  }).expect(400);
  expect(await remaining()).toBe(10);

  await prisma.business.update({ where: { id: sample.club.id }, data: { coachingCancelHours: 240 } });
  const late = (await book(clubHour(sample, 9, 10).at)).body;
  const ended = await player.post(`/api/me/bookings/${late.placeId}/cancel`).send(await reviewedCancellation(player, late.placeId)).expect(200);
  expect(ended.body).toMatchObject({ lateCancel: true, bundleSessionReturned: false });
  expect(await remaining()).toBe(9);
  await owner.post(`${manage}/places/${late.placeId}/cancel`).send({ reason: '', giveBack: true }).expect(200);
  expect(await remaining()).toBe(10);
  expect((await player.get(`/api/me/bookings/${late.placeId}`).expect(200)).body).toMatchObject({ bundleSessionReturned: true });
  expect(await balanceOf(sample, sample.player.id)).toBe(before - 90_000);
});
