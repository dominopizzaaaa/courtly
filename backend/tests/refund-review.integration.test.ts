import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { createSession, createStudent, prisma, TestTenants, verifyTestDatabase, type Fixture } from './fixtures.js';

beforeAll(verifyTestDatabase, 15_000);
afterAll(async () => { await prisma.$disconnect(); });

describe.sequential('refunds due after a cancellation', () => {
  let tenants: TestTenants;
  let f: Fixture;
  let student: Awaited<ReturnType<typeof createStudent>>;
  let studentCookie: string;

  beforeEach(async () => {
    tenants = new TestTenants();
    f = await tenants.fixture();
    await prisma.service.update({ where: { id: f.service.id }, data: { type: 'GROUP', capacity: 4 } });
    student = await createStudent(f, { name: 'Avery Student' });
    studentCookie = (await createSession(f, student.userId!)).cookie;
  });
  afterEach(async () => { await tenants.cleanup(); });

  const asClub = (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) =>
    request(app)[method](`/api${path}`).set('Cookie', f.cookie).send(body);
  const book = async (studentId = student.id) => (await asClub('post', '/bookings', {
    serviceId: f.service.id, instructorId: f.instructor.id, locationId: f.location.id,
    startAt: f.starts.toISO(), studentId,
  }).expect(201)).body.bookings[0] as { id: string; participants: Array<{ id: string; studentId: string; paid: boolean }> };
  const pay = async (bookingId: string, amount = 8000) => (await asClub('post', '/payments', {
    studentId: student.id, bookingId, amount, method: 'CASH',
  }).expect(201)).body as { id: string };
  const refunds = async () => (await asClub('get', '/operations/inbox?category=refund').expect(200)).body as {
    items: Array<{ id: string; entityId: string; detail: string; destination: { view: string } }>; counts: { refund: number; all: number };
  };
  const leave = (participantId: string) =>
    request(app).post(`/api/account/bookings/${participantId}/cancel`).set('Cookie', studentCookie).send({}).expect(200);

  it('lists a cancelled paid place for people with payment access and clears it when reversed', async () => {
    const booking = await book();
    const payment = await pay(booking.id);
    expect((await refunds()).counts.refund).toBe(0);
    await asClub('patch', `/bookings/${booking.id}`, { status: 'CANCELLED' }).expect(200);

    const due = await refunds();
    expect(due.counts.refund).toBe(1);
    expect(due.items).toEqual([expect.objectContaining({
      id: `refund:${payment.id}`, entityId: payment.id, detail: 'Avery Student · Private tennis · SGD 80.00',
      destination: expect.objectContaining({ view: 'payments' }),
    })]);
    // Money never reaches the coach, whose own cancellation alert is unpriced.
    await request(app).get('/api/operations/inbox?category=refund').set('Cookie', f.coachCookie).expect(403);
    const coach = await request(app).get('/api/workspace').set('Cookie', f.coachCookie).expect(200);
    expect(JSON.stringify(coach.body.notifications)).not.toMatch(/80\.00|[Rr]efund/);
    const club = await asClub('get', '/workspace').expect(200);
    expect(club.body.notifications).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'PAYMENT', title: 'Refund to review · Avery Student', actionNeeded: true }),
    ]));
    // The student is told who decides, and is promised nothing.
    const told = await prisma.accountNotification.findFirstOrThrow({ where: { userId: student.userId!, type: 'BOOKING_CANCELLED' } });
    expect(told.message).toContain('decides what happens to your payment under its cancellation policy');
    expect(told.message).not.toMatch(/will be refunded/i);

    await asClub('delete', `/payments/${payment.id}`, { reason: 'Returned in cash' }).expect(200);
    expect((await refunds()).counts.refund).toBe(0);
    const reversed = await prisma.accountNotification.findFirstOrThrow({ where: { userId: student.userId!, type: 'PAYMENT_REVERSED' } });
    expect(reversed).toMatchObject({ actionNeeded: false, message: expect.stringContaining('which was cancelled') });
  });

  it('records a decision to keep the money, with who and why, and only once', async () => {
    const booking = await book();
    const payment = await pay(booking.id);
    await asClub('post', `/payments/${payment.id}/keep`, { reason: 'Too early' }).expect(409);
    await leave(booking.participants[0]!.id);
    await asClub('post', `/payments/${payment.id}/keep`, { reason: '  ' }).expect(400);
    await request(app).post(`/api/payments/${payment.id}/keep`).set('Cookie', f.coachCookie).send({ reason: 'No' }).expect(403);
    const other = await tenants.fixture();
    await request(app).post(`/api/payments/${payment.id}/keep`).set('Cookie', other.cookie).send({ reason: 'No' }).expect(404);

    const decided = await Promise.all([1, 2].map(() => asClub('post', `/payments/${payment.id}/keep`, { reason: 'Inside the 24-hour notice' })));
    expect(decided.map(response => response.status).sort()).toEqual([200, 409]);
    expect((await refunds()).counts.refund).toBe(0);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({
      refundKeptByUserId: f.user.id, refundKeptReason: 'Inside the 24-hour notice', reversedAt: null,
    });
    const audit = await asClub('get', '/audit-events').expect(200);
    const events = audit.body.events.filter((event: { action: string }) => event.action === 'REFUND_DECLINED_BY_POLICY');
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toMatch(/8000|80\.00|24-hour/);
  });

  it('counts money already paid when a student rejoins, and asks again after the next cancellation', async () => {
    const other = await createStudent(f, { name: 'Other Student' });
    const booking = await book();
    await book(other.id);
    const place = booking.participants[0]!;
    const payment = await pay(booking.id);
    await leave(place.id);
    await asClub('post', `/payments/${payment.id}/keep`, { reason: 'Late notice' }).expect(200);

    const rejoined = await book();
    expect(rejoined.participants.find(participant => participant.id === place.id)).toMatchObject({ paid: true });
    expect((await refunds()).counts.refund).toBe(0);
    await leave(place.id);
    expect((await refunds()).items.map(item => item.entityId)).toEqual([payment.id]);

    // Once reversed, rejoining owes the full price again and it can be recorded.
    await asClub('delete', `/payments/${payment.id}`, { reason: 'Refunded' }).expect(200);
    expect((await book()).participants.find(participant => participant.id === place.id)).toMatchObject({ paid: false });
    await pay(booking.id);
    expect(await prisma.participant.findUniqueOrThrow({ where: { id: place.id } })).toMatchObject({ paid: true });
  });

  it('leaves only the remaining balance after a part-paid student rejoins', async () => {
    const booking = await book();
    await book((await createStudent(f, { name: 'Other Student' })).id);
    const place = booking.participants.find(participant => participant.studentId === student.id)!;
    await pay(booking.id, 3000);
    await leave(place.id);
    expect((await refunds()).counts.refund).toBe(1);
    await book();
    await asClub('post', '/payments', { studentId: student.id, bookingId: booking.id, amount: 8000, method: 'CASH' }).expect(400);
    await pay(booking.id, 5000);
    expect(await prisma.participant.findUniqueOrThrow({ where: { id: place.id } })).toMatchObject({ paid: true });
  });

  it('pages refunds in a stable order', async () => {
    const booking = await book();
    const ids = [(await pay(booking.id, 1000)).id, (await pay(booking.id, 2000)).id, (await pay(booking.id, 3000)).id].sort();
    await asClub('patch', `/bookings/${booking.id}`, { status: 'CANCELLED' }).expect(200);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { body: { items: Array<{ entityId: string }>; nextCursor: string | null } } =
        await asClub('get', `/operations/inbox?category=refund&limit=1${cursor ? `&cursor=${cursor}` : ''}`).expect(200);
      seen.push(...page.body.items.map(item => item.entityId));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(ids);
  });
});
