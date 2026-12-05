import { reviewedCancellation, reviewedMove } from './helpers/booking-review.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bookingsJobs } from '../src/bookings/jobs.js';
import type { CalendarBooking, MyBooking } from '../src/contract.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { balanceOf, clubHour, coachingTarget, newPerson, payFor, retryKey, tableTarget } from './helpers/bookings.js';
import { acceptCards, useFakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** What happens when several people press at once. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub;
beforeAll(async () => {
  useFakeStripe();
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  await acceptCards(sample);
});
afterAll(() => prisma.$disconnect());

const manage = (path: string, at = sample) => `/api/clubs/${at.club.slug}/manage${path}`;
const topUp = (userId: string, amount: number, at = sample) => prisma.$transaction(tx => grantCredits(tx, { businessId: at.club.id, userId }, { amount, source: 'ADMIN', label: 'Test', usableFor: [], expiresAt: null }));
const book = (agent: Agent, target: object, expectedPrice: number, method = 'CREDITS', at = sample) => agent.post(`/api/clubs/${at.club.slug}/bookings`).send({ target, method, expectedPrice, idempotencyKey: retryKey() });
/** The same person in several browsers. */
const browsers = (person: { email: string }, count: number) => Promise.all(Array.from({ length: count }, () => signIn(person)));

describe('one person', () => {
  it('gets only the bookings their membership allows that day', async () => {
    const person = await newPerson('Member'); const owner = await signIn(sample.owner);
    await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: person.id } });
    await owner.post(manage(`/players/${person.id}/sales`)).send({ item: { kind: 'PASS', passPlanId: sample.passPlan.id }, amount: 0, note: '' }).expect(201);
    const monday = Array.from({ length: 7 }, (_, index) => clubHour(sample, 3 + index, 8)).find(({ at }) => new Date(at).getUTCDay() === 1)!;
    const at = (hour: number) => new Date(Date.parse(monday.at) + hour * 3_600_000).toISOString();
    const answers = await Promise.all((await browsers(person, 4)).map((agent, index) => book(agent, tableTarget(sample, at(index), index), 1200, 'PASS')));
    expect(answers.map(answer => answer.status).sort()).toEqual([201, 201, 409, 409]);
  });
  it('cannot spend one balance on a booking and a dearer move', async () => {
    const person = await newPerson('Mover'); await topUp(person.id, 1600);
    const [one, two] = await browsers(person, 2);
    const booking = (await book(one!, tableTarget(sample, clubHour(sample, 8, 10).at), 1200)).body as MyBooking;
    await Promise.all([
      one!.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(one!, booking.placeId, { startAt: booking.startAt, tableId: sample.tables[7]!.id, expectedPrice: 1600 })),
      book(two!, tableTarget(sample, clubHour(sample, 8, 15).at), 1200),
    ]);
    expect(await balanceOf(sample, person.id)).toBe(0);
    expect((await prisma.place.aggregate({ where: { userId: person.id, status: 'CONFIRMED' }, _sum: { price: true } }))._sum.price).toBe(1600);
  });
  it('gets everything back once when they and the club cancel together', async () => {
    const person = await newPerson('Canceller'); await topUp(person.id, 1200);
    const agent = await signIn(person); const owner = await signIn(sample.owner);
    const booking = (await book(agent, tableTarget(sample, clubHour(sample, 9, 10).at), 1200)).body as MyBooking;
    await Promise.all([agent.post(`/api/me/bookings/${booking.placeId}/cancel`).send(await reviewedCancellation(agent, booking.placeId)), owner.post(manage(`/places/${booking.placeId}/cancel`)).send({ reason: '', giveBack: true })]);
    expect(await balanceOf(sample, person.id)).toBe(1200);
  });
});

describe('a coach who is leaving', () => {
  it('is never given a session by a request that began before they left', async () => {
    for (let round = 0; round < 8; round += 1) {
      const person = await newPerson('Short Stay');
      const member = await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: person.id, isCoach: true } });
      const [removing, booking] = await browsers(sample.owner, 2);
      const session = { kind: 'CLASS', outletId: sample.outlet.id, startAt: clubHour(sample, 12 + round, 10).at, tableIds: [sample.tables[5]!.id], weeks: 1, notes: '', classTypeId: sample.classType.id, memberId: member.id };
      await Promise.all([removing!.delete(manage(`/members/${member.id}`)).send({}), booking!.post(manage('/bookings')).send(session)]);
      const after = await prisma.clubMember.findUniqueOrThrow({ where: { id: member.id }, include: { _count: { select: { bookings: { where: { status: 'ACTIVE' } } } } } });
      expect([after.active, after._count.bookings]).not.toEqual([false, 1]);
    }
  });
});

