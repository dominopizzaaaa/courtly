import { reviewedCancellation, reviewedMove } from './helpers/booking-review.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateBookingInput, MyBooking } from '../src/contract.js';
import { releaseExpiredHolds } from '../src/bookings/ending.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { balanceOf, clubHour, coachingTarget, newPerson, noticesTo, payFor, retryKey, storedMoveRequest, storedRequest, tableTarget } from './helpers/bookings.js';
import { acceptCards, useFakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';


type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let player: Agent; let coach: Agent;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  [player, coach] = await Promise.all([signIn(sample.player), signIn(sample.coach)]);
  useFakeStripe();
  await acceptCards(sample);
});
afterAll(() => prisma.$disconnect());

const book = (agent: Agent, input: Partial<CreateBookingInput> & Pick<CreateBookingInput, 'target' | 'expectedPrice'>, slug = sample.club.slug) =>
  agent.post(`/api/clubs/${slug}/bookings`).send({ method: 'CREDITS', idempotencyKey: retryKey(), agreed: true, ...input });
const booked = async (...args: Parameters<typeof book>) => {
  const response = await book(...args);
  if (response.status !== 201) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as MyBooking;
};
const mine = async (agent: Agent, placeId: string) => (await agent.get(`/api/me/bookings/${placeId}`)).body as MyBooking;
const cancel = async (agent: Agent, placeId: string) => agent.post(`/api/me/bookings/${placeId}/cancel`).send(await reviewedCancellation(agent, placeId));
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
const topUp = (userId: string, amount: number, extra: object = {}, at = sample) => prisma.$transaction(tx => grantCredits(tx, { businessId: at.club.id, userId }, { amount, source: 'ADMIN', label: 'Test', expiresAt: null, ...extra }));
let day = 5;
/** A fresh day for each test, beyond every cancellation limit. */
beforeEach(() => { day += 1; });

describe('the cancellation limit', () => {
  const setLimit = (tableCancelHours: number) => prisma.business.update({ where: { id: sample.club.id }, data: { tableCancelHours } });
  const before = (at: string, hours: number) => new Date(Date.parse(at) - hours * 3_600_000).toISOString();
  it('stays what it was when the person booked, also after a move, unless the club makes it kinder', async () => {
    const { at } = clubHour(sample, day, 10);
    const booking = await booked(player, { target: tableTarget(sample, at), expectedPrice: 1200 });
    const balance = await balanceOf(sample, sample.player.id);
    try {
      await setLimit(720);
      expect(await mine(player, booking.placeId)).toMatchObject({ freeCancelUntil: before(at, 72), creditsBackNow: 1200, canMove: true });
      const later = clubHour(sample, day, 11).at;
      const quote = await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: tableTarget(sample, later), moving: booking.placeId });
      expect(quote.body.freeCancelUntil).toBe(before(later, 72));
      expect((await player.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(player, booking.placeId, { startAt: later, expectedPrice: 1200 }))).body).toMatchObject({ freeCancelUntil: before(later, 72) });
      // The desk works by the same limit, and a new booking by the new one.
      const owner = await signIn(sample.owner);
      const row = await prisma.place.findUniqueOrThrow({ where: { id: booking.placeId } });
      expect((await owner.get(manage(`/bookings/${row.bookingId}`))).body.places[0].freeCancelUntil).toBe(before(later, 72));
      const other = await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: tableTarget(sample, clubHour(sample, day, 13).at) });
      expect(other.body.freeCancelUntil).toBe(before(clubHour(sample, day, 13).at, 720));
      await setLimit(24);
      expect((await mine(player, booking.placeId)).freeCancelUntil).toBe(before(later, 24));
      await setLimit(720);
      expect((await cancel(player, booking.placeId)).body).toMatchObject({ status: 'CANCELLED', lateCancel: false });
      expect(await balanceOf(sample, sample.player.id)).toBe(balance + 1200);
    } finally { await setLimit(72); }
  });
});

