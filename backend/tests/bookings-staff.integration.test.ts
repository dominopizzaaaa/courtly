import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarBooking, CalendarRange, MyBooking, StaffBookingInput, StaffCancelPreview } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { balanceOf, clubHour, coachingTarget, newPerson, noticesTo, retryKey } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';


type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let coach: Agent; let player: Agent;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  [owner, coach, player] = await Promise.all([signIn(sample.owner), signIn(sample.coach), signIn(sample.player)]);
});
afterAll(() => prisma.$disconnect());
let day = 3;
beforeEach(() => { day += 1; });

const url = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
const tables = (...indexes: number[]) => indexes.map(index => sample.tables[index]!.id);
type Input = Partial<Record<string, unknown>> & { kind: StaffBookingInput['kind']; startAt: string };
const create = (agent: Agent, input: Input) => agent.post(url('/bookings')).send({ outletId: sample.outlet.id, tableIds: tables(0), weeks: 1, notes: '', ...input });
const created = async (agent: Agent, input: Input) => {
  const response = await create(agent, input);
  if (response.status !== 201) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body.bookings as CalendarBooking[];
};
const walkIn = (startAt: string, extra: object = {}): Input => ({ kind: 'TABLE', startAt, minutes: 60, for: { walkIn: 'Walk In' }, method: 'FREE', ...extra });
const lesson = (startAt: string, extra: object = {}): Input => ({ kind: 'COACHING', startAt, coachingTypeId: sample.coachingType.id, memberId: sample.coachMember.id, for: { userId: sample.player.id }, method: 'CREDITS', tableIds: [], ...extra });
const topUp = (userId: string, amount: number, usableFor: Array<'TABLE'> = []) => prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId }, { amount, source: 'ADMIN', label: 'Test', usableFor, expiresAt: null }));