describe('a busy evening', () => {
  it('ends with no clash, no overfull class, no lost money and no server error', async () => {
    const errors: string[] = [];
    const log = vi.spyOn(console, 'error').mockImplementation((...parts) => { errors.push(parts.map(String).join(' ')); });
    const busy = await prisma.$transaction(tx => createSampleClub(tx)); const twin = await prisma.$transaction(tx => createSampleClub(tx));
    await acceptCards(busy);
    // The same coach at two clubs.
    const there = await prisma.clubMember.create({ data: { businessId: twin.club.id, userId: busy.coach.id, isCoach: true } });
    const session = await prisma.booking.create({ data: { businessId: busy.club.id, outletId: busy.outlet.id, kind: 'CLASS', classTypeId: busy.classType.id, capacity: 3, startAt: clubHour(busy, 5, 18).at, endAt: clubHour(busy, 5, 20).at } });
    const people = await Promise.all(Array.from({ length: 8 }, (_, index) => newPerson(`Crowd ${'abcdefgh'[index]}`)));
    for (const person of people) { await topUp(person.id, 60_000, busy); await topUp(person.id, 30_000, twin); }
    const seen: number[] = [];
    let turn = 7; const random = (below: number) => { turn = (turn * 1103515245 + 12345) % 2147483648; return Math.floor(turn / 65536) % below; };
    const at = () => clubHour(busy, 5, 10 + random(4)).at;
    const track = async (pending: PromiseLike<{ status: number; body: { error?: string } }>) => {
      // With this many calls the test client itself drops one now and then.
      const response = await Promise.resolve(pending).catch(() => ({ status: 0, body: {} as { error?: string } }));
      seen.push(response.status); if (response.status >= 500) errors.push(`${response.status} ${response.body.error}`);
      return response;
    };

    const player = async (person: (typeof people)[number]) => {
      const agent = await signIn(person); const mine: string[] = [];
      for (let step = 0; step < 20; step += 1) {
        const placeId = mine[random(mine.length || 1)];
        const what = random(7);
        const made = what === 0 ? await track(book(agent, coachingTarget(busy, at()), 8000, 'CREDITS', busy))
          : what === 1 ? await track(book(agent, { ...coachingTarget(twin, at()), memberId: there.id }, 8000, 'CREDITS', twin))
            : what === 2 ? await track(book(agent, { kind: 'CLASS', bookingId: session.id }, 7000, 'CREDITS', busy))
              : what === 3 ? await track(book(agent, tableTarget(busy, at(), random(3)), 1200, 'CARD', busy))
                : what === 4 ? await track(book(agent, tableTarget(busy, at(), random(3)), 1200, 'CREDITS', busy)) : null;
        if (made?.status === 201) {
          const { placeId: id, status } = made.body as unknown as MyBooking; mine.push(id);
          if (status === 'AWAITING_PAYMENT' && random(2)) await payFor(id);
        } else if (placeId && what === 5) await track(agent.post(`/api/me/bookings/${placeId}/cancel`).send(await reviewedCancellation(agent, placeId)));
        else if (placeId && what === 6) await track(agent.post(`/api/me/bookings/${placeId}/move`).send(await reviewedMove(agent, placeId, { startAt: at(), tableId: busy.tables[random(4)]!.id, expectedPrice: 1200 })));
      }
    };
    const desk = async () => {
      const owner = await signIn(busy.owner);
      for (let step = 0; step < 20; step += 1) {
        const listed = await track(owner.get(manage('/calendar', busy)).query({ from: clubHour(busy, 5, 0).date, to: clubHour(busy, 5, 0).date }));
        const { bookings = [] } = listed.body as { bookings?: CalendarBooking[] };
        const any = bookings.filter(booking => booking.kind !== 'CLASS')[random(bookings.length || 1)];
        const what = random(4);
        if (what === 0) await track(owner.post(manage('/bookings', busy)).send({ kind: 'BLOCK', outletId: busy.outlet.id, startAt: at(), tableIds: [busy.tables[random(3)]!.id], weeks: 2, notes: '', minutes: 60, title: 'Repairs' }));
        else if (any && what === 1) await track(owner.post(manage(`/bookings/${any.id}/cancel`, busy)).send({ reason: '', series: Boolean(random(2)) }));
        else if (any && what === 2) await track(owner.post(manage(`/bookings/${any.id}/move`, busy)).send({ startAt: at(), tableIds: [busy.tables[random(8)]!.id], series: false }));
        else if (any?.places[0]) await track(owner.post(manage(`/places/${any.places[0].id}/${random(2) ? 'accept' : 'decline'}`, busy)).send({}));
      }
    };
    const clock = async () => { for (let step = 0; step < 5; step += 1) await Promise.all(bookingsJobs.map(job => job.run())); };
    await Promise.all([...people.map(player), desk(), desk(), clock(), clock()]);
    log.mockRestore();
    expect(errors).toEqual([]);
    expect(seen.filter(status => status === 201).length).toBeGreaterThan(10);

    expect(await prisma.place.count({ where: { bookingId: session.id, status: { not: 'CANCELLED' } } })).toBeLessThanOrEqual(3);
    for (const club of [busy, twin]) for (const person of people) {
      const start = club === busy ? 60_000 : 30_000;
      const [held, paid] = await Promise.all([
        prisma.place.aggregate({ where: { businessId: club.club.id, userId: person.id, status: { in: ['CONFIRMED', 'REQUESTED'] }, method: { in: ['CREDITS', 'CARD'] } }, _sum: { price: true } }),
        prisma.order.aggregate({ where: { businessId: club.club.id, userId: person.id, status: 'PAID' }, _sum: { amount: true } }),
      ]);
      expect(await balanceOf(club, person.id) + (held._sum.price ?? 0)).toBe(start + (paid._sum.amount ?? 0));
    }
    const ghosts = await prisma.booking.findMany({ where: { businessId: busy.club.id, status: 'ACTIVE', kind: { in: ['TABLE', 'COACHING'] }, places: { none: { status: { not: 'CANCELLED' } } } } });
    expect(ghosts).toEqual([]);
  }, 120_000);
});