describe('booking a table', () => {
  it('confirms at once, takes the credits and makes the person a club player', async () => {
    const person = await newPerson('First Timer'); const agent = await signIn(person);
    await topUp(person.id, 5000);
    const { at } = clubHour(sample, day, 10);
    const booking = await booked(agent, { target: tableTarget(sample, at), expectedPrice: 1200, guest: { name: 'Little One', age: 7 } });
    expect(booking).toMatchObject({ status: 'CONFIRMED', kind: 'TABLE', method: 'CREDITS', price: 1200, guestName: 'Little One', canCancel: true, canMove: true, creditsBackNow: 1200, orderId: null, tables: [{ number: 1, tierName: 'Normal' }] });
    expect(await balanceOf(sample, person.id)).toBe(3800);
    expect(await prisma.clubPlayer.count({ where: { businessId: sample.club.id, userId: person.id } })).toBe(1);
    expect((await noticesTo(person.id)).map(notice => [notice.type, notice.href])).toEqual([['BOOKING_CONFIRMED', `/bookings/${booking.placeId}`]]);
  });
  it('answers a retry with the same booking, even two at the same moment', async () => {
    const { at } = clubHour(sample, day, 10);
    const before = await balanceOf(sample, sample.player.id);
    const input = { target: tableTarget(sample, at), expectedPrice: 1200, idempotencyKey: retryKey() };
    const browsers = await Promise.all([1, 2, 3].map(() => signIn(sample.player)));
    const answers = await Promise.all(browsers.map(agent => book(agent, input)));
    const later = await book(player, input);
    expect(new Set([...answers, later].map(answer => answer.body.placeId)).size).toBe(1);
    expect([...answers, later].map(answer => answer.status)).toEqual([201, 201, 201, 201]);
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 1200);
  });
  it('gives the last table to one of two people', async () => {
    const { at } = clubHour(sample, day, 10);
    const others = await Promise.all(['Ann One', 'Ben Two'].map(async name => { const person = await newPerson(name); await topUp(person.id, 2000); return { person, agent: await signIn(person) }; }));
    const answers = await Promise.all(others.map(({ agent }) => book(agent, { target: tableTarget(sample, at, 7), expectedPrice: 1600 })));
    expect(answers.map(answer => answer.status).sort()).toEqual([201, 409]);
    const loser = answers.findIndex(answer => answer.status === 409);
    expect(answers[loser]!.body).toMatchObject({ code: 'SLOT_TAKEN', error: 'That table was just taken. Please pick another.' });
    expect(await balanceOf(sample, others[loser]!.person.id)).toBe(2000);
  });
  it('never spends one balance twice', async () => {
    const person = await newPerson('Tight Budget'); await topUp(person.id, 1500); const browsers = await Promise.all([0, 1, 2].map(() => signIn(person)));
    const { at } = clubHour(sample, day, 10);
    const answers = await Promise.all(browsers.map((agent, index) => book(agent, { target: tableTarget(sample, at, index), expectedPrice: 1200 })));
    expect(answers.map(answer => answer.status).sort()).toEqual([201, 409, 409]);
    expect(answers.find(answer => answer.status === 409)!.body.code).toBe('NOT_ENOUGH_CREDITS');
    expect(await balanceOf(sample, person.id)).toBe(300);
    expect(await prisma.booking.count({ where: { businessId: sample.club.id, startAt: at, status: 'ACTIVE' } })).toBe(1);
  });
  it('refuses another price, closed hours, odd starts and the past', async () => {
    const { at } = clubHour(sample, day, 10);
    const refused = async (startAt: string, expectedPrice = 1200) => { const { status, body } = await book(player, { target: tableTarget(sample, startAt), expectedPrice }); return [status, body.code, body.price]; };
    expect(await refused(at, 1000)).toEqual([409, 'QUOTE_CHANGED', 1200]);
    expect(await refused(clubHour(sample, day, 23).at)).toEqual([409, 'TIME_NOT_BOOKABLE', undefined]);
    expect(await refused(new Date(Date.parse(at) + 600_000).toISOString())).toEqual([400, undefined, undefined]);
    expect(await refused(clubHour(sample, -1, 10).at)).toEqual([409, 'TIME_NOT_BOOKABLE', undefined]);
    expect(await refused(clubHour(sample, 400, 10).at)).toEqual([409, 'TIME_NOT_BOOKABLE', undefined]);
  });
  it('keeps a membership to its tables, hours and bookings a day', async () => {
    const person = await newPerson('Pass Holder'); const agent = await signIn(person); const other = await signIn(person);
    const now = new Date();
    await prisma.pass.create({ data: {
      businessId: sample.club.id, userId: person.id, planId: sample.passPlan.id, name: 'Off-peak membership', tierIds: [sample.tiers.normal.id], maxBookingsPerDay: 1,
      windows: [{ weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 480, endMinute: 720 }], startsAt: now, endsAt: new Date(now.getTime() + 30 * 86_400_000),
    } });
    const { at } = clubHour(sample, day, 9);
    // A refusal names the rule that was broken, so the page can say it.
    const refusal = async (dayAhead: number, hour: number, table: number) => {
      const quote = (await agent.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: tableTarget(sample, clubHour(sample, dayAhead, hour).at, table) })).body;
      return [quote.methods.some((method: { method: string }) => method.method === 'PASS'), ...quote.refusedPasses.map((item: { reason: string }) => item.reason)];
    };
    expect(await refusal(day, 9, 0)).toEqual([true]);
    expect(await refusal(day, 9, 4)).toEqual([false, 'TIER']);
    expect(await refusal(day, 15, 0)).toEqual([false, 'TIME']);
    expect(await refusal(45, 9, 0)).toEqual([false, 'DATES']);
    const answers = await Promise.all([agent, other].map((browser, index) => book(browser, { target: tableTarget(sample, at, index), expectedPrice: 1200, method: 'PASS' })));
    expect(answers.map(answer => answer.status).sort()).toEqual([201, 409]);
    const placed = answers.find(answer => answer.status === 201)!.body as MyBooking;
    expect(placed).toMatchObject({ method: 'PASS', price: 0, creditsBackNow: 0, passDailyLimit: 1 });
    expect(await refusal(day, 9, 3)).toEqual([false, 'IN_USE']);
    expect(await refusal(day, 11, 3)).toEqual([false, 'DAY_LIMIT']);
    expect((await book(agent, { target: tableTarget(sample, clubHour(sample, day + 1, 9).at, 4), expectedPrice: 1400, method: 'PASS' })).status).toBe(409);
    // A move checks the entire new length against the membership and counts other bookings on the destination day.
    const move = async (hour: number, minutes = 60, when = day) => agent.post(`/api/me/bookings/${placed.placeId}/move`).send(await reviewedMove(agent, placed.placeId, { startAt: clubHour(sample, when, hour).at, minutes, expectedPrice: 0 }));
    expect((await move(14)).status).toBe(409);
    expect((await move(11, 120)).status).toBe(409);
    await booked(agent, { target: tableTarget(sample, clubHour(sample, day + 1, 8).at), expectedPrice: 1200, method: 'PASS' });
    expect((await move(10, 120, day + 1)).status).toBe(409);
    expect((await move(10, 120)).body).toMatchObject({ startAt: clubHour(sample, day, 10).at, endAt: clubHour(sample, day, 12).at, price: 0 });
    // In time, cancelling frees the day's booking. Too late, nothing comes back.
    const again = () => book(agent, { target: tableTarget(sample, clubHour(sample, day, 8).at), expectedPrice: 1200, method: 'PASS' });
    await cancel(agent, placed.placeId);
    const second = await again(); expect(second.status).toBe(201);
    const limit = async (tableCancelHours: number) => prisma.business.update({ where: { id: sample.club.id }, data: { tableCancelHours } });
    await limit(720); await prisma.place.update({ where: { id: second.body.placeId }, data: { cancelHours: 720 } });
    expect((await cancel(agent, second.body.placeId)).body).toMatchObject({ lateCancel: true });
    await limit(72);
    expect((await again()).status).toBe(409);
  });
});

it('uses one balance for table, class and coaching bookings', async () => {
  const person = await newPerson('General Credits'); const agent = await signIn(person);
  await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: person.id } });
  await topUp(person.id, 20_000);
  const tableAt = clubHour(sample, day, 10).at;
  const coachAt = clubHour(sample, day, 12).at;
  const classAt = clubHour(sample, day, 14).at;
  const session = await prisma.booking.create({ data: { businessId: sample.club.id, outletId: sample.outlet.id, kind: 'CLASS', classTypeId: sample.classType.id, capacity: 4, startAt: classAt, endAt: new Date(Date.parse(classAt) + 7_200_000) } });
  const search = await coach.get(manage('/player-search')).query({ q: 'General Credits', price: 8000, use: 'COACHING' });
  expect(search.body).toEqual([expect.objectContaining({ userId: person.id, enoughFor: true })]);
  let balance = 20_000;
  for (const [target, expectedPrice] of [
    [tableTarget(sample, tableAt), 1200], [coachingTarget(sample, coachAt), 8000], [{ kind: 'CLASS', bookingId: session.id }, 7000],
  ] as const) {
    expect((await agent.post(`/api/clubs/${sample.club.slug}/quote`).send({ target })).body.methods).toContainEqual({ method: 'CREDITS', balance, enough: true });
    expect((await book(agent, { target, expectedPrice })).status).toBe(201);
    balance -= expectedPrice;
  }
  expect(await balanceOf(sample, person.id)).toBe(3800);
});

