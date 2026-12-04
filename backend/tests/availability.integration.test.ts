import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The application client emits no query events, so this file swaps in one that
// does. Everything under test still goes through the real routes and database.
const statements = vi.hoisted(() => [] as string[]);
vi.mock('../src/db.js', async importOriginal => {
  const original = await importOriginal<typeof import('../src/db.js')>();
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }], transactionOptions: { timeout: 30_000 } });
  prisma.$on('query', event => { statements.push(event.query); });
  return { ...original, prisma };
});

import { app } from '../src/app.js';
import { config } from '../src/config.js';
import { availabilityEvaluator, evaluateSlot, GROUP_FULL_REASON, schedulingContext, schedulingContexts, type SchedulingContext } from '../src/scheduling.js';
import {
  TestTenants, createAccount, createSession, createStudent, prisma, verifyTestDatabase, type Fixture,
} from './fixtures.js';

beforeAll(verifyTestDatabase, 15_000);
afterAll(async () => { await prisma.$disconnect(); });

const ZONE = 'Asia/Singapore';
const hour = 3_600_000;

describe.sequential('Batched availability', () => {
  let tenants: TestTenants;
  let f: Fixture;
  const calendarEnabled = config.googleCalendar.enabled;

  beforeEach(async () => {
    config.googleCalendar.enabled = true;
    tenants = new TestTenants();
    f = await tenants.fixture();
  });
  afterEach(async () => {
    config.googleCalendar.enabled = calendarEnabled;
    await tenants.cleanup();
  });

  type Venue = { id: string };
  async function addService(at: Fixture, location: Venue, data: { type?: string; capacity?: number; noticeHours?: number; bufferMinutes?: number; duration?: number } = {}) {
    return prisma.service.create({ data: {
      businessId: at.business.id, name: `Class ${randomUUID()}`, type: 'PRIVATE', capacity: 1, noticeHours: 0, bufferMinutes: 0,
      category: `Sport ${at.business.id.slice(-8)}`, ...data,
      locations: { create: {
        locationId: location.id, price: 8_000, duration: data.duration ?? 60,
        instructors: { create: { instructorId: at.instructor.id } },
      } },
    } });
  }
  async function addVenue(at: Fixture, travelMinutes: number, unitNames: string[] = []) {
    const location = await prisma.location.create({ data: {
      businessId: at.business.id, name: `Venue ${randomUUID()}`, travelMinutes, classUnitSchedulingEnabled: unitNames.length > 0,
      venueUnits: { create: unitNames.map(name => ({ name })) },
    }, include: { venueUnits: { orderBy: { name: 'asc' } } } });
    await setHours(at, location, '00:00', '24:00');
    return location;
  }
  async function setHours(at: Fixture, location: Venue, startTime: string, endTime: string) {
    await prisma.availability.deleteMany({ where: { businessId: at.business.id, locationId: location.id } });
    await prisma.availability.createMany({ data: Array.from({ length: 7 }, (_, dayOfWeek) => ({
      businessId: at.business.id, instructorId: at.instructor.id, locationId: location.id, dayOfWeek, startTime, endTime,
    })) });
  }
  async function book(
    at: Fixture, service: { id: string; type: string; capacity: number }, location: Venue, startAt: DateTime,
    data: { minutes?: number; status?: string; bufferMinutes?: number; students?: string[]; instructorId?: string; price?: number; unit?: { id: string; name: string } } = {},
  ) {
    const minutes = data.minutes ?? 60;
    const endAt = startAt.plus({ minutes }).toJSDate();
    return prisma.booking.create({ data: {
      businessId: at.business.id, serviceId: service.id, instructorId: data.instructorId ?? at.instructor.id, locationId: location.id,
      startAt: startAt.toJSDate(), endAt, duration: minutes, bufferMinutes: data.bufferMinutes ?? 0,
      status: data.status ?? 'CONFIRMED', type: service.type, capacity: service.capacity, price: data.price ?? 8_000,
      paymentRoute: 'CLUB', coachAcceptance: 'NOT_REQUIRED', createdByRole: 'CLUB', venueRequirement: data.unit ? 'UNIT' : 'NONE',
      participants: { create: (data.students ?? []).map(studentId => ({ studentId, price: 8_000 })) },
      ...(data.unit ? { venueUnitAllocations: { create: {
        locationId: location.id, unitId: data.unit.id, unitName: data.unit.name, startAt: startAt.toJSDate(), endAt, source: 'BOOKING',
      } } } : {}),
    } });
  }
  async function busy(userId: string, intervals: Array<[DateTime, number, number?]>) {
    await prisma.calendarConnection.create({ data: {
      userId, providerAccountId: randomUUID(), providerEmail: `${randomUUID()}@example.test`,
      accessTokenCiphertext: 'encrypted-for-test', accessTokenExpiresAt: new Date(Date.now() + hour), busyCheckEnabled: true,
      busyIntervals: { create: intervals.map(([startAt, minutes, freshMs = hour]) => ({
        startAt: startAt.toJSDate(), endAt: startAt.plus({ minutes }).toJSDate(), expiresAt: new Date(Date.now() + freshMs),
      })) },
    } });
  }

  it('gives exactly the answer evaluateSlot gives for every slot', async () => {
    const day = DateTime.now().setZone(ZONE).startOf('day').plus({ days: 2 });
    const at = (offset: number, time: string) => day.plus({ days: offset, ...Object.fromEntries(
      time.split(':').map((part, index) => [index ? 'minutes' : 'hours', Number(part)]),
    ) });
    // One coach, portable across two clubs.
    const g = await tenants.fixture();
    await prisma.membership.update({ where: { id: g.coachMembership.id }, data: { userId: f.coachUser.id } });
    const [near, far, courts] = [await addVenue(f, 20), await addVenue(f, 90), await addVenue(f, 10, ['Court 1', 'Court 2'])];
    await prisma.venueUnit.create({ data: { businessId: f.business.id, locationId: courts.id, name: 'Court 0', active: false } });
    await setHours(f, far, '07:00', '22:30');
    const lesson = await addService(f, near, { bufferMinutes: 15 });
    const short = await addService(f, far, { noticeHours: 60, duration: 45 });
    const group = await addService(f, near, { type: 'GROUP', capacity: 3 });
    const courtLesson = await addService(f, courts);
    const courtGroup = await addService(f, courts, { type: 'GROUP', capacity: 2 });
    const elsewhere = await addService(g, g.location);
    const otherCoach = await prisma.instructor.create({ data: { businessId: f.business.id, name: 'Other Coach', initials: 'OC' } });

    const learner = await createAccount(f);
    const learnerHere = await createStudent(f, { userId: learner.id, name: learner.name, email: learner.email });
    const learnerThere = await createStudent(g, { userId: learner.id, name: learner.name, email: learner.email });
    const [a, b, c] = [await createStudent(f), await createStudent(f), await createStudent(f)];

    await prisma.availabilityException.create({ data: { businessId: f.business.id, instructorId: f.instructor.id, date: at(1, '0').toISODate()!, reason: 'Away' } });

    // Travel and buffers, including across local midnight into the next day.
    await book(f, lesson, near, at(0, '09:00'), { bufferMinutes: 30 });
    await book(f, short, far, at(0, '13:15'), { minutes: 45 });
    await book(f, lesson, near, at(0, '16:00'), { status: 'CANCELLED' });
    await book(f, lesson, near, at(0, '17:00'), { status: 'PENDING' });
    await book(g, elsewhere, g.location, at(0, '23:30'), { minutes: 90 });
    await book(g, elsewhere, g.location, at(2, '23:00'));
    await book(f, short, far, at(-1, '23:15'), { minutes: 45 });
    // Groups: joinable, held by live offers, expired offers, full, odd lengths.
    await book(f, group, near, at(2, '08:00'), { students: [a.id] });
    const held = await book(f, group, near, at(2, '10:00'), { students: [a.id] });
    const full = await book(f, group, near, at(2, '12:00'), { students: [a.id, b.id] });
    const released = await book(f, group, near, at(2, '14:00'), { students: [a.id, b.id, c.id] });
    await prisma.participant.updateMany({ where: { bookingId: released.id, studentId: c.id }, data: { cancelledAt: new Date() } });
    const offer = (bookingId: string, studentId: string, ms: number) => ({
      businessId: f.business.id, bookingId, studentId, status: 'OFFERED', offeredAt: new Date(Date.now() - 2 * hour), offerExpiresAt: new Date(Date.now() + ms),
    });
    await prisma.waitlistEntry.createMany({ data: [
      offer(held.id, b.id, hour), offer(full.id, c.id, hour), offer(released.id, learnerHere.id, -hour),
      { businessId: f.business.id, bookingId: held.id, studentId: c.id, status: 'WAITING' },
    ] });
    await book(f, group, near, at(2, '16:00'), { minutes: 90, students: [a.id] });
    await book(f, group, near, at(2, '18:30'), { students: [learnerHere.id] });
    // Units: both courts taken 11:00-12:00, one at a time either side.
    const [one, two] = courts.venueUnits;
    await book(f, courtLesson, courts, at(3, '10:00'), { minutes: 120, unit: one, instructorId: otherCoach.id });
    await book(f, courtLesson, courts, at(3, '11:00'), { minutes: 120, unit: two, instructorId: otherCoach.id });
    await book(f, courtGroup, courts, at(3, '15:00'), { unit: one, students: [a.id] });
    const freed = await book(f, courtLesson, courts, at(3, '11:00'), { status: 'CANCELLED', instructorId: otherCoach.id });
    await prisma.venueUnitAllocation.create({ data: {
      businessId: f.business.id, locationId: courts.id, unitId: one.id, unitName: one.name, bookingId: freed.id, source: 'BOOKING',
      startAt: at(3, '18:00').toJSDate(), endAt: at(3, '20:00').toJSDate(), status: 'RELEASED', releasedAt: new Date(),
    } });
    // Connected calendars, with a stale interval that must not count.
    await busy(f.coachUser.id, [[at(3, '20:00'), 45], [at(3, '07:00'), 60, -1_000]]);
    await busy(learner.id, [[at(3, '21:30'), 30]]);
    // The learner's sessions elsewhere, with a coach this search never asks about.
    const h = await tenants.fixture();
    const learnerElsewhere = await createStudent(h, { userId: learner.id, name: learner.name, email: learner.email });
    await book(h, h.service, h.location, at(3, '05:00'), { students: [learnerElsewhere.id] });
    await book(g, elsewhere, g.location, at(3, '03:00'), { students: [learnerThere.id] });

    const contexts = (await schedulingContexts(prisma, [
      [f, lesson, near], [f, short, far], [f, group, near], [f, courtLesson, courts], [f, courtGroup, courts], [g, elsewhere, g.location],
    ].map(([club, service, location]) => ({
      businessId: (club as Fixture).business.id, instructorId: (club as Fixture).instructor.id,
      serviceId: (service as Venue).id, locationId: (location as Venue).id,
    })))).map(context => {
      if (context instanceof Error) throw context;
      return context;
    });
    // Loading several contexts together must not mix up their rows.
    const inOrder = (ctx: SchedulingContext) => ({ ...ctx, blocks: [...ctx.blocks].sort((x, y) => x.dayOfWeek - y.dayOfWeek) });
    for (const context of contexts) {
      expect(inOrder(context)).toEqual(inOrder(
        await schedulingContext(prisma, context.business.id, context.service.id, context.instructor.id, context.location.id),
      ));
    }

    const starts = Array.from({ length: 4 * 48 + 2 }, (_, index) => day.plus({ minutes: index * 30 }).toJSDate());
    const reasons = new Set<string | undefined>();
    const places = new Set<number>();
    const units = new Set<string | undefined>();
    for (const studentUserIds of [[], [learner.id]]) {
      const evaluate = availabilityEvaluator(prisma, contexts, starts, { studentUserIds });
      for (const ctx of contexts) {
        const batched = [];
        for (const startAt of starts) batched.push(await evaluate(ctx, startAt));
        const authoritative = await prisma.$transaction(async tx => {
          const slots = [];
          for (const startAt of starts) slots.push(await evaluateSlot(tx, ctx, startAt, { studentUserIds }));
          return slots;
        });
        expect(batched).toEqual(authoritative);
        for (const slot of batched) {
          reasons.add(slot.reason); places.add(slot.placesRemaining); units.add(slot.venueUnit?.name);
        }
      }
    }
    // The comparison means nothing unless the fixture reaches every rule.
    expect(reasons).toEqual(new Set([
      undefined, 'At least 60 hours notice is required', 'Coach is unavailable on this date',
      'Outside working hours at this location', 'Existing group has a different duration or is completed',
      'Coach already has a session or preparation buffer', 'Coach is booked elsewhere or needs travel time',
      'Student already has a session at this time', 'Coach has a conflict in their connected calendar',
      'Student has a conflict in their connected calendar', GROUP_FULL_REASON,
      'Every court or resource at this venue is already in use',
    ]));
    expect(places).toEqual(new Set([0, 1, 2, 3]));
    expect(units).toEqual(new Set([undefined, 'Court 1', 'Court 2']));
  }, 120_000);

  it('refuses to judge a slot outside the rows it loaded', async () => {
    const ctx = await schedulingContext(prisma, f.business.id, f.service.id, f.instructor.id, f.location.id);
    const evaluate = availabilityEvaluator(prisma, [ctx], [f.starts.toJSDate()]);
    await expect(evaluate(ctx, f.starts.toJSDate())).resolves.toMatchObject({ available: true });
    await expect(evaluate(ctx, f.starts.plus({ days: 3 }).toJSDate())).rejects.toThrow('outside the loaded availability');
  });

  // Every statement is a round trip and Neon compute time, so a day, a month
  // and a whole search must each cost a fixed handful, not one set per slot.
  describe('query budget', () => {
    async function countStatements(run: () => Promise<request.Response>) {
      statements.length = 0;
      const response = await run();
      // Funnel counters are written after the response; they are not availability.
      const issued = statements.filter(query => !query.includes('"ClubFunnelCounter"'));
      if (process.env.REPORT_QUERY_COUNTS) console.log(`${response.req.path.split('?')[0].replace(/courtly-test-[^/]+/, ':slug')}: ${issued.length}`);
      return { response, issued: issued.length };
    }
    // A venue that manages courts exercises every lookup.
    async function busyDay() {
      const location = await addVenue(f, 20, ['Court 1', 'Court 2']);
      await setHours(f, location, '09:00', '21:00');
      const service = await addService(f, location);
      await busy(f.coachUser.id, [[f.starts.plus({ hours: 4 }), 60]]);
      await book(f, service, location, f.starts);
      await book(f, service, location, f.starts.plus({ hours: 8 }));
      return { service, tuple: { serviceId: service.id, instructorId: f.instructor.id, locationId: location.id } };
    }

    it('answers a full 9am-9pm day in a bounded number of statements', async () => {
      const { tuple } = await busyDay();
      const { response, issued } = await countStatements(() => request(app)
        .get(`/api/public/${f.business.slug}/slots`).query({ ...tuple, date: f.starts.toISODate()! }));
      expect(response.body.slots).toHaveLength(23);
      expect(response.body.slots.filter((slot: { available: boolean }) => !slot.available).length).toBeGreaterThan(4);
      expect(issued).toBeLessThanOrEqual(24);
    });

    it('finds the next times across fully booked weeks in the same number', async () => {
      const { service, tuple } = await busyDay();
      const today = DateTime.now().setZone(ZONE).startOf('day');
      for (let offset = 0; offset < 14; offset++) {
        await book(f, service, { id: tuple.locationId }, today.plus({ days: offset, hours: 8 }), { minutes: 14 * 60 });
      }
      const { response, issued } = await countStatements(() => request(app)
        .get(`/api/public/${f.business.slug}/next-available`).query(tuple));
      expect(response.body.slots).toHaveLength(5);
      expect(response.body.slots[0].startAt).toBe(today.plus({ days: 14, hours: 9 }).toUTC().toISO());
      expect(issued).toBeLessThanOrEqual(24);
    });

    it('searches many combinations in a fixed number, skipping a venue with no active court', async () => {
      const { service } = await busyDay();
      const group = await addService(f, f.location, { type: 'GROUP', capacity: 4 });
      await book(f, group, f.location, f.starts.plus({ hours: 2 }), { price: 1_234 });
      for (let index = 0; index < 8; index++) await addService(f, f.location);
      const unusable = await addVenue(f, 20);
      await prisma.location.update({ where: { id: unusable.id }, data: { classUnitSchedulingEnabled: true } });
      const broken = await addService(f, unusable);
      const { cookie } = await createSession(f, (await createAccount(f)).id);
      const { response, issued } = await countStatements(() => request(app).get('/api/account/sessions/search')
        .set('Cookie', cookie).query({ date: f.starts.toISODate()!, sport: service.category }));
      expect(response.status).toBe(200);
      expect(response.body.results).toHaveLength(40);
      const services = response.body.results.map((result: { service: { id: string } }) => result.service.id);
      expect(services).not.toContain(broken.id);
      expect(response.body.results.find((result: { service: { id: string }; startAt: string }) => result.service.id === group.id
        && result.startAt === f.starts.plus({ hours: 2 }).toUTC().toISO())).toMatchObject({ price: 1_234, placesRemaining: 4 });
      expect(issued).toBeLessThanOrEqual(36);
    });
  });
});