describe('booking for people', () => {
  it('takes walk-ins, counter money and a player’s credits, at any hour', async () => {
    const [free] = await created(owner, walkIn(clubHour(sample, day, 23).at, { tableIds: tables(0, 1) }));
    expect(free).toMatchObject({ tables: [{ number: 1 }, { number: 2 }], places: [{ name: 'Walk In', userId: null, method: 'FREE', price: 0, status: 'CONFIRMED' }] });
    const [paid] = await created(owner, walkIn(clubHour(sample, day, 10).at, { method: 'COUNTER', price: 1000 }));
    expect(await prisma.order.findFirstOrThrow({ where: { placeId: paid!.places[0]!.id } })).toMatchObject({ method: 'COUNTER', status: 'PAID', amount: 1000, recordedById: sample.owner.id });
    const before = await balanceOf(sample, sample.player.id);
    const [credit] = await created(owner, walkIn(clubHour(sample, day, 12).at, { for: { userId: sample.player.id, guest: { name: 'Kid', age: 8 } }, method: 'CREDITS', tableIds: tables(0, 4) }));
    expect(credit!.places[0]).toMatchObject({ name: 'Pat Player', guestName: 'Kid', price: 2600 });
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 2600);
    expect((await noticesTo(sample.player.id)).at(-1)).toMatchObject({ type: 'BOOKING_CONFIRMED', title: 'Booked: Normal Table 1 and Premium Table 5' });
    expect((await create(owner, walkIn(clubHour(sample, day, 14).at, { method: 'CREDITS' }))).status).toBe(400);
  });
  it('uses a player’s membership for one table, only when it covers the date', async () => {
    const member = await newPerson('Member Player');
    await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: member.id } });
    const base = walkIn(clubHour(sample, day, 10).at, { for: { userId: member.id }, method: 'PASS', tableIds: tables(3) });
    const none = await create(owner, base);
    expect([none.status, none.body.clashes[0].reason]).toEqual([409, expect.stringContaining('no membership')]);
    // Ends after the second of three weeks.
    const pass = await prisma.pass.create({ data: { businessId: sample.club.id, userId: member.id, planId: sample.passPlan.id, name: 'Any time', tierIds: [sample.tiers.normal.id], windows: [], startsAt: new Date(Date.now() - 1000), endsAt: new Date(clubHour(sample, day + 8, 0).at) } });
    const weekly = { ...base, weeks: 3 };
    const preview = await owner.post(url('/bookings/preview')).send({ outletId: sample.outlet.id, notes: '', ...weekly });
    expect(preview.body).toMatchObject({ total: 0, clashes: [{ startAt: clubHour(sample, day + 14, 10).at }] });
    const booked = await created(owner, { ...weekly, leaveOut: [clubHour(sample, day + 14, 10).at] });
    expect(booked.map(booking => booking.places[0])).toEqual([expect.objectContaining({ method: 'PASS', price: 0 }), expect.objectContaining({ method: 'PASS', price: 0 })]);
    expect(await prisma.place.count({ where: { passId: pass.id } })).toBe(2);
    // One table at a time, though another hour is fine.
    expect((await create(owner, { ...base, tableIds: tables(2) })).status).toBe(409);
    expect((await create(owner, { ...base, startAt: clubHour(sample, day, 11).at, tableIds: tables(2) })).status).toBe(201);
    expect((await create(owner, { ...base, startAt: clubHour(sample, day, 13).at, tableIds: tables(2, 3) })).status).toBe(400);
    expect((await create(owner, { ...base, startAt: clubHour(sample, day, 13).at, tableIds: tables(7) })).status).toBe(409);
    expect((await create(owner, walkIn(clubHour(sample, day, 13).at, { method: 'PASS' }))).status).toBe(400);
    expect((await create(owner, lesson(clubHour(sample, day, 13).at, { method: 'PASS' }))).status).toBe(400);
  });
  it('only finds and books the club’s own players', async () => {
    const stranger = await newPerson('Unknown Person');
    expect((await create(owner, walkIn(clubHour(sample, day, 10).at, { for: { userId: stranger.id } }))).status).toBe(404);
    expect((await owner.get(url('/player-search')).query({ q: 'unknown' })).body).toEqual([]);
    expect((await owner.get(url('/player-search')).query({ q: 'pat', price: 100, use: 'TABLE' })).body).toEqual([{ userId: sample.player.id, name: 'Pat Player', enoughFor: true, hint: 'ends 0000' }]);
  });
  it('repeats weekly all or nothing and names every clash', async () => {
    const at = (weeks: number) => clubHour(sample, day + weeks * 7, 10).at;
    await created(owner, walkIn(at(1), { tableIds: tables(2) }));
    await created(owner, walkIn(at(3), { tableIds: tables(3) }));
    const count = () => prisma.booking.count({ where: { businessId: sample.club.id } });
    const before = await count();
    const refused = await create(owner, walkIn(at(0), { kind: 'BLOCK', for: undefined, method: undefined, title: 'League', weeks: 4, tableIds: tables(2, 3) }));
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'SLOT_TAKEN', clashes: [{ startAt: at(1) }, { startAt: at(3) }] });
    expect(refused.body.error).toMatch(/Nothing was booked.*Table 3 is taken.*Table 4 is taken/);
    expect(await count()).toBe(before);
    // The dates that clash can be left out, and the rest is still one series.
    const rest = await created(owner, walkIn(at(0), { kind: 'BLOCK', for: undefined, method: undefined, title: 'League', weeks: 4, tableIds: tables(2, 3), leaveOut: [at(1), at(3)] }));
    expect(rest.map(booking => booking.startAt)).toEqual([at(0), at(2)]);
    expect(rest[0]!.seriesId).toBe(rest[1]!.seriesId);
    expect((await create(owner, walkIn(at(0), { weeks: 1, leaveOut: [at(0)] }))).status).toBe(400);
    const weekly = await created(owner, walkIn(at(0), { kind: 'BLOCK', for: undefined, method: undefined, title: 'League', weeks: 4, tableIds: tables(5) }));
    expect(weekly.map(booking => booking.startAt)).toEqual([0, 1, 2, 3].map(at));
    expect(new Set(weekly.map(booking => booking.seriesId)).size).toBe(1);
  });
  it('needs enough credits for every week', async () => {
    const person = await newPerson('Three Weeks'); await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: person.id } }); await topUp(person.id, 3000);
    expect((await create(owner, walkIn(clubHour(sample, day, 16).at, { for: { userId: person.id }, method: 'CREDITS', weeks: 3 }))).body.code).toBe('NOT_ENOUGH_CREDITS');
    expect(await balanceOf(sample, person.id)).toBe(3000);
    await created(owner, walkIn(clubHour(sample, day, 16).at, { for: { userId: person.id }, method: 'CREDITS', weeks: 2 }));
    expect(await balanceOf(sample, person.id)).toBe(600);
  });
  it('can be previewed without booking anything', async () => {
    const { at } = clubHour(sample, day, 20);
    const preview = (agent: Agent, input: Input) => agent.post(url('/bookings/preview')).send({ outletId: sample.outlet.id, tableIds: tables(7), weeks: 1, notes: '', ...input });
    await created(owner, walkIn(clubHour(sample, day + 7, 20).at, { tableIds: tables(7) }));
    const before = await prisma.booking.count({ where: { businessId: sample.club.id } });
    const answer = (await preview(owner, walkIn(at, { for: { userId: sample.player.id }, method: 'CREDITS', weeks: 3, minutes: 90 }))).body;
    expect(answer).toMatchObject({ total: 7200, enough: true, each: [{ startAt: at, price: 2400 }, { price: 2400 }, { price: 2400 }], clashes: [{ startAt: clubHour(sample, day + 7, 20).at }] });
    // A closed day is pointed out. The desk may still book it.
    const closure = await prisma.closure.create({ data: { outletId: sample.outlet.id, startAt: clubHour(sample, day + 14, 0).at, endAt: clubHour(sample, day + 15, 0).at, reason: 'Holiday' } });
    expect((await preview(owner, walkIn(at, { weeks: 3, tableIds: tables(6) }))).body).toMatchObject({ clashes: [], closed: [{ startAt: clubHour(sample, day + 14, 20).at, reason: expect.stringContaining('(Holiday)') }] });
    expect((await preview(owner, walkIn(at, { weeks: 3, tableIds: tables(6), leaveOut: [clubHour(sample, day + 14, 20).at] }))).body).toMatchObject({ closed: [], each: [{ startAt: at }, {}] });
    await prisma.closure.delete({ where: { id: closure.id } });
    expect((await preview(coach, lesson(at))).body).toMatchObject({ total: 8000, enough: expect.any(Boolean), clashes: [] });
    expect((await preview(coach, walkIn(at))).status).toBe(403);
    expect(await prisma.booking.count({ where: { businessId: sample.club.id } })).toBe(before);
    const options = (await coach.get(url('/booking-options'))).body;
    expect(options).toMatchObject({ timezone: 'Asia/Singapore', coaches: [{ memberId: sample.coachMember.id, name: 'Chen Coach' }], outlets: [{ floors: [{ tables: expect.any(Array) }] }] });
    expect(JSON.stringify(options)).not.toContain('coachPay');
  });
  it('cannot put a coach in two places and says what is in the way', async () => {
    const { at } = clubHour(sample, day, 18);
    await created(owner, { kind: 'CLASS', startAt: at, classTypeId: sample.classType.id, memberId: sample.coachMember.id });
    expect((await noticesTo(sample.coach.id)).at(-1)).toMatchObject({ type: 'COACH_ASSIGNED' });
    const refused = await create(owner, lesson(clubHour(sample, day, 19).at));
    expect([refused.status, refused.body.code]).toEqual([409, 'SLOT_TAKEN']);
    expect(refused.body.error).toContain('Chen Coach has Beginner class');
    // The database says the same, whoever asks.
    const first = await prisma.booking.findFirstOrThrow({ where: { businessId: sample.club.id, kind: 'CLASS', startAt: at } });
    expect(first).toMatchObject({ coachPay: 8000, capacity: 4, coachUserId: sample.coach.id });
  });
  it('keeps another club’s clash private', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const there = await prisma.clubMember.create({ data: { businessId: other.club.id, userId: sample.coach.id, isCoach: true } });
    const { at } = clubHour(sample, day, 10);
    await prisma.booking.create({ data: { businessId: other.club.id, outletId: other.outlet.id, kind: 'CLASS', classTypeId: other.classType.id, capacity: 4, coachMemberId: there.id, coachUserId: sample.coach.id, startAt: at, endAt: new Date(Date.parse(at) + 7_200_000) } });
    const refused = await create(owner, lesson(at));
    expect(refused.body.error).toContain('Chen Coach is busy elsewhere');
    expect(refused.body.error).not.toContain('Beginner');
  });
});