describe('cancelling', () => {
  it('returns credits before the limit and nothing after it', async () => {
    const start = await balanceOf(sample, sample.player.id);
    const early = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at), expectedPrice: 1200 });
    expect((await cancel(player, early.placeId)).body).toMatchObject({ status: 'CANCELLED', lateCancel: false, canCancel: false });
    expect(await balanceOf(sample, sample.player.id)).toBe(start);
    // Pressing it again changes nothing, and the table is free.
    expect((await cancel(player, early.placeId)).status).toBe(200);
    expect(await balanceOf(sample, sample.player.id)).toBe(start);
    expect((await book(player, { target: tableTarget(sample, clubHour(sample, day, 10).at), expectedPrice: 1200 })).status).toBe(201);

    const late = await booked(player, { target: tableTarget(sample, clubHour(sample, 2, 10).at), expectedPrice: 1200 });
    expect(late).toMatchObject({ canCancel: true, canMove: false, creditsBackNow: 0 });
    expect((await cancel(player, late.placeId)).body).toMatchObject({ status: 'CANCELLED', lateCancel: true });
    // The desk hears about both, so a free table is not missed.
    expect((await noticesTo(sample.owner.id)).filter(notice => notice.type === 'BOOKING_CANCELLED').map(notice => notice.body)).toEqual(expect.arrayContaining([expect.stringContaining('late cancellation')]));
    expect(await balanceOf(sample, sample.player.id)).toBe(start - 2400);
  });
  it('is only for the person who booked', async () => {
    const booking = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at), expectedPrice: 1200 });
    const stranger = await signIn(await newPerson('Some Stranger'));
    expect((await stranger.get(`/api/me/bookings/${booking.placeId}`)).status).toBe(404);
    expect((await cancel(stranger, booking.placeId)).status).toBe(404);
    expect((await stranger.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(stranger, booking.placeId, { startAt: clubHour(sample, day, 12).at, expectedPrice: 1200 }))).status).toBe(404);
  });
});

describe('paying by card', () => {
  it('holds a table for 15 minutes, then confirms it or lets it go', async () => {
    const { at } = clubHour(sample, day, 10);
    const held = await booked(player, { target: tableTarget(sample, at), expectedPrice: 1200, method: 'CARD' });
    expect(held).toMatchObject({ status: 'AWAITING_PAYMENT', orderId: expect.any(String), creditsBackNow: 0 });
    expect(Date.parse(held.holdExpiresAt!) - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(Date.parse(held.holdExpiresAt!) - Date.now()).toBeLessThanOrEqual(15 * 60_000);
    expect(await payFor(held.placeId)).toBe('CONFIRMED');
    expect(await payFor(held.placeId)).toBe('CONFIRMED');
    expect(await mine(player, held.placeId)).toMatchObject({ status: 'CONFIRMED', orderId: null, creditsBackNow: 1200 });

    const unpaid = await booked(player, { target: tableTarget(sample, at, 1), expectedPrice: 1200, method: 'CARD' });
    await prisma.place.update({ where: { id: unpaid.placeId }, data: { holdExpiresAt: new Date(Date.now() - 1) } });
    // The next person takes it before any background job runs.
    const next = await newPerson('Next Person'); await topUp(next.id, 1200);
    expect((await book(await signIn(next), { target: tableTarget(sample, at, 1), expectedPrice: 1200 })).status).toBe(201);
    expect(await mine(player, unpaid.placeId)).toMatchObject({ status: 'CANCELLED', orderId: null });
    expect(await payFor(unpaid.placeId)).toBe('GONE');
  });
  it('turns a paid place into credits that never expire', async () => {
    const before = await balanceOf(sample, sample.player.id);
    const held = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at, 4), expectedPrice: 1400, method: 'CARD' });
    await payFor(held.placeId);
    await cancel(player, held.placeId);
    expect(await balanceOf(sample, sample.player.id)).toBe(before + 1400);
    expect(await prisma.creditLot.findFirstOrThrow({ where: { userId: sample.player.id, source: 'REFUND' } })).toMatchObject({ remaining: 1400, expiresAt: null, usableFor: [], orderId: held.orderId });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: held.orderId! } })).status).toBe('PAID');
  });
  it('is refused when the club cannot take cards, and for too many unpaid holds', async () => {
    const { at } = clubHour(sample, day, 10);
    const person = await signIn(await newPerson('Hoarder'));
    const answers = [];
    for (let index = 0; index < 6; index += 1) answers.push((await book(person, { target: tableTarget(sample, at, index), expectedPrice: index < 4 ? 1200 : 1400, method: 'CARD' })).status);
    expect(answers).toEqual([201, 201, 201, 201, 201, 409]);
    await prisma.businessPaymentAccount.updateMany({ where: { businessId: sample.club.id }, data: { checkoutDisabledAt: new Date() } });
    expect((await book(player, { target: tableTarget(sample, at, 7), expectedPrice: 1600, method: 'CARD' })).body.code).toBe('ONLINE_PAYMENT_UNAVAILABLE');
    await prisma.businessPaymentAccount.updateMany({ where: { businessId: sample.club.id }, data: { checkoutDisabledAt: null } });
  });
});

describe('moving a table', () => {
  it('charges or returns the difference', async () => {
    const before = await balanceOf(sample, sample.player.id);
    const { at } = clubHour(sample, day, 10);
    const booking = await booked(player, { target: tableTarget(sample, at), expectedPrice: 1200 });
    const move = async (body: object) => player.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(player, booking.placeId, body));
    expect((await move({ startAt: at, tableId: sample.tables[7]!.id, expectedPrice: 1200 })).body).toMatchObject({ code: 'QUOTE_CHANGED', price: 1600 });
    expect((await move({ startAt: at, tableId: sample.tables[7]!.id, expectedPrice: 1600 })).body).toMatchObject({ price: 1600, tables: [{ number: 8 }] });
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 1600);
    const later = clubHour(sample, day, 11).at;
    expect((await move({ startAt: later, tableId: sample.tables[1]!.id, expectedPrice: 1200 })).body).toMatchObject({ price: 1200, startAt: later, tables: [{ number: 2 }] });
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 1200);
    await cancel(player, booking.placeId);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
  });
  it('returns part of a card payment as credits, and the rest on cancelling', async () => {
    const before = await balanceOf(sample, sample.player.id);
    const { at } = clubHour(sample, day, 10);
    const booking = await booked(player, { target: tableTarget(sample, at, 7), expectedPrice: 1600, method: 'CARD' });
    await payFor(booking.placeId);
    expect((await player.post(`/api/me/bookings/${booking.placeId}/move`).send(await reviewedMove(player, booking.placeId, { startAt: at, tableId: sample.tables[0]!.id, expectedPrice: 1200 }))).body).toMatchObject({ price: 1200, creditsBackNow: 1200 });
    expect(await balanceOf(sample, sample.player.id)).toBe(before + 400);
    await cancel(player, booking.placeId);
    expect(await balanceOf(sample, sample.player.id)).toBe(before + 1600);
  });
  it('cannot land on a taken table', async () => {
    const first = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at), expectedPrice: 1200 });
    const second = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 11).at), expectedPrice: 1200 });
    const answer = await player.post(`/api/me/bookings/${second.placeId}/move`).send(await reviewedMove(player, second.placeId, { startAt: clubHour(sample, day, 10).at, tableId: sample.tables[0]!.id, expectedPrice: 1200 }));
    expect([answer.status, answer.body.code]).toEqual([409, 'SLOT_TAKEN']);
    // Without naming a table it keeps its own when free, or takes one like it.
    const moved = (await player.post(`/api/me/bookings/${second.placeId}/move`).send(await reviewedMove(player, second.placeId, { startAt: clubHour(sample, day, 10).at, expectedPrice: 1200 }))).body as MyBooking;
    expect(moved.tables).toEqual([expect.objectContaining({ tierName: 'Normal' })]);
    expect(moved.tables[0]!.id).not.toBe(first.tables[0]!.id);
  });
});

