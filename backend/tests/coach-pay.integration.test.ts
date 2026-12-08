import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db.js';
import type { CoachPayDetail, CoachPaySummary } from '../src/contract.js';
import { owedToCoaches } from '../src/money/coach-pay.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { clubHour } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let owner: Agent; let coach: Agent;
let hour = 0;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  [owner, coach] = await Promise.all([signIn(sample.owner), signIn(sample.coach)]);
});
afterAll(() => prisma.$disconnect());

type Outcome = 'CAME' | 'ABSENT' | 'LATE' | 'FREE_CANCEL' | 'REQUESTED' | 'CLUB_CANCELLED';
async function session(kind: 'CLASS' | 'COACHING', outcome: Outcome | 'EMPTY' = 'CAME', options: { future?: boolean; due?: boolean; club?: SampleClub } = {}) {
  const club = options.club ?? sample;
  // Sessions on different past hours, because a coach cannot be in two at once.
  const startAt = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + (options.future ? 1 : -1) * (3 + hour++) * 3_600_000);
  const cancelled = outcome === 'LATE' || outcome === 'FREE_CANCEL' || outcome === 'CLUB_CANCELLED';
  const booking = await prisma.booking.create({ data: {
    businessId: club.club.id, outletId: club.outlet.id, kind, startAt, endAt: new Date(startAt.getTime() + 3_600_000),
    ...(kind === 'CLASS' ? { classTypeId: club.classType.id, capacity: 4, coachPay: 8000 } : { coachingTypeId: club.coachingType.id, coachPay: 5000 }),
    coachMemberId: club.coachMember.id, coachUserId: club.coach.id, coachPayDue: options.due ?? (!cancelled || outcome === 'LATE'), ...(cancelled ? { status: 'CANCELLED', cancelledAt: new Date() } : {}),
  } });
  if (outcome !== 'EMPTY') await prisma.place.create({ data: {
    businessId: club.club.id, bookingId: booking.id, userId: club.player.id, method: 'FREE', price: 0, attendance: outcome === 'CAME' ? 'PRESENT' : outcome === 'ABSENT' ? 'ABSENT' : 'UNMARKED',
    ...(cancelled ? { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: outcome === 'CLUB_CANCELLED' ? 'CLUB' : 'PLAYER', lateCancel: outcome === 'LATE' }
      : outcome === 'REQUESTED' ? { status: 'REQUESTED', holdExpiresAt: new Date() } : { status: 'CONFIRMED' }),
  } });
  return booking;
}
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
const detail = async (agent: Agent = owner) => (await agent.get(manage(`/coach-pay/${sample.coachMember.id}`)).expect(200)).body as CoachPayDetail;
const summary = async () => ((await owner.get(manage('/coach-pay')).expect(200)).body as CoachPaySummary[])[0]!;
const payOut = (bookingIds: string[], paidAt = new Date().toISOString()) => owner.post(manage(`/coach-pay/${sample.coachMember.id}/payouts`)).send({ bookingIds, paidAt, note: 'Bank transfer' });