describe('a coach without BOOKINGS', () => {
  it('books only their own 1-1s, only with enough credits', async () => {
    const { at } = clubHour(sample, day, 23);
    const colleague = await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: (await newPerson('Second Coach')).id, isCoach: true } });
    for (const input of [walkIn(at), lesson(at, { memberId: colleague.id }), lesson(at, { method: 'FREE' }), lesson(at, { method: 'COUNTER', price: 1 }), { kind: 'BLOCK' as const, startAt: at, minutes: 60, title: '' }]) {
      expect((await create(coach, input)).status).toBe(403);
    }
    const poor = await newPerson('Poor Player'); await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: poor.id } });
    await topUp(poor.id, 7999); await topUp(poor.id, 9000, ['TABLE']);
    const refused = await create(coach, lesson(at, { for: { userId: poor.id } }));
    expect(refused.body).toEqual({ code: 'NOT_ENOUGH_CREDITS', error: 'This player does not have enough credits for this.' });
    await topUp(poor.id, 1);
    const [booking] = await created(coach, lesson(at, { for: { userId: poor.id } }));
    expect(booking).toMatchObject({ coach: { memberId: sample.coachMember.id }, places: [{ status: 'CONFIRMED', method: 'CREDITS', price: 8000 }], tables: [{ number: 1 }] });
  });
  it('learns “enough” only for a real session price', async () => {
    const ask = async (query: object) => (await coach.get(url('/player-search')).query({ q: 'Pat', ...query })).body[0].enoughFor;
    expect(await ask({ price: 8000, use: 'COACHING' })).toEqual(expect.any(Boolean));
    expect(await ask({ price: 4321, use: 'COACHING' })).toBeNull();
    expect(await ask({ price: 8000, use: 'TABLE' })).toBeNull();
    expect((await coach.get(url('/player-search')).query({ q: sample.player.email })).body).toEqual([]);
  });
  it('sees other bookings as busy only', async () => {
    const { date, at } = clubHour(sample, day, 10);
    await topUp(sample.player.id, 8000);
    const [other] = await created(owner, walkIn(at, { notes: 'Owes us a ball' }));
    const [own] = await created(owner, lesson(clubHour(sample, day, 12).at));
    const { bookings } = (await coach.get(url('/calendar')).query({ from: date, to: date })).body as { bookings: CalendarBooking[] };
    expect(bookings.find(booking => booking.id === other!.id)).toEqual(expect.objectContaining({ title: 'Busy', detailsHidden: true, places: [], notes: '', coach: null }));
    expect(bookings.find(booking => booking.id === own!.id)).toMatchObject({ detailsHidden: false, places: [{ name: 'Pat Player' }] });
    expect(JSON.stringify(bookings)).not.toMatch(/Walk In|Owes us/);
    expect((await coach.get(url('/live')).query({ outletId: sample.outlet.id })).status).toBe(403);
    for (const [path, body] of [['move', { startAt: at, tableIds: tables(1), series: false }], ['cancel', { reason: '', series: false }]] as const) {
      expect((await coach.post(url(`/bookings/${other!.id}/${path}`)).send(body)).status).toBe(403);
    }
    expect((await coach.post(url(`/places/${other!.places[0]!.id}/attendance`)).send({ attendance: 'PRESENT' })).status).toBe(403);
    expect((await coach.patch(url(`/bookings/${own!.id}`)).send({ coachPayDue: true })).status).toBe(403);
    expect((await coach.patch(url(`/bookings/${own!.id}`)).send({ notes: 'Backhand' })).body.notes).toBe('Backhand');
  });
});