describe('1-1 coaching', () => {
  const ask = (at: string, method: 'CREDITS' | 'CARD' = 'CREDITS', agent = player) => booked(agent, { target: coachingTarget(sample, at), expectedPrice: 8000, method });
  const answer = (placeId: string, what: 'accept' | 'decline', body: object = {}) => coach.post(manage(`/places/${placeId}/${what}`)).send(body);
  const coachHeard = async (title: string) => (await noticesTo(sample.coach.id)).filter(notice => notice.title === title).length;
  beforeEach(() => topUp(sample.player.id, 20_000));

  it('is booked at once when the player has checked with the coach, and the coach is told', async () => {
    const before = await balanceOf(sample, sample.player.id);
    const { at } = clubHour(sample, day, 10);
    // Owner decision, 2026-12-08: the tick replaces the coach's answer.
    const unticked = await book(player, { target: coachingTarget(sample, at), expectedPrice: 8000, agreed: undefined });
    expect([unticked.status, unticked.body.error]).toEqual([400, 'Please confirm you have checked this with your coach.']);
    expect(await prisma.booking.count({ where: { businessId: sample.club.id, kind: 'COACHING', startAt: new Date(at) } })).toBe(0);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);

    const quote = await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: coachingTarget(sample, at) });
    expect(quote.body.needsApproval).toBeNull();
    const heard = await coachHeard('Pat Player booked 1-1 coaching with you');
    const session = await ask(at);
    expect(session).toMatchObject({ status: 'CONFIRMED', coachName: 'Chen Coach', canMove: true, creditsBackNow: 8000, tables: [{ number: 1 }], holdExpiresAt: null });
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 8000);
    expect((await book(player, { target: coachingTarget(sample, at), expectedPrice: 8000 })).body.code).toBe('ALREADY_YOURS');
    expect(await coachHeard('Pat Player booked 1-1 coaching with you')).toBe(heard + 1);
    expect((await noticesTo(sample.player.id)).at(-1)).toMatchObject({ type: 'BOOKING_CONFIRMED' });
    expect(await prisma.booking.findFirstOrThrow({ where: { places: { some: { id: session.placeId } } } })).toMatchObject({ coachPay: 5000, coachPayDue: true });
  });
  it('can start sooner than a coach used to need to answer', async () => {
    // Within the two hours a coach once needed. Closed hours may still refuse it, never "too soon".
    const soon = new Date(Date.now() + 60 * 60_000);
    soon.setUTCMinutes(soon.getUTCMinutes() < 30 ? 30 : 60, 0, 0);
    const answer = await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: coachingTarget(sample, soon.toISOString()) });
    expect(String(answer.body.error ?? '')).not.toMatch(/too soon/u);
  });
  it('by card reaches the coach once paid, and only once', async () => {
    const title = 'Pat Player booked 1-1 coaching with you';
    const heard = await coachHeard(title);
    const held = await ask(clubHour(sample, day, 10).at, 'CARD');
    expect(held).toMatchObject({ status: 'AWAITING_PAYMENT', orderId: expect.any(String) });
    expect(await coachHeard(title)).toBe(heard);
    expect(await payFor(held.placeId)).toBe('CONFIRMED');
    expect(await payFor(held.placeId)).toBe('CONFIRMED');
    expect(await coachHeard(title)).toBe(heard + 1);
    // One never paid for is not news to a coach who never heard of it.
    const unpaid = await ask(clubHour(sample, day, 12).at, 'CARD');
    await prisma.place.update({ where: { id: unpaid.placeId }, data: { holdExpiresAt: new Date(Date.now() - 1) } });
    await releaseExpiredHolds();
    expect(await mine(player, unpaid.placeId)).toMatchObject({ status: 'CANCELLED' });
    expect(await coachHeard('Pat Player did not pay in time')).toBe(0);
  });
  it('still answers requests made before 1-1s were booked at once', async () => {
    const before = await balanceOf(sample, sample.player.id);
    const request = await storedRequest(sample, sample.player.id, clubHour(sample, day, 10).at);
    expect(await mine(player, request.placeId)).toMatchObject({ status: 'REQUESTED', canMove: false, creditsBackNow: 8000 });
    expect((await answer(request.placeId, 'accept')).body).toMatchObject({ places: [{ status: 'CONFIRMED' }], detailsHidden: false });
    expect((await answer(request.placeId, 'accept')).status).toBe(409);
    expect((await noticesTo(sample.player.id)).at(-1)).toMatchObject({ type: 'REQUEST_ACCEPTED' });
    const declined = await storedRequest(sample, sample.player.id, clubHour(sample, day, 12).at);
    await answer(declined.placeId, 'decline', { reason: 'On leave' });
    expect(await mine(player, declined.placeId)).toMatchObject({ status: 'CANCELLED', cancelReason: 'On leave', lateCancel: false });
    const ignored = await storedRequest(sample, sample.player.id, clubHour(sample, day, 14).at, 'CREDITS', { holdExpiresAt: new Date(Date.now() - 1) });
    expect((await answer(ignored.placeId, 'accept')).status).toBe(409);
    // Two sweeps at once return the credits once.
    await Promise.all([releaseExpiredHolds(), releaseExpiredHolds()]);
    expect(await mine(player, ignored.placeId)).toMatchObject({ status: 'CANCELLED' });
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 8000);
    expect((await noticesTo(sample.player.id)).map(notice => notice.type).slice(-2)).toEqual(['REQUEST_DECLINED', 'REQUEST_EXPIRED']);
  });
  it('by card, from before, is paid after the coach accepts, and the coach hears it was paid', async () => {
    const request = await storedRequest(sample, sample.player.id, clubHour(sample, day, 10).at, 'CARD');
    await answer(request.placeId, 'accept');
    expect(await mine(player, request.placeId)).toMatchObject({ status: 'AWAITING_PAYMENT', orderId: expect.any(String) });
    expect((await noticesTo(sample.player.id)).at(-1)).toMatchObject({ type: 'PAYMENT_NEEDED' });
    expect(await payFor(request.placeId)).toBe('CONFIRMED');
    expect((await noticesTo(sample.coach.id)).at(-1)).toMatchObject({ title: 'Pat Player has paid' });
    const unpaid = await storedRequest(sample, sample.player.id, clubHour(sample, day, 12).at, 'CARD');
    await answer(unpaid.placeId, 'accept');
    await prisma.place.update({ where: { id: unpaid.placeId }, data: { holdExpiresAt: new Date(Date.now() - 1) } });
    await releaseExpiredHolds();
    expect(await mine(player, unpaid.placeId)).toMatchObject({ status: 'CANCELLED' });
    expect((await noticesTo(sample.coach.id)).at(-1)).toMatchObject({ title: 'Pat Player did not pay in time' });
  });
  it('moves at once when the player has checked with the coach, and the coach is told', async () => {
    const from = clubHour(sample, day, 10).at; const to = clubHour(sample, day, 15).at;
    const session = await ask(from);
    const move = async (startAt: string, extra: object = { agreed: true }) => player.post(`/api/me/bookings/${session.placeId}/move`).send(await reviewedMove(player, session.placeId, { startAt, expectedPrice: 8000, ...extra }));
    const unticked = await move(to, {});
    expect([unticked.status, unticked.body.error]).toEqual([400, 'Please confirm you have checked this with your coach.']);
    expect(await mine(player, session.placeId)).toMatchObject({ startAt: from });
    const balance = await balanceOf(sample, sample.player.id);
    expect((await move(to)).body).toMatchObject({ status: 'CONFIRMED', startAt: to, moveToStartAt: null, canMove: true, price: 8000 });
    expect(await balanceOf(sample, sample.player.id)).toBe(balance);
    expect((await noticesTo(sample.coach.id)).at(-1)).toMatchObject({ type: 'BOOKING_MOVED', title: 'Moved: 1-1 coaching' });
    // A time that is gone is refused, and the session stays where it is.
    await prisma.closure.create({ data: { outletId: sample.outlet.id, startAt: from, endAt: new Date(Date.parse(from) + 3_600_000) } });
    expect((await move(from)).body.code).toBe('TIME_NOT_BOOKABLE');
    await prisma.closure.deleteMany({ where: { outletId: sample.outlet.id } });
    expect(await mine(player, session.placeId)).toMatchObject({ startAt: to });
  });
  it('still answers a move asked for before moves were at once', async () => {
    const from = clubHour(sample, day, 10).at; const to = clubHour(sample, day, 15).at;
    const session = await ask(from);
    await storedMoveRequest(session.placeId, to);
    expect(await mine(player, session.placeId)).toMatchObject({ startAt: from, moveToStartAt: to, canMove: false });
    expect((await player.post(`/api/me/bookings/${session.placeId}/move`).send(await reviewedMove(player, session.placeId, { startAt: to, expectedPrice: 8000, agreed: true }))).status).toBe(409);
    await answer(session.placeId, 'decline', { reason: '' });
    expect(await mine(player, session.placeId)).toMatchObject({ startAt: from, moveToStartAt: null });
    await storedMoveRequest(session.placeId, to);
    expect((await answer(session.placeId, 'accept')).body).toMatchObject({ startAt: to });
    expect(await mine(player, session.placeId)).toMatchObject({ status: 'CONFIRMED', startAt: to, moveToStartAt: null });
  });
  it('never books one coach twice, even through two clubs at once', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const there = await prisma.clubMember.create({ data: { businessId: other.club.id, userId: sample.coach.id, isCoach: true } });
    const { at } = clubHour(sample, day, 10);
    const otherPlayer = await signIn(other.player);
    const answers = await Promise.all([
      book(player, { target: coachingTarget(sample, at), expectedPrice: 8000 }),
      book(otherPlayer, { target: { ...coachingTarget(other, at), memberId: there.id }, expectedPrice: 8000 }, other.club.slug),
    ]);
    expect(answers.map(response => response.status).sort()).toEqual([201, 409]);
  });
  it('pays the coach for a late cancellation unless the club says otherwise', async () => {
    const dueAfterLateCancel = async (hour: number) => {
      const session = await ask(clubHour(sample, day, hour).at);
      const booking = await prisma.booking.findFirstOrThrow({ where: { places: { some: { id: session.placeId } } } });
      await prisma.booking.update({ where: { id: booking.id }, data: { startAt: clubHour(sample, 1, hour).at, endAt: clubHour(sample, 1, hour + 1).at } });
      // One hour of notice is always too late for a limit of 48 hours.
      await prisma.business.update({ where: { id: sample.club.id }, data: { coachingCancelHours: 48 } });
      await prisma.place.update({ where: { id: session.placeId }, data: { cancelHours: 48 } });
      expect((await cancel(player, session.placeId)).body).toMatchObject({ lateCancel: true });
      await prisma.business.update({ where: { id: sample.club.id }, data: { coachingCancelHours: 24 } });
      return prisma.booking.findUniqueOrThrow({ where: { id: booking.id } });
    };
    expect(await dueAfterLateCancel(10)).toMatchObject({ status: 'CANCELLED', coachPayDue: true });
    await prisma.business.update({ where: { id: sample.club.id }, data: { payCoachForLateCancel: false } });
    expect(await dueAfterLateCancel(12)).toMatchObject({ status: 'CANCELLED', coachPayDue: false });
    await prisma.business.update({ where: { id: sample.club.id }, data: { payCoachForLateCancel: true } });
  });
});

