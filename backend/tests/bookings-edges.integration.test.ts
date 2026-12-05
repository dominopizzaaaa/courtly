import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CreateBookingInput, MyBooking } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedMove } from './helpers/booking-review.js';
import { clubHour, coachingTarget, newPerson, retryKey, tableTarget } from './helpers/bookings.js';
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
  agent.post(`/api/clubs/${sample.club.slug}/bookings`).send({ method: 'CREDITS', idempotencyKey: retryKey(), ...input });
const booked = async (...args: Parameters<typeof book>) => {
  const response = await book(...args);
  if (response.status !== 201) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as MyBooking;
};
const mine = async (agent: Agent, placeId: string) => (await agent.get(`/api/me/bookings/${placeId}`)).body as MyBooking;
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
const topUp = (userId: string, amount: number) => prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId }, { amount, source: 'ADMIN', label: 'Test', usableFor: [], expiresAt: null }));
const askToMove = async (placeId: string, startAt: string) => player.post(`/api/me/bookings/${placeId}/move`).send(await reviewedMove(player, placeId, { startAt, expectedPrice: 8000 }));
const runOut = (placeId: string) => prisma.place.update({ where: { id: placeId }, data: { holdExpiresAt: new Date(Date.now() - 1) } });

let day = 4;
beforeEach(async () => { day += 1; await topUp(sample.player.id, 20_000); });

/** A confirmed 1-1 at `hour` on today's test day. */
async function session(hour: number) {
  const request = await booked(player, { target: coachingTarget(sample, clubHour(sample, day, hour).at), expectedPrice: 8000 });
  await coach.post(manage(`/places/${request.placeId}/accept`)).send({}).expect(200);
  return request;
}

describe('a coach accepting a move', () => {
  it('is not stopped by an unpaid hold that ran out on the same table', async () => {
    const moved = await session(10);
    const to = clubHour(sample, day, 15).at;
    expect((await askToMove(moved.placeId, to)).status).toBe(200);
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
    expect((await askToMove(moved.placeId, to)).status).toBe(200);
    const other = await newPerson('Late Asker'); await topUp(other.id, 8000);
    const unanswered = await booked(await signIn(other), { target: { ...coachingTarget(sample, to) }, expectedPrice: 8000 });
    await runOut(unanswered.placeId);
    const answer = await coach.post(manage(`/places/${moved.placeId}/accept`)).send({});
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ startAt: to });
  });
  it('is not stopped by Google Calendar, which only hides times from players', async () => {
    const moved = await session(10);
    const to = clubHour(sample, day, 15).at;
    expect((await askToMove(moved.placeId, to)).status).toBe(200);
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
  it('no longer stops the player asking for another time, before anything sweeps it', async () => {
    const moved = await session(10);
    expect((await askToMove(moved.placeId, clubHour(sample, day, 15).at)).status).toBe(200);
    await prisma.place.update({ where: { id: moved.placeId }, data: { moveRequestedAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect(await mine(player, moved.placeId)).toMatchObject({ canMove: true });
    const again = await askToMove(moved.placeId, clubHour(sample, day, 16).at);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ moveToStartAt: clubHour(sample, day, 16).at, startAt: moved.startAt });
  });
});
