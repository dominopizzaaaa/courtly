import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/db.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import type { MyBooking } from '../src/contract.js';
import { moveAnswerUntil } from '../src/bookings/places.js';
import { lockOutlets } from '../src/locks.js';
import { grantCredits } from '../src/money/credits.js';
import { balanceOf, clubHour, coachingTarget, retryKey, tableTarget } from './helpers/bookings.js';
import { reviewedCancellation, reviewedMove } from './helpers/booking-review.js';
import { signIn } from './helpers/session.js';

type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let player: Agent; let coach: Agent; let day = 5;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  await prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId: sample.player.id }, { amount: 100000, source: 'ADMIN', label: 'Regression credits', usableFor: [], expiresAt: null }));
  [player, coach] = await Promise.all([signIn(sample.player), signIn(sample.coach)]);
});
afterEach(() => vi.useRealTimers());
afterAll(() => prisma.$disconnect());
const mine = async (id: string) => (await player.get(`/api/me/bookings/${id}`)).body as MyBooking;
async function book(coaching = false) {
  const at = clubHour(sample, day++, 10).at;
  const answer = await player.post(`/api/clubs/${sample.club.slug}/bookings`).send({
    target: coaching ? coachingTarget(sample, at) : tableTarget(sample, at),
    method: 'CREDITS', expectedPrice: coaching ? 8000 : 1200, idempotencyKey: retryKey(),
  }).expect(201);
  return answer.body as MyBooking;
}

/** Observe PostgreSQL actually waiting, rather than guessing with a sleep. */
async function acrossLockedDeadline(send: () => PromiseLike<{ status: number; body: unknown }>, before: number, after: number) {
  let held!: () => void; let release!: () => void;
  const ready = new Promise<void>(resolve => { held = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const blocker = prisma.$transaction(async tx => { await lockOutlets(tx, sample.outlet.id); held(); await gate; }, { timeout: 10_000 });
  await ready;
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(before));
  const answer = Promise.resolve(send());
  try {
    await expect.poll(async () => {
      const [row] = await prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'`;
      return Number(row!.count);
    }, { timeout: 3000 }).toBeGreaterThan(0);
    vi.setSystemTime(new Date(after));
  } finally { release(); await blocker; }
  return answer;
}

describe('reviewed player changes', () => {
  it.each(['cancel', 'move'] as const)('checks the %s cutoff after waiting for the booking lock', async action => {
    const booking = await book();
    const cutoff = Date.parse(booking.freeCancelUntil);
    await prisma.authSession.updateMany({ where: { userId: sample.player.id }, data: {
      lastSeenAt: new Date(cutoff), expiresAt: new Date(cutoff + 86400000),
    } });
    const input = action === 'cancel' ? await reviewedCancellation(player, booking.placeId)
      : { revision: booking.revision, startAt: new Date(Date.parse(booking.startAt) + 3600000).toISOString(), expectedPrice: 1200 };
    const response = await acrossLockedDeadline(() => player.post(`/api/me/bookings/${booking.placeId}/${action}`).send(input), cutoff - 1, cutoff + 1);
    expect(response.status).toBe(409);
    expect(await mine(booking.placeId)).toMatchObject({ status: 'CONFIRMED', startAt: booking.startAt });
  });
  it('refuses a changed cancellation return without ending or charging the booking', async () => {
    const booking = await book();
    const input = await reviewedCancellation(player, booking.placeId);
    const balance = await balanceOf(sample, sample.player.id);
    const afterCutoff = new Date(Date.parse(booking.freeCancelUntil) + 1);
    // Keep this synthetic browser signed in when the test advances the clock.
    await prisma.authSession.updateMany({ where: { userId: sample.player.id }, data: {
      lastSeenAt: afterCutoff, expiresAt: new Date(afterCutoff.getTime() + 86400000),
    } });
    // Date only: database networking and transaction timers keep real time.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(afterCutoff);
    await player.post(`/api/me/bookings/${booking.placeId}/cancel`).send(input).expect(409)
      .expect(({ body }) => expect(body.code).toBe('CHANGED_SINCE'));
    expect((await mine(booking.placeId)).status).toBe('CONFIRMED');
    expect(await balanceOf(sample, sample.player.id)).toBe(balance);
    const current = await reviewedCancellation(player, booking.placeId);
    expect(current).toMatchObject({ expectedCreditsBack: 0, expectedLateCancel: true });
    const cancelled = await player.post(`/api/me/bookings/${booking.placeId}/cancel`).send(current).expect(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', lateCancel: true, creditsReturned: 0 });
    await player.post(`/api/me/bookings/${booking.placeId}/cancel`).send(current).expect(200);
    expect(await balanceOf(sample, sample.player.id)).toBe(balance);
  });

  it('returns credits normally and refuses cancelling a booking moved after review', async () => {
    const booking = await book();
    const stale = await reviewedCancellation(player, booking.placeId);
    const startAt = new Date(Date.parse(booking.startAt) + 3600000).toISOString();
    await player.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(player, booking.placeId, { startAt, expectedPrice: 1200 })).expect(200);
    await player.post(`/api/me/bookings/${booking.placeId}/cancel`).send(stale).expect(409);
    expect((await mine(booking.placeId)).startAt).toBe(startAt);
    const cancelled = await player.post(`/api/me/bookings/${booking.placeId}/cancel`).send(await reviewedCancellation(player, booking.placeId)).expect(200);
    expect(cancelled.body).toMatchObject({ status: 'CANCELLED', creditsReturned: 1200, lateCancel: false });
  });

  it('refuses an equal-price stale move and accepts a newly reviewed destination', async () => {
    const booking = await book();
    const noon = new Date(Date.parse(booking.startAt) + 2 * 3600000).toISOString();
    const later = new Date(Date.parse(booking.startAt) + 4 * 3600000).toISOString();
    const stale = { revision: booking.revision, startAt: noon, expectedPrice: 1200 };
    await player.post(`/api/me/bookings/${booking.placeId}/move`).send({ ...stale, startAt: later }).expect(200);
    await player.post(`/api/me/bookings/${booking.placeId}/move`).send(stale).expect(409)
      .expect(({ body }) => expect(body.code).toBe('CHANGED_SINCE'));
    expect((await mine(booking.placeId)).startAt).toBe(later);
    await player.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(player, booking.placeId, { startAt: noon, expectedPrice: 1200 })).expect(200);
    expect((await mine(booking.placeId)).startAt).toBe(noon);
  });
});