describe('a longer or shorter table', () => {
  const moveTo = async (placeId: string, body: object) => player.post(`/api/me/bookings/${placeId}/move`).send(await reviewedMove(player, placeId, body));
  const quoteMoving = async (placeId: string, target: object) => (await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target, moving: placeId })).body;
  it('a player can move a table the club made free at its original length', async () => {
    const owner = await signIn(sample.owner);
    const { at } = clubHour(sample, day, 10);
    const { body } = await owner.post(manage('/bookings')).send({
      kind: 'TABLE', outletId: sample.outlet.id, startAt: at, minutes: 60,
      tableIds: [sample.tables[0]!.id], weeks: 1, notes: '', for: { userId: sample.player.id }, method: 'FREE',
    }).expect(201);
    const { id: placeId } = await prisma.place.findFirstOrThrow({ where: { bookingId: body.bookings[0].id, userId: sample.player.id } });
    const refused = await moveTo(placeId, { startAt: at, minutes: 120, expectedPrice: 0 });
    expect([refused.status, refused.body.error]).toEqual([409, 'This booking was made free by the club, so it keeps its length. Ask the club to change it.']);
    expect(await mine(player, placeId)).toMatchObject({ startAt: at, endAt: clubHour(sample, day, 11).at, price: 0 });
    const later = clubHour(sample, day, 12).at;
    expect((await moveTo(placeId, { startAt: later, minutes: 60, expectedPrice: 0 })).body).toMatchObject({ startAt: later, endAt: clubHour(sample, day, 13).at, price: 0 });
  });
  it('takes more credits for more time and gives some back for less, at the price the quote showed', async () => {
    const person = await newPerson('Longer Table'); await topUp(person.id, 3000); const agent = await signIn(person);
    const { at } = clubHour(sample, day, 10);
    const table = await booked(agent, { target: tableTarget(sample, at), expectedPrice: 1200 });
    const quoteFor = async (minutes: number) => (await agent.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: tableTarget(sample, at, 0, minutes), moving: table.placeId })).body.price as number;
    const move = async (body: object) => agent.post(`/api/me/bookings/${table.placeId}/move`).send(await reviewedMove(agent, table.placeId, body));
    const longer = await quoteFor(120);
    expect(longer).toBe(2400);
    expect((await move({ startAt: at, minutes: 120, expectedPrice: 1200 })).body.code).toBe('QUOTE_CHANGED');
    expect((await move({ startAt: at, minutes: 120, expectedPrice: longer })).body).toMatchObject({ startAt: at, endAt: clubHour(sample, day, 12).at, price: longer });
    expect(await balanceOf(sample, person.id)).toBe(3000 - longer);
    const shorter = await quoteFor(60);
    expect((await move({ startAt: at, minutes: 60, expectedPrice: shorter })).body).toMatchObject({ endAt: clubHour(sample, day, 11).at, price: shorter });
    expect(await balanceOf(sample, person.id)).toBe(3000 - shorter);
    // Not enough credits for the longest one: nothing changes.
    const longest = await quoteFor(180);
    expect(longest - shorter).toBeGreaterThan(3000 - shorter);
    expect((await move({ startAt: at, minutes: 180, expectedPrice: longest })).body.code).toBe('NOT_ENOUGH_CREDITS');
    expect(await mine(agent, table.placeId)).toMatchObject({ endAt: clubHour(sample, day, 11).at, price: shorter });
  });
  it('keeps to the club’s longest booking and its table’s free time', async () => {
    await topUp(sample.player.id, 5000);
    const { at } = clubHour(sample, day, 10);
    const table = await booked(player, { target: tableTarget(sample, at, 4), expectedPrice: 1400 });
    expect((await moveTo(table.placeId, { startAt: at, minutes: sample.club.maxBookingMinutes + 30, tableId: sample.tables[4]!.id, expectedPrice: 0 })).status).toBe(400);
    const neighbour = await newPerson('Next Hour'); await topUp(neighbour.id, 5000);
    await booked(await signIn(neighbour), { target: tableTarget(sample, clubHour(sample, day, 11).at, 4), expectedPrice: 1400 });
    expect((await quoteMoving(table.placeId, tableTarget(sample, at, 4, 120))).code).toBe('SLOT_TAKEN');
    expect((await moveTo(table.placeId, { startAt: at, minutes: 120, tableId: sample.tables[4]!.id, expectedPrice: 2800 })).body.code).toBe('SLOT_TAKEN');
  });
});