describe('changing bookings', () => {
  it('tells nobody when nothing was changed', async () => {
    const [session] = await created(owner, { kind: 'CLASS', startAt: clubHour(sample, day, 16).at, classTypeId: sample.classType.id, memberId: sample.coachMember.id, weeks: 1, tableIds: tables(5) });
    const save = (hour: number) => owner.post(url(`/bookings/${session!.id}/move`)).send({ startAt: clubHour(sample, day, hour).at, tableIds: tables(5), memberId: sample.coachMember.id, series: false }).expect(200);
    const heard = async () => (await noticesTo(sample.coach.id)).length;
    const before = await heard();
    await save(16);
    expect(await heard()).toBe(before);
    expect(await prisma.businessAuditEvent.count({ where: { resourceId: session!.id, action: 'BOOKING_MOVED' } })).toBe(0);
    await save(17);
    expect(await heard()).toBe(before + 1);
  });
  it('moves a whole series by the same amount, or nothing', async () => {
    const weekly = await created(owner, { kind: 'CLASS', startAt: clubHour(sample, day, 10).at, classTypeId: sample.classType.id, memberId: null, weeks: 3, tableIds: tables(6) });
    const move = (index: number, days: number, hour: number, series = true) => owner.post(url(`/bookings/${weekly[index]!.id}/move`)).send({ startAt: clubHour(sample, day + days, hour).at, tableIds: tables(6), series });
    const starts = async () => (await prisma.booking.findMany({ where: { seriesId: weekly[0]!.seriesId }, orderBy: { startAt: 'asc' } })).map(booking => booking.startAt.toISOString());
    // A week later lands each date where the next one was.
    expect((await move(0, 7, 10)).status).toBe(200);
    expect(await starts()).toEqual([7, 14, 21].map(days => clubHour(sample, day + days, 10).at));
    expect((await move(0, 0, 9)).status).toBe(200);
    expect(await starts()).toEqual([0, 7, 14].map(days => clubHour(sample, day + days, 9).at));
    await created(owner, walkIn(clubHour(sample, day + 14, 15).at, { tableIds: tables(6) }));
    const refused = await move(1, 7, 14);
    expect(refused.body).toMatchObject({ code: 'SLOT_TAKEN', clashes: [{ startAt: clubHour(sample, day + 14, 14).at }] });
    expect(await starts()).toEqual([0, 7, 14].map(days => clubHour(sample, day + days, 9).at));
  });
  it('tells everyone, changes the coach and keeps what was paid', async () => {
    await topUp(sample.player.id, 8000);
    const second = await newPerson('Third Coach');
    const colleague = await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: second.id, isCoach: true, coachRates: { create: { coachingTypeId: sample.coachingType.id, coachPay: 6500, price: 9500 } } } });
    const [booking] = await created(owner, lesson(clubHour(sample, day, 10).at, { tableIds: tables(0) }));
    const before = await balanceOf(sample, sample.player.id);
    const moved = await owner.post(url(`/bookings/${booking!.id}/move`)).send({ startAt: clubHour(sample, day, 11).at, tableIds: tables(1), memberId: colleague.id, series: false });
    expect(moved.body).toMatchObject({ coach: { memberId: colleague.id }, tables: [{ number: 2 }], places: [{ price: 8000 }] });
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking!.id } })).toMatchObject({ coachPay: 6500, coachUserId: second.id });
    expect((await noticesTo(sample.player.id)).at(-1)!.type).toBe('BOOKING_MOVED');
    expect((await noticesTo(second.id)).at(-1)!.type).toBe('COACH_ASSIGNED');
    expect((await noticesTo(sample.coach.id)).at(-1)!.type).toBe('BOOKING_CANCELLED');
  });
  it('gives everyone everything back when the club cancels, however late', async () => {
    const before = await balanceOf(sample, sample.player.id);
    await topUp(sample.player.id, 14_000);
    const weekly = await created(owner, { kind: 'CLASS', startAt: clubHour(sample, 1, 6).at, classTypeId: sample.classType.id, memberId: sample.coachMember.id, weeks: 2, tableIds: tables(7) });
    for (const session of weekly) await owner.post(url(`/bookings/${session.id}/places`)).send({ idempotencyKey: retryKey(), for: { userId: sample.player.id }, method: 'CREDITS' }).expect(201);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    const cancelled = await owner.post(url(`/bookings/${weekly[0]!.id}/cancel`)).send({ reason: 'Coach is ill', series: true });
    expect(cancelled.body).toMatchObject({ cancelled: true, places: [{ status: 'CANCELLED' }] });
    expect(await balanceOf(sample, sample.player.id)).toBe(before + 14_000);
    expect(await prisma.booking.findMany({ where: { seriesId: weekly[0]!.seriesId } })).toEqual(Array(2).fill(expect.objectContaining({ status: 'CANCELLED', coachPayDue: false })));
    // One message about both dates, with everything that came back.
    const notices = (await noticesTo(sample.player.id)).filter(notice => notice.type === 'BOOKING_CANCELLED');
    expect(notices.at(-1)!.body).toMatch(/and 1 later date\. Reason: Coach is ill\. 140 credits are back in your balance\./);
    expect(notices.filter(notice => notice.body.includes('Coach is ill'))).toHaveLength(1);
  });
  it('says who is booked on which dates before a series is cancelled', async () => {
    const other = await newPerson('Later Player'); await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: other.id } });
    await topUp(sample.player.id, 14_000);
    const weekly = await created(owner, { kind: 'CLASS', startAt: clubHour(sample, day, 6).at, classTypeId: sample.classType.id, memberId: null, weeks: 4, tableIds: tables(7) });
    const add = (index: number, body: object) => owner.post(url(`/bookings/${weekly[index]!.id}/places`)).send({ idempotencyKey: retryKey(), ...body }).expect(201);
    const preview = async (index = 0) => (await owner.get(url(`/bookings/${weekly[index]!.id}/cancel`)).expect(200)).body as StaffCancelPreview;
    const nobody = { bookedDates: 0, players: [], givesBack: false, moneyBecomesCredits: false, walkIns: [] };
    expect(await preview()).toEqual({ one: { dates: 1, ...nobody }, series: { dates: 4, ...nobody } });
    for (const index of [1, 2]) await add(index, { for: { userId: sample.player.id }, method: 'CREDITS' });
    await add(2, { for: { userId: other.id }, method: 'COUNTER' });
    await add(2, { for: { walkIn: 'Wen' }, method: 'COUNTER', price: 7000 });
    const { one, series } = await preview();
    expect(one).toEqual({ dates: 1, ...nobody });
    expect(series).toEqual({ dates: 4, bookedDates: 2, players: ['Pat Player', 'Later Player'], givesBack: true, moneyBecomesCredits: true, walkIns: [{ name: 'Wen', startAt: weekly[2]!.startAt, price: 7000 }] });
    expect((await preview(1)).one).toMatchObject({ players: ['Pat Player'], givesBack: true, moneyBecomesCredits: false });
    // Only dates from this one on, and the last has none after it.
    expect((await preview(3)).series).toBeNull();
    expect((await coach.get(url(`/bookings/${weekly[0]!.id}/cancel`))).status).toBe(403);
    await owner.post(url(`/bookings/${weekly[0]!.id}/cancel`)).send({ reason: 'Class ends', series: true }).expect(200);
    for (const person of [sample.player, other]) expect((await noticesTo(person.id)).at(-1)).toMatchObject({ type: 'BOOKING_CANCELLED', body: expect.stringMatching(/^The club cancelled .*Reason: Class ends\./) });
  });
  it('keeps a stand-in coach on their date of a series, and tells them', async () => {
    const standIn = await newPerson('Stand In');
    const member = await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: standIn.id, isCoach: true } });
    await topUp(sample.player.id, 16_000);
    const weekly = await created(owner, lesson(clubHour(sample, day, 8).at, { weeks: 2, tableIds: tables(6) }));
    const move = (agent: Agent, index: number, hour: number, extra: object) => agent.post(url(`/bookings/${weekly[index]!.id}/move`)).send({ startAt: clubHour(sample, day + index * 7, hour).at, tableIds: tables(6), series: false, ...extra });
    await move(owner, 1, 8, { memberId: member.id }).expect(200);
    const coaches = async () => (await prisma.booking.findMany({ where: { seriesId: weekly[0]!.seriesId }, orderBy: { startAt: 'asc' } })).map(booking => booking.coachUserId);
    // Not the other coach’s to move or cancel, nor to see who is in it.
    expect((await move(coach, 0, 9, { series: true })).status).toBe(403);
    expect((await coach.post(url(`/bookings/${weekly[0]!.id}/cancel`)).send({ reason: '', series: true })).status).toBe(403);
    expect((await coach.get(url(`/bookings/${weekly[0]!.id}/cancel`)).expect(200)).body).toMatchObject({ one: { players: ['Pat Player'] }, series: null });
    await move(owner, 0, 9, { memberId: sample.coachMember.id, series: true }).expect(200);
    expect(await coaches()).toEqual([sample.coach.id, standIn.id]);
    expect((await noticesTo(standIn.id)).at(-1)).toMatchObject({ type: 'BOOKING_MOVED' });
    await created(owner, { kind: 'CLASS', startAt: clubHour(sample, day + 7, 11).at, classTypeId: sample.classType.id, memberId: member.id, tableIds: tables(5) });
    expect((await move(owner, 0, 11, { series: true })).body.clashes).toEqual([expect.objectContaining({ startAt: clubHour(sample, day + 7, 11).at, reason: expect.stringContaining('Stand In has Beginner class') })]);
    await owner.post(url(`/bookings/${weekly[0]!.id}/cancel`)).send({ reason: 'Closed', series: true }).expect(200);
    for (const person of [sample.coach, standIn]) expect((await noticesTo(person.id)).at(-1)).toMatchObject({ type: 'BOOKING_CANCELLED', body: expect.stringContaining('Reason: Closed.') });
  });
  it('words a cancellation the player asked for as theirs, and the club’s as the club’s', async () => {
    await topUp(sample.player.id, 10_000);
    const book = async (from: number, hour: number) => (await created(owner, walkIn(clubHour(sample, from, hour).at, { for: { userId: sample.player.id }, method: 'CREDITS', tableIds: tables(5) })))[0]!;
    const told = async (booking: CalendarBooking) => {
      const place = booking.places[0]!.id;
      const notice = await prisma.notification.findFirstOrThrow({ where: { userId: sample.player.id, href: `/bookings/${place}`, type: 'BOOKING_CANCELLED' } });
      const { cancelledBy, lateCancel } = (await player.get(`/api/me/bookings/${place}`)).body as MyBooking;
      return { body: notice.body, cancelledBy, lateCancel };
    };
    const asked = async (booking: CalendarBooking, giveBack = false, reason = '') => { await owner.post(url(`/places/${booking.places[0]!.id}/cancel`)).send({ reason, giveBack }).expect(200); return told(booking); };
    const late = 'It was after the free cancellation time, so nothing came back.';
    expect(await asked(await book(1, 11))).toEqual({ body: expect.stringMatching(new RegExp(`^Cancelled at your request: .* ${late}$`)), cancelledBy: 'PLAYER', lateCancel: true });
    expect(await asked(await book(1, 12), true, 'Unwell')).toEqual({ body: expect.stringMatching(/^Cancelled at your request: .*Reason: Unwell\. \d+ credits are back in your balance\.$/), cancelledBy: 'PLAYER', lateCancel: false });
    expect(await asked(await book(day + 6, 20))).toEqual({ body: expect.stringMatching(/^Cancelled at your request: .* \d+ credits are back in your balance\.$/), cancelledBy: 'PLAYER', lateCancel: false });
    const closed = await book(1, 13);
    await owner.post(url(`/bookings/${closed.id}/cancel`)).send({ reason: '', series: false }).expect(200);
    expect(await told(closed)).toEqual({ body: expect.stringMatching(/^The club cancelled .* \d+ credits are back in your balance\.$/), cancelledBy: 'CLUB', lateCancel: false });
  });
  it('takes one person out of a class in the club’s name, always for everything back', async () => {
    await topUp(sample.player.id, 10_000);
    // Tomorrow, so the player’s own cancelling would be too late.
    const [session] = await created(owner, { kind: 'CLASS', startAt: clubHour(sample, 1, 15).at, classTypeId: sample.classType.id, memberId: sample.coachMember.id, tableIds: tables(6) });
    const add = async (who: object, method: string) => (await owner.post(url(`/bookings/${session!.id}/places`)).send({ idempotencyKey: retryKey(), for: who, method }).expect(201)).body as CalendarBooking;
    await add({ walkIn: 'Wendy' }, 'FREE');
    const before = await balanceOf(sample, sample.player.id);
    const place = (await add({ userId: sample.player.id, guest: { name: 'Ann', age: null } }, 'CREDITS')).places.find(row => row.userId)!;
    const takeOut = (agent: Agent, id = place.id) => agent.post(url(`/places/${id}/cancel`)).send({ reason: 'Wrong level', giveBack: false, byClub: true });
    expect((await takeOut(coach)).status).toBe(403);
    const after = (await takeOut(owner).expect(200)).body as CalendarBooking;
    expect([after.cancelled ?? false, after.places.map(row => row.status).sort()]).toEqual([false, ['CANCELLED', 'CONFIRMED']]);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    expect((await takeOut(owner)).status).toBe(409);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    expect((await player.get(`/api/me/bookings/${place.id}`)).body).toMatchObject({ cancelledBy: 'CLUB', lateCancel: false, cancelReason: 'Wrong level', creditsReturned: place.price });
    expect((await noticesTo(sample.player.id)).at(-1)).toMatchObject({ type: 'BOOKING_CANCELLED', body: expect.stringMatching(/^The club cancelled the place for Ann: .*Reason: Wrong level\. \d+ credits are back in your balance\.$/) });
    // One person is the whole of a table booking, so that has its own cancelling.
    const [table] = await created(owner, walkIn(clubHour(sample, day, 16).at));
    expect((await takeOut(owner, table!.places[0]!.id)).status).toBe(409);
  });
  it('does not undo what someone else changed meanwhile', async () => {
    const [booking] = await created(owner, walkIn(clubHour(sample, day, 10).at, { notes: 'Before' }));
    const path = url(`/bookings/${booking!.id}`);
    const save = (notes: string, notesWere: string) => owner.patch(path).send({ notes, notesWere });
    expect((await save('From A', 'Before')).body.notes).toBe('From A');
    expect((await save('From B', 'Before')).status).toBe(409);
    expect((await save('From A', 'Before')).status).toBe(200);
    expect((await save('From B', 'From A')).body.notes).toBe('From B');
    const was = { startAt: booking!.startAt, endAt: booking!.endAt, tableIds: booking!.tables.map(table => table.id), memberId: null };
    const move = (hour: number, indexes: number[]) => owner.post(`${path}/move`).send({ startAt: clubHour(sample, day, hour).at, tableIds: tables(...indexes), series: false, was });
    await move(14, [0]).expect(200);
    const refused = await move(10, [1]);
    expect([refused.status, refused.body.error]).toEqual([409, expect.stringContaining('Someone else changed this booking')]);
    expect((await owner.get(path)).body).toMatchObject({ startAt: clubHour(sample, day, 14).at, tables: [{ number: 1 }] });
  });
  it('can cancel one late place with or without giving it back, and change its mind', async () => {
    await topUp(sample.player.id, 1400);
    const before = await balanceOf(sample, sample.player.id);
    const [booking] = await created(owner, walkIn(clubHour(sample, 1, 10).at, { for: { userId: sample.player.id }, method: 'CREDITS', tableIds: tables(4) }));
    const cancel = (giveBack: boolean) => owner.post(url(`/places/${booking!.places[0]!.id}/cancel`)).send({ reason: '', giveBack });
    expect((await cancel(false)).body).toMatchObject({ cancelled: true, places: [{ lateCancel: true }] });
    // It no longer holds its time, but the desk can still find it to give it back.
    const day1 = { from: clubHour(sample, 0, 0).date, to: clubHour(sample, 3, 0).date };
    const calendar = (await owner.get(url('/calendar')).query(day1)).body as CalendarRange;
    expect(calendar.bookings.map(row => row.id)).not.toContain(booking!.id);
    expect(calendar.cancelled).toContainEqual(expect.objectContaining({ id: booking!.id, cancelled: true, places: [expect.objectContaining({ lateCancel: true })] }));
    expect(((await coach.get(url('/calendar')).query(day1)).body as CalendarRange).cancelled.every(row => !row.detailsHidden)).toBe(true);
    expect(await balanceOf(sample, sample.player.id)).toBe(before - 1400);
    expect((await cancel(true)).status).toBe(200);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
    expect((await cancel(true)).status).toBe(409);
    expect(await balanceOf(sample, sample.player.id)).toBe(before);
  });
  it('marks who came, and a no-show can stop the coach’s pay', async () => {
    const started = new Date(Math.floor(Date.now() / 1_800_000) * 1_800_000).toISOString();
    await topUp(sample.player.id, 16_000);
    const [future] = await created(owner, lesson(clubHour(sample, day, 13).at));
    const mark = (booking: CalendarBooking, attendance: string) => coach.post(url(`/places/${booking.places[0]!.id}/attendance`)).send({ attendance });
    expect((await mark(future!, 'PRESENT')).status).toBe(409);
    const [now] = await created(owner, lesson(started));
    const due = async () => (await prisma.booking.findUniqueOrThrow({ where: { id: now!.id } })).coachPayDue;
    expect((await mark(now!, 'ABSENT')).body.places[0].attendance).toBe('ABSENT');
    expect(await due()).toBe(true);
    await prisma.business.update({ where: { id: sample.club.id }, data: { payCoachForLateCancel: false } });
    await mark(now!, 'PRESENT'); expect(await due()).toBe(true);
    await mark(now!, 'ABSENT'); expect(await due()).toBe(false);
    await prisma.business.update({ where: { id: sample.club.id }, data: { payCoachForLateCancel: true } });
    expect((await owner.patch(url(`/bookings/${now!.id}`)).send({ coachPayDue: true })).body.coachPayDue).toBe(true);
    const live = (await owner.get(url('/live')).query({ outletId: sample.outlet.id })).body;
    expect(live.tables.find((row: { current: CalendarBooking | null }) => row.current?.id === now!.id)).toBeTruthy();
    expect(live.tables).toHaveLength(8);
  });
});

