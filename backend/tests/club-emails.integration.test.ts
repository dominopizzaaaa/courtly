import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../src/app.js';
import { sendDueSessionReminders } from '../src/chat.js';
import { config } from '../src/config.js';
import { CaptureEmailProvider } from '../src/email-provider.js';
import { canReceiveEmail } from '../src/outbound-guards.js';
import { processOutboundDeliveries, type DeliveryDb } from '../src/outbound-worker.js';
import { createBookings } from '../src/scheduling.js';
import { createSession, createStudent, inputFor, prisma, TestTenants, verifyTestDatabase, type Fixture } from './fixtures.js';

beforeAll(verifyTestDatabase, 15_000);
afterAll(async () => { await prisma.$disconnect(); });

describe.sequential('emails to clubs, coaches and students', () => {
  const original = { enabled: config.email.enabled, mode: config.email.mode };
  let tenants: TestTenants;
  let f: Fixture;

  beforeEach(async () => {
    tenants = new TestTenants();
    f = await tenants.fixture();
    config.email.enabled = true;
    config.email.mode = 'capture';
    await prisma.user.updateMany({ where: { id: { in: [f.user.id, f.coachUser.id] } }, data: { emailVerifiedAt: new Date() } });
  });
  afterEach(async () => {
    Object.assign(config.email, original);
    await prisma.outboundDelivery.deleteMany({ where: { businessId: f.business.id } });
    await tenants.cleanup();
  });

  const verifiedStudent = async (name = 'Avery Student') => {
    const student = await createStudent(f, { name });
    await prisma.user.update({ where: { id: student.userId! }, data: { emailVerifiedAt: new Date() } });
    return student;
  };
  const deliveries = (where: object = {}) => prisma.outboundDelivery.findMany({
    where: { businessId: f.business.id, ...where }, orderBy: { createdAt: 'asc' },
  });
  const textOf = (row: { payload: unknown }) => JSON.stringify(row.payload);
  const actor = () => ({ userId: f.user.id, accountType: 'CLUB' as const, instructorId: null });
  const assign = (studentId: string, overrides = {}) => createBookings(
    f.business.id, inputFor(f, { studentId, student: undefined, ...overrides }), { requireLinkedStudent: true, actor: actor() },
  );

  /** Send only this test's mail: the claim query is platform-wide by design. */
  async function send() {
    const provider = new CaptureEmailProvider();
    const rows = await deliveries({ status: 'QUEUED' });
    const db = new Proxy(prisma, {
      get: (target, key) => key === '$queryRaw'
        ? async (query: { values: unknown[] }) => {
            const leaseToken = String(query.values.at(-1));
            await prisma.outboundDelivery.updateMany({
              where: { id: { in: rows.map(row => row.id) } },
              data: { status: 'SENDING', leaseToken, leasedUntil: new Date(Date.now() + 60_000) },
            });
            return rows;
          }
        : Reflect.get(target, key),
    }) as unknown as DeliveryDb;
    await processOutboundDeliveries({ provider, from: { email: 'updates@courtly.test', name: 'Courtly' }, db });
    return provider.messages;
  }

  it('asks the coach to accept an assignment, once, without a price, until they answer', async () => {
    const student = await verifiedStudent();
    const { bookings } = await assign(student.id, { repeatWeeks: 3 });
    const toCoach = await deliveries({ recipientUserId: f.coachUser.id });
    expect(toCoach).toHaveLength(1);
    expect(toCoach[0]).toMatchObject({ eventType: 'COACH_ASSIGNED', status: 'QUEUED', bookingId: bookings[0]!.id });
    expect(textOf(toCoach[0]!)).toContain('first of 3 weekly sessions');
    expect(textOf(toCoach[0]!)).not.toMatch(/80\.00|8000|SGD/);
    // The club made the assignment, and three sessions are one event for the student.
    expect(await deliveries({ recipientUserId: f.user.id })).toHaveLength(0);
    expect(await deliveries({ recipientUserId: student.userId! })).toHaveLength(1);

    const alert = await prisma.notification.findFirstOrThrow({ where: { businessId: f.business.id, type: 'PENDING_ACTION' } });
    expect(alert.message).not.toMatch(/not configured/);

    for (const booking of bookings) {
      await request(app).post(`/api/bookings/${booking.id}/accept`).set('Cookie', f.coachCookie).send({}).expect(200);
    }
    const sent = await send();
    expect(sent.some(message => message.to.email === f.coachUser.email)).toBe(false);
    expect(await prisma.outboundDelivery.findUniqueOrThrow({ where: { id: toCoach[0]!.id } }))
      .toMatchObject({ status: 'SUPPRESSED', lastErrorCode: 'NO_LONGER_RELEVANT' });
  });

  it('sends the coach request when it is still open, and skips a removed coach', async () => {
    const student = await verifiedStudent();
    await assign(student.id);
    expect((await send()).find(message => message.to.email === f.coachUser.email)?.subject).toContain('Please accept or decline');

    await assign(student.id, { startAt: f.starts.plus({ days: 1 }).toISO()! });
    await prisma.membership.update({ where: { id: f.coachMembership.id }, data: { active: false } });
    expect((await send()).some(message => message.to.email === f.coachUser.email)).toBe(false);
  });

  it('sends essential booking mail to an unverified address but not reminders', async () => {
    await prisma.user.update({ where: { id: f.coachUser.id }, data: { emailVerifiedAt: null } });
    const student = await createStudent(f, { name: 'Unverified Student' });
    const { bookings } = await assign(student.id);
    expect((await send()).map(message => message.to.email).sort()).toEqual([f.coachUser.email, student.email].sort());
    await request(app).post(`/api/bookings/${bookings[0]!.id}/accept`).set('Cookie', f.coachCookie).send({}).expect(200);
    await sendDueSessionReminders({ now: f.starts.minus({ hours: 20 }).toJSDate(), businessIds: [f.business.id] });
    expect(await deliveries({ eventType: 'BOOKING_REMINDER' })).toHaveLength(0);
    // An account that cannot sign in gets nothing at all.
    const coach = { ...f.coachUser, emailVerifiedAt: new Date() };
    expect(canReceiveEmail(coach)).toBe(true);
    for (const state of [{ accountStatus: 'DELETION_PENDING' }, { passwordHash: null }, { accountControl: 'GUARDIAN_MANAGED' }]) {
      expect(canReceiveEmail({ ...coach, ...state }, { essential: true })).toBe(false);
    }
  });

  it('respects email preferences when queueing and again when sending', async () => {
    const student = await verifiedStudent();
    await prisma.notificationPreference.create({ data: { userId: f.coachUser.id, emailActionNeededEnabled: false } });
    await assign(student.id);
    expect(await deliveries({ recipientUserId: f.coachUser.id }))
      .toEqual([expect.objectContaining({ status: 'SUPPRESSED', lastErrorCode: 'USER_PREFERENCE' })]);
    const prefer = (emailActionNeededEnabled: boolean) =>
      prisma.notificationPreference.update({ where: { userId: f.coachUser.id }, data: { emailActionNeededEnabled } });
    await prefer(true);
    await assign(student.id, { startAt: f.starts.plus({ days: 1 }).toISO()! });
    await prefer(false);
    expect((await send()).some(message => message.to.email === f.coachUser.email)).toBe(false);
  });

  it('tells coach and club about a student booking and cancellation, and the club about a decline once', async () => {
    const student = await verifiedStudent();
    const { cookie } = await createSession(f, student.userId!);
    const booked = await request(app).post(`/api/public/${f.business.slug}/bookings`).set('Cookie', cookie).send({
      serviceId: f.service.id, instructorId: f.instructor.id, locationId: f.location.id, startAt: f.starts.toISO(),
    }).expect(201);
    expect((await deliveries({ eventType: 'BOOKING_CREATED', recipientUserId: { in: [f.user.id, f.coachUser.id] } }))
      .map(row => row.recipientUserId).sort()).toEqual([f.user.id, f.coachUser.id].sort());

    const participant = await prisma.participant.findFirstOrThrow({ where: { bookingId: booked.body.bookings[0].id } });
    await request(app).post(`/api/account/bookings/${participant.id}/cancel`).set('Cookie', cookie).send({}).expect(200);
    const cancelled = await deliveries({ eventType: 'BOOKING_CANCELLED' });
    expect(cancelled.map(row => row.recipientUserId).sort()).toEqual([f.user.id, f.coachUser.id, student.userId].sort());
    // The earlier confirmations are stale now and must not arrive after the cancellation.
    const subjects = (await send()).map(message => message.subject);
    expect(subjects).toHaveLength(3);
    expect(subjects.some(subject => /New booking|confirmed/.test(subject))).toBe(false);

    await prisma.outboundDelivery.deleteMany({ where: { businessId: f.business.id } });
    const { bookings } = await assign(student.id, { startAt: f.starts.plus({ days: 1 }).toISO()! });
    await request(app).post(`/api/bookings/${bookings[0]!.id}/decline`).set('Cookie', f.coachCookie).send({}).expect(200);
    expect((await deliveries({ recipientUserId: f.user.id })).map(row => row.eventType)).toEqual(['COACH_DECLINED']);
    expect((await deliveries({ recipientUserId: student.userId!, eventType: 'BOOKING_CANCELLED' }))).toHaveLength(1);
    expect((await deliveries({ recipientUserId: f.coachUser.id })).map(row => row.eventType)).toEqual(['COACH_ASSIGNED']);
  });

  it('emails a reschedule request and drops it once answered', async () => {
    const student = await verifiedStudent();
    const { cookie } = await createSession(f, student.userId!);
    const { bookings } = await createBookings(f.business.id, inputFor(f, { studentId: student.id, student: undefined }), {
      requireLinkedStudent: true, actor: { userId: f.coachUser.id, accountType: 'COACH', instructorId: f.instructor.id },
    });
    await prisma.outboundDelivery.deleteMany({ where: { businessId: f.business.id } });
    const participant = await prisma.participant.findFirstOrThrow({ where: { bookingId: bookings[0]!.id } });
    const asked = () => request(app).post(`/api/account/bookings/${participant.id}/reschedule-requests`).set('Cookie', cookie)
      .send({ startAt: f.starts.plus({ days: 1 }).toISO() });
    await asked().expect(201);
    expect((await send()).map(message => message.to.email).sort()).toEqual([f.user.email, f.coachUser.email].sort());

    const open = await prisma.rescheduleRequest.findFirstOrThrow({ where: { bookingId: bookings[0]!.id, status: 'PENDING' } });
    await request(app).post(`/api/reschedule-requests/${open.id}/decline`).set('Cookie', f.coachCookie).send({}).expect(200);
    await asked().expect(201);
    const second = await prisma.rescheduleRequest.findFirstOrThrow({ where: { bookingId: bookings[0]!.id, status: 'PENDING' } });
    await request(app).post(`/api/reschedule-requests/${second.id}/accept`).set('Cookie', f.coachCookie).send({}).expect(200);
    const sent = await send();
    expect(sent.some(message => message.subject === 'Reschedule requested')).toBe(false);
    // The coach answered, so only the club and the student hear the answer.
    expect(sent.filter(message => message.to.email === f.user.email).map(message => message.subject)).toEqual(['Reschedule accepted']);
    expect(sent.some(message => message.to.email === f.coachUser.email)).toBe(false);
  });

  it('reminds the coach and students once, the day before', async () => {
    const student = await verifiedStudent();
    await createStudent(f, { name: 'Other' });
    const { bookings } = await createBookings(f.business.id, inputFor(f, { studentId: student.id, student: undefined }), {
      requireLinkedStudent: true, actor: { userId: f.coachUser.id, accountType: 'COACH', instructorId: f.instructor.id },
    });
    const sweep = { now: f.starts.minus({ hours: 20 }).toJSDate(), businessIds: [f.business.id] };
    expect(await sendDueSessionReminders(sweep)).toBe(1);
    expect(await sendDueSessionReminders(sweep)).toBe(0);
    // Even if the session is moved away and back, the same reminder is not repeated.
    await prisma.chatThread.updateMany({ where: { bookingId: bookings[0]!.id }, data: { reminderStartAt: null } });
    expect(await sendDueSessionReminders(sweep)).toBe(1);
    const reminders = await deliveries({ eventType: 'BOOKING_REMINDER' });
    expect(reminders.map(row => row.recipientUserId).sort()).toEqual([f.coachUser.id, student.userId].sort());
    expect(textOf(reminders[0]!)).not.toMatch(/80\.00|SGD/);
    await prisma.participant.updateMany({ where: { bookingId: bookings[0]!.id }, data: { cancelledAt: new Date() } });
    expect((await send()).map(message => message.subject).filter(subject => subject.startsWith('Reminder')))
      .toHaveLength(1); // the coach; the student has left
  });

  it('does not remind people who were told the time during the last day, or about a started session', async () => {
    const student = await verifiedStudent();
    const joiner = await verifiedStudent('Late Joiner');
    await prisma.service.update({ where: { id: f.service.id }, data: { type: 'GROUP', capacity: 4 } });
    const { bookings } = await assign(student.id);
    const id = bookings[0]!.id;
    await request(app).post(`/api/bookings/${id}/accept`).set('Cookie', f.coachCookie).send({}).expect(200);
    await assign(joiner.id);
    const lastDay = f.starts.minus({ hours: 2 }).toJSDate();
    await prisma.outboundDelivery.updateMany({ where: { bookingId: id, recipientUserId: joiner.userId }, data: { createdAt: lastDay } });
    const sweep = (now: Date) => sendDueSessionReminders({ now, businessIds: [f.business.id] });
    expect(await sweep(f.starts.plus({ minutes: 1 }).toJSDate())).toBe(0);
    expect(await sweep(f.starts.minus({ minutes: 31 }).toJSDate())).toBe(1);
    expect((await deliveries({ eventType: 'BOOKING_REMINDER' })).map(row => row.recipientUserId).sort())
      .toEqual([f.coachUser.id, student.userId].sort());
  });

  it('emails an invitation link it never stored, and not after it is revoked', async () => {
    const invite = (path: string, body: object) => request(app).post(path).set('Cookie', f.cookie).send(body).expect(201);
    const coach = await invite('/api/staff/invitations', { email: 'new-coach@example.test' });
    const staff = await invite('/api/staff-access/invitations', { email: 'new-staff@example.test', accessLevel: 'FRONT_DESK' });
    expect([coach.body.emailQueued, staff.body.emailQueued]).toEqual([true, true]);
    const rows = await deliveries({ eventType: 'CLUB_INVITATION' });
    const token = (path: string) => /(?:invite|staffInvite)=([\w-]+)/.exec(decodeURIComponent(decodeURIComponent(path)))![1]!;
    expect(JSON.stringify(rows)).not.toContain(token(coach.body.invitePath));
    const sent = await send();
    expect(sent.find(message => message.to.email === 'new-coach@example.test')?.text).toContain(coach.body.invitePath);
    expect(sent.find(message => message.to.email === 'new-staff@example.test')?.text).toContain(staff.body.invitePath);

    const revoked = await invite('/api/staff/invitations', { email: 'other-coach@example.test' });
    await request(app).delete(`/api/staff/invitations/${revoked.body.invitation.id}`).set('Cookie', f.cookie).send({}).expect(200);
    expect(await send()).toHaveLength(0);
    // A club cannot use Courtly to write to one address without end.
    for (const queued of [true, true, false]) {
      expect((await invite('/api/staff/invitations', { email: 'other-coach@example.test' })).body.emailQueued).toBe(queued);
    }
  });

  it('queues nothing at all while email is disabled', async () => {
    config.email.enabled = false;
    const student = await verifiedStudent();
    const { bookings } = await assign(student.id);
    await request(app).post(`/api/bookings/${bookings[0]!.id}/accept`).set('Cookie', f.coachCookie).send({}).expect(200);
    await sendDueSessionReminders({ now: f.starts.minus({ hours: 20 }).toJSDate(), businessIds: [f.business.id] });
    await request(app).patch(`/api/bookings/${bookings[0]!.id}`).set('Cookie', f.cookie).send({ status: 'CANCELLED' }).expect(200);
    const invited = await request(app).post('/api/staff/invitations').set('Cookie', f.cookie)
      .send({ email: 'new-coach@example.test' }).expect(201);
    expect(invited.body).toMatchObject({ emailQueued: false, invitePath: expect.stringContaining('/signup?next=') });
    expect(await deliveries()).toHaveLength(0);
  });
});