describe('classes', () => {
  const schedule = (at: string, capacity: number) => prisma.booking.create({ data: {
    businessId: sample.club.id, outletId: sample.outlet.id, kind: 'CLASS', classTypeId: sample.classType.id, capacity, startAt: at, endAt: new Date(Date.parse(at) + 7_200_000), coachMemberId: sample.coachMember.id, coachUserId: sample.coach.id,
  } });
  it('fill up to their capacity and no further', async () => {
    const session = await schedule(clubHour(sample, day, 10).at, 2);
    const people = await Promise.all(['Amy A', 'Bo B', 'Cy C'].map(async name => { const person = await newPerson(name); await topUp(person.id, 7000); return signIn(person); }));
    const target = { kind: 'CLASS' as const, bookingId: session.id };
    const answers = await Promise.all(people.map(agent => book(agent, { target, expectedPrice: 7000 })));
    expect(answers.map(response => response.status).sort()).toEqual([201, 201, 409]);
    const winner = people[answers.findIndex(response => response.status === 201)]!;
    const listed = (await winner.get(`/api/public/clubs/${sample.club.slug}/classes`).query({ from: clubHour(sample, day, 0).date, days: 1 })).body;
    expect(listed).toEqual([expect.objectContaining({ bookingId: session.id, capacity: 2, placesLeft: 0, myPlaceStatus: 'CONFIRMED', coach: { memberId: sample.coachMember.id, name: 'Chen Coach' } })]);
  });
  it('show a person their own place apart from the places they booked for others', async () => {
    await topUp(sample.player.id, 20_000);
    const session = await schedule(clubHour(sample, day, 10).at, 4);
    const listed = async () => (await player.get(`/api/public/clubs/${sample.club.slug}/classes`).query({ from: clubHour(sample, day, 0).date, days: 1 })).body[0];
    await booked(player, { target: { kind: 'CLASS', bookingId: session.id }, expectedPrice: 7000, guest: { name: 'Kid', age: 9 } });
    expect(await listed()).toMatchObject({ myPlaceStatus: null, myGuests: ['Kid'], placesLeft: 3 });
    await booked(player, { target: { kind: 'CLASS', bookingId: session.id }, expectedPrice: 7000 });
    expect(await listed()).toMatchObject({ myPlaceStatus: 'CONFIRMED', myGuests: ['Kid'], placesLeft: 2 });
  });
  it('take one place per person, and one more for a child', async () => {
    await topUp(sample.player.id, 30_000);
    const target = { kind: 'CLASS' as const, bookingId: (await schedule(clubHour(sample, day, 13).at, 4)).id };
    expect((await book(player, { target, expectedPrice: 7000 })).status).toBe(201);
    expect((await book(player, { target, expectedPrice: 7000 })).status).toBe(409);
    expect((await book(player, { target, expectedPrice: 7000, guest: { name: 'Kid', age: 9 } })).status).toBe(201);
  });
  it('can need the club’s yes', async () => {
    await topUp(sample.player.id, 30_000);
    await prisma.classType.update({ where: { id: sample.classType.id }, data: { requiresApproval: true } });
    const target = { kind: 'CLASS' as const, bookingId: (await schedule(clubHour(sample, day, 16).at, 4)).id };
    const request = await booked(player, { target, expectedPrice: 7000 });
    await prisma.classType.update({ where: { id: sample.classType.id }, data: { requiresApproval: false } });
    expect(request.status).toBe('REQUESTED');
    expect((await noticesTo(sample.owner.id)).at(-1)).toMatchObject({ type: 'REQUEST_RECEIVED' });
    const owner = await signIn(sample.owner);
    await owner.post(manage(`/places/${request.placeId}/accept`)).send({}).expect(200);
    expect(await mine(player, request.placeId)).toMatchObject({ status: 'CONFIRMED', canMove: false });
  });
});