describe('today', () => {
  it('shows requests and money to those who may see them', async () => {
    await topUp(sample.player.id, 8000);
    const request = (await player.post(`/api/clubs/${sample.club.slug}/bookings`).send({ target: coachingTarget(sample, clubHour(sample, day, 15).at), method: 'CREDITS', expectedPrice: 8000, idempotencyKey: retryKey() })).body;
    const forOwner = (await owner.get(url('/today'))).body; const forCoach = (await coach.get(url('/today'))).body;
    for (const today of [forOwner, forCoach]) expect(today.requests).toEqual([expect.objectContaining({ places: [expect.objectContaining({ id: request.placeId, status: 'REQUESTED' })] })]);
    expect(forOwner).toMatchObject({ owedToCoaches: expect.any(Number), takenThisMonth: 15_000, mySessions: [] });
    expect(forCoach).toMatchObject({ owedToCoaches: null, takenThisMonth: null, sessionsToday: [] });
    const cleaner = await newPerson('Plain Staff');
    await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: cleaner.id, permissions: ['PLAYERS'] } });
    expect((await (await signIn(cleaner)).get(url('/today'))).body).toEqual({ requests: [], sessionsToday: [], mySessions: [], owedToCoaches: null, takenThisMonth: null });
  });
});

it('answers 404 for another club’s bookings and people', async () => {
  const other = await prisma.$transaction(tx => createSampleClub(tx));
  const [booking] = await created(owner, walkIn(clubHour(sample, day, 21).at));
  const otherOwner = await signIn(other.owner);
  const there = (path: string) => `/api/clubs/${other.club.slug}/manage${path}`;
  expect((await otherOwner.get(url(`/bookings/${booking!.id}`))).status).toBe(404);
  const place = booking!.places[0]!.id;
  const tries = [
    () => otherOwner.get(there(`/bookings/${booking!.id}`)), () => otherOwner.patch(there(`/bookings/${booking!.id}`)).send({ notes: 'x' }),
    () => otherOwner.post(there(`/bookings/${booking!.id}/move`)).send({ startAt: clubHour(sample, day, 20).at, tableIds: [other.tables[0]!.id], series: false }),
    () => otherOwner.post(there(`/bookings/${booking!.id}/cancel`)).send({ reason: '', series: false }), () => otherOwner.post(there(`/places/${place}/accept`)).send({}),
    () => otherOwner.post(there(`/places/${place}/cancel`)).send({ reason: '', giveBack: true }), () => otherOwner.post(there(`/places/${place}/attendance`)).send({ attendance: 'PRESENT' }),
    () => otherOwner.get(there('/live')).query({ outletId: sample.outlet.id }),
    () => otherOwner.post(there('/bookings')).send({ ...walkIn(clubHour(sample, day, 20).at), outletId: other.outlet.id, weeks: 1, notes: '', tableIds: tables(0) }),
    () => otherOwner.post(there('/bookings')).send({ ...walkIn(clubHour(sample, day, 20).at), outletId: sample.outlet.id, weeks: 1, notes: '', tableIds: tables(0) }),
  ];
  for (const attempt of tries) expect((await attempt()).status).toBe(404);
  expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking!.id } })).toMatchObject({ status: 'ACTIVE', notes: '' });
});