describe('what a club owes a coach', () => {
  it('counts ended sessions, with late cancellations and no-shows unless they were set to pay nothing', async () => {
    const earns = [await session('CLASS'), await session('CLASS', 'EMPTY'), await session('COACHING')];
    const depends = [await session('COACHING', 'LATE'), await session('COACHING', 'ABSENT')];
    const off = await session('COACHING', 'CAME', { due: false });
    for (const outcome of ['FREE_CANCEL', 'CLUB_CANCELLED', 'REQUESTED'] as const) await session('COACHING', outcome);
    await session('CLASS', 'CAME', { future: true });
    const calledOff = await session('CLASS', 'CLUB_CANCELLED');

    const all = await detail();
    expect(new Set(all.unpaid.filter(row => row.due).map(row => row.bookingId))).toEqual(new Set([...earns, ...depends].map(row => row.id)));
    expect(all.unpaid.find(row => row.bookingId === off.id)).toMatchObject({ due: false });
    expect(all.unpaid.map(row => row.title)).toEqual(expect.arrayContaining(['1-1 coaching, Pat Player (cancelled late)', '1-1 coaching, Pat Player (did not come)', 'Beginner class']));
    expect(all.owed).toBe(2 * 8000 + 3 * 5000);
    expect(all.owedMinutes).toEqual({ oneToOne: 180, group: 120 });
    expect(await summary()).toMatchObject({ owed: all.owed, sessionCount: 5, paidThisYear: 0, owedMinutes: all.owedMinutes });
    expect(await owedToCoaches(sample.club.id)).toBe(all.owed);

    // Staff can still decide to pay for a class that was called off.
    expect(all.unpaid.map(row => row.bookingId)).not.toContain(calledOff.id);
    const payAnyway = (coachPayDue: boolean) => owner.patch(manage(`/bookings/${calledOff.id}`)).send({ coachPayDue }).expect(200);
    await payAnyway(true);
    expect((await detail()).unpaid).toContainEqual(expect.objectContaining({ bookingId: calledOff.id, title: 'Beginner class (cancelled)', due: true, pay: 8000 }));
    expect([(await detail()).owed, await owedToCoaches(sample.club.id)]).toEqual([all.owed + 8000, all.owed + 8000]);
    await payAnyway(false);
    expect((await detail()).owed).toBe(all.owed);

    // What the booking slice does when the club does not pay for these.
    await prisma.booking.updateMany({ where: { id: { in: depends.map(row => row.id) } }, data: { coachPayDue: false } });
    const strict = await detail();
    expect(strict.owed).toBe(2 * 8000 + 5000);
    expect(strict.unpaid.filter(row => !row.due)).toHaveLength(3);
    expect((await payOut([depends[0]!.id])).status).toBe(409);
    await prisma.booking.updateMany({ where: { id: { in: depends.map(row => row.id) } }, data: { coachPayDue: true } });
  });

  it('pays every session once when two admins press at the same time, and can undo it', async () => {
    const before = await detail();
    const ids = before.unpaid.filter(row => row.due).map(row => row.bookingId);
    const [first, second] = await Promise.all([payOut(ids), payOut(ids.slice(0, 1))]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const rest = (await detail()).unpaid.filter(row => row.due).map(row => row.bookingId);
    if (rest.length) await payOut(rest).expect(201);
    const paid = await detail();
    expect(paid).toMatchObject({ owed: 0 });
    expect(paid.payouts.reduce((sum, payout) => sum + payout.amount, 0)).toBe(before.owed);
    expect((await summary()).paidThisYear).toBe(before.owed);
    expect(await prisma.notification.count({ where: { userId: sample.coach.id, type: 'PAYOUT_RECORDED' } })).toBe(paid.payouts.length);

    for (const payout of paid.payouts) await owner.post(manage(`/payouts/${payout.id}/reverse`)).send({}).expect(200);
    const undone = (await owner.post(manage(`/payouts/${paid.payouts[0]!.id}/reverse`)).send({}).expect(200)).body as CoachPayDetail;
    expect(undone.owed).toBe(before.owed);
    expect(undone.payouts.every(payout => payout.reversedAt && payout.sessionCount > 0)).toBe(true);
    expect((await summary()).paidThisYear).toBe(0);
  });

  it('accepts only this coach’s owed sessions and a date that has come', async () => {
    const other = await prisma.$transaction(tx => createSampleClub(tx));
    const foreign = await session('CLASS', 'CAME', { club: other });
    const owedIds = (await detail()).unpaid.filter(row => row.due).map(row => row.bookingId);
    expect((await payOut([owedIds[0]!, foreign.id])).status).toBe(409);
    expect((await payOut([owedIds[0]!], new Date(Date.now() + 3 * 86_400_000).toISOString())).status).toBe(400);
    expect((await owner.get(manage(`/coach-pay/${other.coachMember.id}`))).status).toBe(404);
    expect((await owner.post(manage(`/coach-pay/${other.coachMember.id}/payouts`)).send({ bookingIds: [foreign.id], paidAt: new Date().toISOString(), note: '' })).status).toBe(404);
    expect(await prisma.coachPayout.count({ where: { businessId: other.club.id } })).toBe(0);
  });

  it('shows a coach their own pay and nobody else’s', async () => {
    expect((await detail(coach)).memberId).toBe(sample.coachMember.id);
    expect((await coach.get(manage(`/coach-pay/${sample.ownerMember.id}`))).status).toBe(403);
    expect((await coach.get(manage('/coach-pay'))).status).toBe(403);
    expect((await coach.post(manage(`/coach-pay/${sample.coachMember.id}/payouts`)).send({})).status).toBe(403);
  });

  it('records separate hourly rates without changing existing pay or overwriting concurrent edits', async () => {
    const path = manage(`/coach-pay/${sample.coachMember.id}/rates`);
    const before = await detail();
    const rates = { oneToOneHourlyPay: 8000, groupHourlyPay: 7000 };
    expect(before.hourlyRates).toEqual({ oneToOneHourlyPay: null, groupHourlyPay: null });
    await coach.patch(path).send(rates).expect(403);
    await owner.patch(path).send({ groupHourlyPay: 1.25 }).expect(400);
    await owner.patch(path).send({ ...rates, unauthorized: true }).expect(400);
    const saved = (await owner.patch(path).send({ ...rates, was: before.hourlyRates }).expect(200)).body as CoachPayDetail;
    expect(saved.hourlyRates).toEqual(rates);
    expect(saved.unpaid).toEqual(before.unpaid);
    expect(saved.owed).toBe(before.owed);
    expect((await summary()).hourlyRates).toEqual(rates);
    expect((await detail(coach)).hourlyRates).toEqual(rates);

    const anotherClass = await prisma.classType.create({ data: {
      businessId: sample.club.id, name: 'Weekend class', minutes: 90, capacity: 6, price: 3000, coachPay: 100,
    } });
    const bookings = await Promise.all([sample.classType, anotherClass].map(async (type, index) => {
      const result = await owner.post(manage('/bookings')).send({
        kind: 'CLASS', classTypeId: type.id, memberId: sample.coachMember.id,
        startAt: clubHour(sample, index + 2, 10).at, outletId: sample.outlet.id, tableIds: [sample.tables[0]!.id], notes: '', weeks: 1,
      }).expect(201);
      return prisma.booking.findUniqueOrThrow({ where: { id: result.body.bookings[0].id } });
    }));
    expect(bookings.map(row => [row.coachHourlyPay, row.coachPay])).toEqual([[7000, 14000], [7000, 10500]]);

    const changedMeanwhile = await owner.patch(path).send({ groupHourlyPay: 6000, was: before.hourlyRates }).expect(409);
    expect(changedMeanwhile.body).toMatchObject({ code: 'CHANGED_SINCE', latest: rates });
    await owner.patch(path).send({ groupHourlyPay: 0, was: rates }).expect(200);
    await owner.patch(path).send({ groupHourlyPay: 0, was: rates }).expect(200);
    expect((await detail()).hourlyRates).toEqual({ ...rates, groupHourlyPay: 0 });
    const stored = await prisma.booking.findMany({ where: { id: { in: bookings.map(row => row.id) } } });
    expect(stored.map(row => row.coachPay).sort((a, b) => a - b)).toEqual([10500, 14000]);
    expect(await prisma.businessAuditEvent.count({ where: {
      businessId: sample.club.id, resourceId: sample.coachMember.id, action: 'COACH_HOURLY_RATES_CHANGED',
    } })).toBe(2);
  });
});