it('lists bookings in pages, upcoming and past', async () => {
  const person = await newPerson('Regular'); await topUp(person.id, 100_000); const agent = await signIn(person);
  const ids: string[] = [];
  for (const hour of [12, 9, 15]) ids.push((await booked(agent, { target: tableTarget(sample, clubHour(sample, day, hour).at, 6), expectedPrice: 1400 })).placeId);
  const first = (await agent.get('/api/me/bookings').query({ take: 2 })).body;
  expect(first.items.map((item: MyBooking) => item.placeId)).toEqual([ids[1], ids[0]]);
  expect((await agent.get('/api/me/bookings').query({ take: 2, cursor: first.nextCursor })).body).toMatchObject({ items: [{ placeId: ids[2] }], nextCursor: null });
  await cancel(agent, ids[0]!);
  expect((await agent.get('/api/me/bookings').query({ when: 'past' })).body.items.map((item: MyBooking) => item.placeId)).toEqual([ids[0]]);
});

describe('what a person already has', () => {
  const quoteFor = (agent: Agent, body: object) => agent.post(`/api/clubs/${sample.club.slug}/quote`).send(body);
  it('is never called taken by someone else', async () => {
    const { at } = clubHour(sample, day, 10);
    const target = tableTarget(sample, at);
    const held = await booked(player, { target, expectedPrice: 1200, method: 'CARD' });
    const again = await quoteFor(player, { target });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'ALREADY_YOURS', placeId: held.placeId });
    expect((await quoteFor(await signIn(await newPerson('Someone Else')), { target })).body.code).toBe('SLOT_TAKEN');
    await cancel(player, held.placeId);
    expect((await quoteFor(player, { target })).status).toBe(200);
  });
  it('does not stand in the way of moving it by half an hour', async () => {
    await topUp(sample.player.id, 20_000);
    const { at, date } = clubHour(sample, day, 11);
    const later = new Date(Date.parse(at) + 30 * 60_000).toISOString();
    const slots = async (moving?: string) => (await player.get(`/api/public/clubs/${sample.club.slug}/coaching-slots`)
      .query({ coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, outletId: sample.outlet.id, date, ...(moving && { moving }) })).body.slots.map((slot: { startAt: string }) => slot.startAt);
    const session = await booked(player, { target: coachingTarget(sample, at), expectedPrice: 8000 });
    expect(await slots()).not.toContain(later);
    expect(await slots(session.placeId)).toContain(later);
    // Only the person whose booking it is.
    const stranger = await coach.get(`/api/public/clubs/${sample.club.slug}/coaching-slots`).query({ coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, outletId: sample.outlet.id, date, moving: session.placeId });
    expect(stranger.body.slots.map((slot: { startAt: string }) => slot.startAt)).not.toContain(later);

    const table = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 15).at, 2), expectedPrice: 1200 });
    const target = tableTarget(sample, new Date(Date.parse(table.startAt) + 30 * 60_000).toISOString(), 2);
    expect((await quoteFor(player, { target })).body.code).toBe('SLOT_TAKEN');
    expect((await quoteFor(player, { target, moving: table.placeId })).status).toBe(200);
  });
});

describe('what came back', () => {
  const shown = async (agent: Agent, placeId: string, orderId?: string | null) => {
    const { creditsReturned, moneyReturned } = await mine(agent, placeId);
    return [creditsReturned, moneyReturned, ...(orderId ? [(await agent.get(`/api/me/orders/${orderId}`)).body.place] : [])];
  };
  const giveBack = async (placeId: string) => (await signIn(sample.owner)).post(manage(`/places/${placeId}/cancel`)).send({ reason: '', giveBack: true }).expect(200);
  it('is the amount itself, for credits, a card and a move, early, late and given back', async () => {
    const person = await newPerson('Money Back'); await topUp(person.id, 20_000); const agent = await signIn(person);
    const hour = (value: number) => clubHour(sample, day, value).at;
    const byCredits = await booked(agent, { target: tableTarget(sample, hour(10)), expectedPrice: 1200 });
    expect(await shown(agent, byCredits.placeId)).toEqual([0, 0]);
    await cancel(agent, byCredits.placeId);
    expect(await shown(agent, byCredits.placeId)).toEqual([1200, 0]);

    // 16 by card, 4 back for moving to a cheaper table, then 12 for cancelling.
    const byCard = await booked(agent, { target: tableTarget(sample, hour(11), 7), expectedPrice: 1600, method: 'CARD' });
    await payFor(byCard.placeId);
    await agent.post(`/api/me/bookings/${byCard.placeId}/move`).send(await reviewedMove(agent, byCard.placeId, { startAt: hour(12), tableId: sample.tables[0]!.id, expectedPrice: 1200 })).expect(200);
    expect(await shown(agent, byCard.placeId, byCard.orderId)).toEqual([0, 0, { kind: 'TABLE', status: 'CONFIRMED', cancelledBy: null, lateCancel: false, creditsReturned: 0 }]);
    await cancel(agent, byCard.placeId);
    expect(await shown(agent, byCard.placeId, byCard.orderId)).toEqual([1200, 0, { kind: 'TABLE', status: 'CANCELLED', cancelledBy: 'PLAYER', lateCancel: false, creditsReturned: 1200 }]);

    const late = await booked(agent, { target: tableTarget(sample, clubHour(sample, 2, 17).at, 2), expectedPrice: 1200, method: 'CARD' });
    await payFor(late.placeId);
    await cancel(agent, late.placeId);
    expect(await shown(agent, late.placeId, late.orderId)).toEqual([0, 0, expect.objectContaining({ lateCancel: true, creditsReturned: 0 })]);
    await giveBack(late.placeId);
    expect(await shown(agent, late.placeId, late.orderId)).toEqual([1200, 0, expect.objectContaining({ lateCancel: false, creditsReturned: 1200 })]);
  });
  it('follows a refund of the money, which takes those credits again', async () => {
    const person = await newPerson('Counter Payer'); const agent = await signIn(person); const owner = await signIn(sample.owner);
    await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: person.id } });
    const made = await owner.post(manage('/bookings')).send({ kind: 'TABLE', outletId: sample.outlet.id, tableIds: [sample.tables[0]!.id], startAt: clubHour(sample, day, 10).at, minutes: 60, weeks: 1, notes: '', for: { userId: person.id }, method: 'COUNTER', price: 1200 });
    if (made.status !== 201) throw new Error(JSON.stringify(made.body));
    const { items } = (await agent.get('/api/me/bookings')).body; const { placeId } = items[0] as MyBooking;
    await cancel(agent, placeId);
    expect(await shown(agent, placeId)).toEqual([1200, 0]);
    const order = await prisma.order.findFirstOrThrow({ where: { placeId } });
    await owner.post(manage(`/orders/${order.id}/refund`)).send({ idempotencyKey: retryKey(), amount: 500, reason: 'Sorry' }).expect(200);
    expect(await balanceOf(sample, person.id)).toBe(0);
    expect(await shown(agent, placeId)).toEqual([0, 500]);
  });
});