describe('move request deadlines', () => {
  it('checks a move-answer deadline after waiting for its booking lock', async () => {
    const booking = await book(true);
    const accept = () => coach.post(`/api/clubs/${sample.club.slug}/manage/places/${booking.placeId}/accept`).send({});
    await accept().expect(200);
    const startAt = new Date(Date.parse(booking.startAt) + 3 * 3600000).toISOString();
    await player.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(player, booking.placeId, { startAt, expectedPrice: 8000 })).expect(200);
    const before = Date.now();
    await prisma.place.update({ where: { id: booking.placeId }, data: { moveRequestedAt: new Date(before - 23 * 3600000) } });
    const answer = await acrossLockedDeadline(accept, before, before + 3600000 + 1);
    expect(answer.status).toBe(409);
    expect((await mine(booking.placeId)).startAt).toBe(booking.startAt);
  });
  it('uses the earliest of 24 hours and two hours before either start', () => {
    const requested = new Date('2026-12-05T00:00:00Z');
    const place = { moveRequestedAt: requested, moveToStartAt: new Date('2026-12-08T00:00:00Z') };
    expect(moveAnswerUntil(new Date('2026-12-09T00:00:00Z'), place)?.toISOString()).toBe('2026-12-06T00:00:00.000Z');
    expect(moveAnswerUntil(new Date('2026-12-05T12:00:00Z'), place)?.toISOString()).toBe('2026-12-05T10:00:00.000Z');
    expect(moveAnswerUntil(new Date('2026-12-09T00:00:00Z'), { ...place, moveToStartAt: new Date('2026-12-05T14:00:00Z') })?.toISOString()).toBe('2026-12-05T12:00:00.000Z');
  });

  it('refuses an unswept expired move and preserves the old booking', async () => {
    const booking = await book(true);
    const accept = () => coach.post(`/api/clubs/${sample.club.slug}/manage/places/${booking.placeId}/accept`).send({});
    await accept().expect(200);
    const target = new Date(Date.parse(booking.startAt) + 3 * 3600000).toISOString();
    await player.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(player, booking.placeId, { startAt: target, expectedPrice: 8000 })).expect(200);
    await prisma.place.update({ where: { id: booking.placeId }, data: { moveRequestedAt: new Date(Date.now() - 25 * 3600000) } });
    await accept().expect(409);
    expect((await mine(booking.placeId)).startAt).toBe(booking.startAt);
  });
});