describe('something at the same time', () => {
  const quoteFor = async (agent: Agent, target: object, moving?: string) => (await agent.post(`/api/clubs/${sample.club.slug}/quote`).send({ target, ...(moving && { moving }) })).body;
  it('is pointed out for any free table, and never refused', async () => {
    const person = await newPerson('Two Tables'); await topUp(person.id, 50_000); const agent = await signIn(person);
    const { at } = clubHour(sample, day, 10); const half = new Date(Date.parse(at) + 30 * 60_000).toISOString();
    expect((await quoteFor(agent, tableTarget(sample, at, null))).overlapping).toBeNull();
    const first = await booked(agent, { target: tableTarget(sample, at), expectedPrice: 1200 });
    for (const target of [tableTarget(sample, at, null), tableTarget(sample, half, 3), coachingTarget(sample, half)]) {
      expect((await quoteFor(agent, target)).overlapping).toMatchObject({ placeId: first.placeId, startAt: at, tables: [{ number: 1, tierName: 'Normal' }] });
    }
    expect((await quoteFor(agent, tableTarget(sample, clubHour(sample, day, 11).at, null))).overlapping).toBeNull();
    expect((await quoteFor(player, tableTarget(sample, at, null))).overlapping).toBeNull();
    // Not about itself when it moves by half an hour, and gone with the booking.
    expect((await quoteFor(agent, tableTarget(sample, half, null), first.placeId)).overlapping).toBeNull();
    expect((await booked(agent, { target: tableTarget(sample, at, 1), expectedPrice: 1200 })).tables).toMatchObject([{ number: 2 }]);
    const unpaid = await booked(agent, { target: tableTarget(sample, clubHour(sample, day, 16).at), expectedPrice: 1200, method: 'CARD' });
    expect((await quoteFor(agent, tableTarget(sample, clubHour(sample, day, 16).at, null))).overlapping).toMatchObject({ placeId: unpaid.placeId, status: 'AWAITING_PAYMENT' });
    await prisma.place.update({ where: { id: unpaid.placeId }, data: { holdExpiresAt: new Date(Date.now() - 1) } });
    expect((await quoteFor(agent, tableTarget(sample, clubHour(sample, day, 16).at, null))).overlapping).toBeNull();
    // Too late to pay, also before the sweep has come round.
    expect(await mine(agent, unpaid.placeId)).toMatchObject({ status: 'AWAITING_PAYMENT', orderId: null });
  });
  it('a move keeps the table when it is free and of the kind asked for', async () => {
    const booking = await booked(player, { target: tableTarget(sample, clubHour(sample, day, 10).at, 2), expectedPrice: 1200 });
    const later = { ...tableTarget(sample, clubHour(sample, day, 10).at, null), startAt: new Date(Date.parse(clubHour(sample, day, 10).at) + 30 * 60_000).toISOString() };
    const tableFor = async (target: object) => (await quoteFor(player, target, booking.placeId)).table.number;
    expect(await tableFor(later)).toBe(3);
    expect(await tableFor({ ...later, tierId: sample.tiers.normal.id })).toBe(3);
    expect(await tableFor({ ...later, tierId: sample.tiers.premium.id })).toBe(5);
    expect((await quoteFor(player, { ...later, startAt: clubHour(sample, day, 15).at })).table.number).toBe(1);
    await topUp(sample.player.id, 5000);
    await booked(player, { target: tableTarget(sample, clubHour(sample, day, 15).at, 2), expectedPrice: 1200 });
    expect(await tableFor({ ...later, startAt: clubHour(sample, day, 15).at })).toBe(1);
  });
});

describe('a coach with no free time on a day', () => {
  it('names the next day that has one', async () => {
    const { date } = clubHour(sample, day, 10); const next = clubHour(sample, day + 2, 10);
    const slots = async () => (await player.get(`/api/public/clubs/${sample.club.slug}/coaching-slots`).query({ coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, outletId: sample.outlet.id, date })).body;
    expect(await slots()).toMatchObject({ nextDate: null });
    const closure = await prisma.closure.create({ data: { outletId: sample.outlet.id, startAt: clubHour(sample, day, 0).at, endAt: clubHour(sample, day + 2, 0).at, reason: 'Away' } });
    expect(await slots()).toMatchObject({ slots: [], nextDate: next.date });
    await prisma.closure.delete({ where: { id: closure.id } });
  });
});

describe('any free table', () => {
  it('is the one that costs least at that time, not the one with the lowest usual price', async () => {
    const peak = await prisma.peakPrice.create({ data: { tierId: sample.tiers.normal.id, weekdays: [0, 1, 2, 3, 4, 5, 6], startMinute: 18 * 60, endMinute: 22 * 60, hourlyPrice: 2500 } });
    const price = async (hour: number) => (await player.post(`/api/clubs/${sample.club.slug}/quote`).send({ target: tableTarget(sample, clubHour(sample, day, hour).at, null) })).body;
    expect(await price(10)).toMatchObject({ price: 1200, table: { tierId: sample.tiers.normal.id } });
    expect(await price(19)).toMatchObject({ price: 1400, table: { tierId: sample.tiers.premium.id } });
    await prisma.peakPrice.delete({ where: { id: peak.id } });
  });
});

it('tells people which table, until when, where, and how late they can cancel', async () => {
  await topUp(sample.player.id, 5000);
  await booked(player, { target: tableTarget(sample, clubHour(sample, day, 19).at, 5, 90), expectedPrice: 2100 });
  expect((await noticesTo(sample.player.id)).at(-1)).toMatchObject({
    title: 'Booked: Premium Table 6', body: expect.stringMatching(/, 7:00 pm to 8:30 pm at .*, Bukit Merah\. 1 Sample Road, Singapore 150001\. Free to cancel until .*, 7:00 pm\.$/u),
  });
});
