import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarSecretAad, decryptCalendarSecret, encryptCalendarSecret } from '../src/calendar-crypto.js';
import {
  disconnectCalendarConnection,
  processCalendarDisconnects,
  processCalendarSyncJobs,
  processOrphanCalendarProjections,
  queueCalendarBookingsForUser,
  refreshDueCalendarBusyIntervals,
} from '../src/calendar-sync.js';
import { config } from '../src/config.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { clubHour, coachingTarget, newPerson, retryKey, storedRequest } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';

type EventPayload = {
  id: string;
  extendedProperties?: { private?: { courtlyBookingId?: string; courtlyRevision?: string } };
  [key: string]: unknown;
};

type ProviderCall = {
  method: string;
  url: URL;
  accessToken: string | null;
  formToken: string | null;
  refreshToken: string | null;
  eventId: string | null;
  body: EventPayload | null;
};

type WriteGate = {
  bookingId: string;
  used: boolean;
  reached: () => void;
  released: Promise<void>;
  release: () => void;
};

type RefreshGate = {
  used: boolean;
  reached: () => void;
  released: Promise<void>;
  release: () => void;
  accessToken: string;
  refreshToken: string;
};

const eventsPath = '/calendar/v3/calendars/primary/events';
const originalCalendarConfig = {
  ...config.googleCalendar,
  keys: new Map(config.googleCalendar.keys),
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function bookingIdFrom(body: EventPayload | null) {
  return body?.extendedProperties?.private?.courtlyBookingId;
}

function mockGoogleCalendar() {
  const events = new Map<string, { accessToken: string | null; body: EventPayload }>();
  const calls: ProviderCall[] = [];
  const gates: WriteGate[] = [];
  const refreshGates: RefreshGate[] = [];

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init = {}) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const method = (init.method ?? 'GET').toUpperCase();
    const accessToken = new Headers(init.headers).get('Authorization')?.replace(/^Bearer /, '') ?? null;
    const formToken = init.body instanceof URLSearchParams ? init.body.get('token') : null;
    const refreshToken = init.body instanceof URLSearchParams ? init.body.get('refresh_token') : null;
    const body = typeof init.body === 'string' ? JSON.parse(init.body) as EventPayload : null;
    const eventId = url.pathname.startsWith(`${eventsPath}/`)
      ? decodeURIComponent(url.pathname.slice(eventsPath.length + 1))
      : body?.id ?? null;
    calls.push({ method, url, accessToken, formToken, refreshToken, eventId, body });

    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token' && method === 'POST') {
      const gate = refreshGates.find(candidate => !candidate.used);
      if (!gate) return jsonResponse({ error: 'unexpected_refresh' }, 500);
      gate.used = true;
      gate.reached();
      await gate.released;
      return jsonResponse({
        access_token: gate.accessToken, refresh_token: gate.refreshToken, expires_in: 3_600,
      });
    }

    if (url.origin === 'https://www.googleapis.com'
      && (method === 'POST' || method === 'PUT')
      && (url.pathname === eventsPath || url.pathname.startsWith(`${eventsPath}/`))
      && body && eventId) {
      const gate = gates.find(candidate => !candidate.used && candidate.bookingId === bookingIdFrom(body));
      if (gate) {
        gate.used = true;
        gate.reached();
        await gate.released;
      }
      if (method === 'POST' && events.has(eventId)) {
        return jsonResponse({ error: { status: 'ALREADY_EXISTS' } }, 409);
      }
      if (method === 'PUT' && !events.has(eventId)) {
        return jsonResponse({ error: { status: 'NOT_FOUND' } }, 404);
      }
      events.set(eventId, { accessToken, body });
      return jsonResponse({ etag: `etag-${body.extendedProperties?.private?.courtlyRevision ?? 'unknown'}` });
    }

    if (url.origin === 'https://www.googleapis.com'
      && method === 'DELETE' && url.pathname.startsWith(`${eventsPath}/`) && eventId) {
      events.delete(eventId);
      return new Response(null, { status: 204 });
    }

    if (url.origin === 'https://www.googleapis.com'
      && method === 'GET' && url.pathname === eventsPath) {
      return jsonResponse({
        timeZone: 'Asia/Singapore',
        items: [{
          start: { dateTime: new Date(Date.now() + 60_000).toISOString() },
          end: { dateTime: new Date(Date.now() + 120_000).toISOString() },
        }],
      });
    }

    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/revoke' && method === 'POST') {
      return new Response(null, { status: 200 });
    }

    return jsonResponse({ error: { message: `Unexpected test request: ${method} ${url.toString()}` } }, 500);
  });

  function pauseNextWrite(bookingId: string) {
    let markReached!: () => void;
    let release!: () => void;
    const reached = new Promise<void>(resolve => { markReached = resolve; });
    const released = new Promise<void>(resolve => { release = resolve; });
    gates.push({ bookingId, used: false, reached: markReached, released, release });
    return { reached, release };
  }

  function pauseNextRefresh(accessToken: string, refreshToken: string) {
    let markReached!: () => void;
    let release!: () => void;
    const reached = new Promise<void>(resolve => { markReached = resolve; });
    const released = new Promise<void>(resolve => { release = resolve; });
    refreshGates.push({
      used: false, reached: markReached, released, release, accessToken, refreshToken,
    });
    return { reached, release };
  }

  return {
    calls,
    events,
    pauseNextWrite,
    pauseNextRefresh,
    releaseAll: () => {
      gates.forEach(gate => gate.release());
      refreshGates.forEach(gate => gate.release());
    },
    writesFor: (bookingId: string) => calls.filter(call =>
      (call.method === 'POST' || call.method === 'PUT') && bookingIdFrom(call.body) === bookingId),
  };
}

type FakeGoogle = ReturnType<typeof mockGoogleCalendar>;

describe.sequential('Calendar projection worker', () => {
  let sample: SampleClub;
  let google: FakeGoogle;
  let day = 0;

  /** Book a 1-1, which is confirmed at once. `request` stores one asked for before
   * 2026-12-08 instead, which waits for the coach to accept it. */
  async function coachingBooking(user: { id: string; email: string }, options: { request?: boolean } = {}) {
    day += 1;
    await prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId: user.id }, { amount: 8000, source: 'ADMIN', label: 'Test', expiresAt: null }));
    const at = clubHour(sample, 5 + day, 10).at;
    if (options.request) return (await storedRequest(sample, user.id, at)).bookingId;
    const { body } = await (await signIn(user)).post(`/api/clubs/${sample.club.slug}/bookings`)
      .send({ target: coachingTarget(sample, at), method: 'CREDITS', expectedPrice: 8000, idempotencyKey: retryKey(), agreed: true }).expect(201);
    return (await prisma.place.findUniqueOrThrow({ where: { id: body.placeId } })).bookingId;
  }
  async function accept(bookingId: string) {
    const place = await prisma.place.findFirstOrThrow({ where: { bookingId } });
    await (await signIn(sample.coach)).post(`/api/clubs/${sample.club.slug}/manage/places/${place.id}/accept`).send({}).expect(200);
  }
  const cancelBooking = async (bookingId: string) => (await signIn(sample.owner))
    .post(`/api/clubs/${sample.club.slug}/manage/bookings/${bookingId}/cancel`).send({ reason: '', series: false }).expect(200);
  const revisionOf = async (bookingId: string) => (await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } })).calendarRevision;

  beforeEach(async () => {
    Object.assign(config.googleCalendar, {
      enabled: true,
      clientId: 'worker-client-id',
      clientSecret: 'worker-client-secret',
      redirectUri: 'http://localhost:3000/api/calendar/google/callback',
      activeKeyId: 'worker-test',
      keys: new Map([['worker-test', Buffer.alloc(32, 17)]]),
      requestTimeoutMs: 10_000,
      workerIntervalMs: 30_000,
      busyRefreshMinutes: 10,
      busyCacheMinutes: 30,
    });
    // The outbox is shared, so work left by another file would be counted here.
    await prisma.calendarSyncJob.deleteMany();
    sample = await prisma.$transaction(tx => createSampleClub(tx));
    google = mockGoogleCalendar();
  });

  afterEach(async () => {
    google?.releaseAll();
    vi.restoreAllMocks();
    await prisma.calendarEventProjection.deleteMany();
    await prisma.calendarConnection.deleteMany();
    Object.assign(config.googleCalendar, originalCalendarConfig);
  });

  afterAll(async () => {
    Object.assign(config.googleCalendar, originalCalendarConfig);
    await prisma.$disconnect();
  });

  async function connection(userId: string, label: string) {
    const id = `calendar-worker-${randomUUID()}`;
    const accessToken = `${label}-access-${randomUUID()}`;
    const refreshToken = `${label}-refresh-${randomUUID()}`;
    const created = await prisma.calendarConnection.create({
      data: {
        id, userId, providerAccountId: `${label}-${randomUUID()}`,
        providerEmail: `${label}-${randomUUID()}@example.test`, calendarTimeZone: 'Asia/Singapore',
        accessTokenCiphertext: encryptCalendarSecret(
          accessToken, calendarSecretAad('connection', id, 'access-token'),
        ),
        refreshTokenCiphertext: encryptCalendarSecret(
          refreshToken, calendarSecretAad('connection', id, 'refresh-token'),
        ),
        accessTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60_000),
        syncEnabled: true, busyCheckEnabled: false,
        busyRefreshAfter: new Date(Date.now() + 24 * 60 * 60_000),
      },
    });
    return { connection: created, accessToken, refreshToken };
  }

  async function confirmedBooking() {
    const player = await newPerson('Calendar Player');
    const coach = await connection(sample.coach.id, 'coach');
    const learner = await connection(player.id, 'player');
    return { player, coach, learner, bookingId: await coachingBooking(player) };
  }

  it('materializes the coalesced revision for coach and player, then updates without duplicates', async () => {
    const { player, coach, learner, bookingId } = await confirmedBooking();
    const initialJob = await prisma.calendarSyncJob.findUniqueOrThrow({ where: { bookingId } });
    const first = await revisionOf(bookingId);

    expect(await queueCalendarBookingsForUser(sample.coach.id)).toBe(1);
    expect(await queueCalendarBookingsForUser(player.id)).toBe(1);
    expect(await revisionOf(bookingId)).toBe(first + 2);
    expect(await prisma.calendarSyncJob.findUniqueOrThrow({ where: { bookingId } }))
      .toMatchObject({ id: initialJob.id, requestedRevision: first + 2, attempts: 0 });
    expect(await prisma.calendarSyncJob.count({ where: { bookingId } })).toBe(1);

    await processCalendarSyncJobs();
    const firstProjections = await prisma.calendarEventProjection.findMany({
      where: { bookingId }, include: { connection: { select: { userId: true } } },
      orderBy: { connectionId: 'asc' },
    });
    expect(firstProjections).toHaveLength(2);
    expect(new Set(firstProjections.map(projection => projection.connection.userId))).toEqual(
      new Set([sample.coach.id, player.id]),
    );
    expect(firstProjections.every(projection => projection.syncedRevision === first + 2)).toBe(true);
    expect(google.writesFor(bookingId).map(call => call.method)).toEqual(['POST', 'POST']);
    // The other person is never named in someone's calendar.
    expect(google.writesFor(bookingId)[0]!.body).toMatchObject({ summary: '1-1 coaching at Bukit Merah Table Tennis' });
    expect(JSON.stringify(google.writesFor(bookingId).map(call => call.body))).not.toMatch(/Calendar Player|Chen Coach/);
    expect(new Set(google.writesFor(bookingId).map(call => call.accessToken))).toEqual(
      new Set([coach.accessToken, learner.accessToken]),
    );
    expect(await prisma.calendarSyncJob.findUnique({ where: { bookingId } })).toBeNull();

    await queueCalendarBookingsForUser(player.id);
    await processCalendarSyncJobs();
    const updatedProjections = await prisma.calendarEventProjection.findMany({
      where: { bookingId }, include: { connection: { select: { userId: true } } },
      orderBy: { connectionId: 'asc' },
    });
    expect(updatedProjections.map(projection => ({
      id: projection.id, eventId: projection.providerEventId, userId: projection.connection.userId,
    }))).toEqual(firstProjections.map(projection => ({
      id: projection.id, eventId: projection.providerEventId, userId: projection.connection.userId,
    })));
    expect(updatedProjections.every(projection => projection.syncedRevision === first + 3)).toBe(true);
    expect(google.writesFor(bookingId).map(call => call.method)).toEqual(['POST', 'POST', 'PUT', 'PUT']);
    expect([...google.events.values()].filter(event => bookingIdFrom(event.body) === bookingId)).toHaveLength(2);
  });

  it('gives back what a run claimed but had no time for, so the next run takes it at once', async () => {
    const { bookingId, coach } = await confirmedBooking();
    await prisma.calendarConnection.update({ where: { id: coach.connection.id }, data: { busyCheckEnabled: true, busyRefreshAfter: new Date(Date.now() - 60_000) } });
    const over = Date.now() - 1;
    await processCalendarSyncJobs(over);
    await refreshDueCalendarBusyIntervals(over);
    // Nothing was sent to Google, and nothing waits a minute on a lease nobody is using.
    expect(google.calls).toEqual([]);
    expect(await prisma.calendarSyncJob.findUniqueOrThrow({ where: { bookingId } })).toMatchObject({ leasedUntil: null, leaseToken: null, attempts: 0 });
    expect(await prisma.calendarConnection.findUniqueOrThrow({ where: { id: coach.connection.id } })).toMatchObject({ busyRefreshLeaseUntil: null, busyRefreshLeaseToken: null });
    expect(await refreshDueCalendarBusyIntervals(over)).toBe(1);
    expect(await processCalendarSyncJobs()).toBe(1);
    expect(await prisma.calendarEventProjection.count({ where: { bookingId } })).toBe(2);
  });

  it('does not project a stored request and creates both events once the coach accepts', async () => {
    const player = await newPerson('Pending Calendar Player');
    await connection(sample.coach.id, 'pending-coach');
    await connection(player.id, 'pending-player');
    const bookingId = await coachingBooking(player, { request: true });

    await processCalendarSyncJobs();
    expect(google.writesFor(bookingId)).toHaveLength(0);
    expect(await prisma.calendarEventProjection.count({ where: { bookingId } })).toBe(0);

    await accept(bookingId);
    expect(await prisma.calendarSyncJob.findUniqueOrThrow({ where: { bookingId } }))
      .toMatchObject({ requestedRevision: await revisionOf(bookingId) });
    await processCalendarSyncJobs();

    expect(await prisma.calendarEventProjection.count({ where: { bookingId } })).toBe(2);
    expect(google.writesFor(bookingId).map(call => call.method)).toEqual(['POST', 'POST']);
  });

  it('deletes remote copies and local projections when a confirmed lesson is cancelled', async () => {
    const { bookingId } = await confirmedBooking();
    await processCalendarSyncJobs();
    const projected = await prisma.calendarEventProjection.findMany({ where: { bookingId } });
    expect(projected).toHaveLength(2);

    await cancelBooking(bookingId);
    await processCalendarSyncJobs();

    expect(await prisma.calendarEventProjection.count({ where: { bookingId } })).toBe(0);
    expect(await prisma.calendarSyncJob.findUnique({ where: { bookingId } })).toBeNull();
    expect(projected.every(projection => !google.events.has(projection.providerEventId))).toBe(true);
    const deletedIds = google.calls.filter(call => call.method === 'DELETE').map(call => call.eventId);
    expect(new Set(deletedIds)).toEqual(new Set(projected.map(projection => projection.providerEventId)));
  });

  it('keeps existing historical events and projections once a session has ended', async () => {
    const { bookingId } = await confirmedBooking();
    await processCalendarSyncJobs();
    const projected = await prisma.calendarEventProjection.findMany({ where: { bookingId } });
    const callsBeforeCompletion = google.calls.length;

    await prisma.booking.update({
      where: { id: bookingId },
      data: {
        startAt: new Date(Date.now() - 2 * 60 * 60_000),
        endAt: new Date(Date.now() - 60 * 60_000),
      },
    });
    expect(await queueCalendarBookingsForUser(sample.coach.id)).toBe(1);
    await processCalendarSyncJobs();

    const retained = await prisma.calendarEventProjection.findMany({ where: { bookingId } });
    expect(retained.map(projection => ({
      id: projection.id, eventId: projection.providerEventId, revision: projection.syncedRevision,
    }))).toEqual(projected.map(projection => ({
      id: projection.id, eventId: projection.providerEventId, revision: projection.syncedRevision,
    })));
    expect(retained.every(projection => google.events.has(projection.providerEventId))).toBe(true);
    expect(google.calls).toHaveLength(callsBeforeCompletion);
  });

  it('retains a cancelled projection while reauthentication is required', async () => {
    const { coach, bookingId } = await confirmedBooking();
    await processCalendarSyncJobs();
    const coachProjection = await prisma.calendarEventProjection.findUniqueOrThrow({
      where: { connectionId_bookingId: { connectionId: coach.connection.id, bookingId } },
    });
    await prisma.calendarConnection.update({
      where: { id: coach.connection.id }, data: { status: 'REAUTH_REQUIRED' },
    });

    await cancelBooking(bookingId);
    await processCalendarSyncJobs();

    expect(await prisma.calendarEventProjection.findUnique({ where: { id: coachProjection.id } }))
      .toMatchObject({ providerEventId: coachProjection.providerEventId });
    expect(google.events.has(coachProjection.providerEventId)).toBe(true);
    expect(await prisma.calendarEventProjection.count({ where: { bookingId } })).toBe(1);
    expect(await prisma.calendarSyncJob.findUnique({ where: { bookingId } })).toBeNull();
  });

  it('preserves a newer revision queued while an older leased revision is writing', async () => {
    const player = await newPerson('Concurrent Calendar Player');
    await connection(player.id, 'concurrent-player');
    const bookingId = await coachingBooking(player);
    const first = await revisionOf(bookingId);
    const gate = google.pauseNextWrite(bookingId);
    const firstWorker = processCalendarSyncJobs();

    await gate.reached;
    try {
      await queueCalendarBookingsForUser(player.id);
      const leasedNewRevision = await prisma.calendarSyncJob.findUniqueOrThrow({ where: { bookingId } });
      expect(leasedNewRevision).toMatchObject({ requestedRevision: first + 1, attempts: 0 });
      expect(leasedNewRevision.leaseToken).not.toBeNull();
      expect(leasedNewRevision.leasedUntil).not.toBeNull();
    } finally {
      gate.release();
    }
    await firstWorker;

    expect(await prisma.calendarEventProjection.findFirstOrThrow({ where: { bookingId } }))
      .toMatchObject({ syncedRevision: first });
    expect(await prisma.calendarSyncJob.findUniqueOrThrow({ where: { bookingId } }))
      .toMatchObject({ requestedRevision: first + 1, attempts: 0, leaseToken: null, leasedUntil: null });

    await processCalendarSyncJobs();
    expect(await prisma.calendarEventProjection.findFirstOrThrow({ where: { bookingId } }))
      .toMatchObject({ syncedRevision: first + 1 });
    expect(await prisma.calendarSyncJob.findUnique({ where: { bookingId } })).toBeNull();
    expect(google.writesFor(bookingId).map(call => call.method)).toEqual(['POST', 'PUT']);
  }, 20_000);

  it('serializes concurrent refreshes and preserves the rotated refresh token', async () => {
    const player = await newPerson('Rotating Calendar Player');
    const learner = await connection(player.id, 'rotating-player');
    await prisma.calendarConnection.update({
      where: { id: learner.connection.id },
      data: { accessTokenExpiresAt: new Date(Date.now() - 60_000) },
    });
    const firstBookingId = await coachingBooking(player);
    const rotatedAccessToken = `rotated-access-${randomUUID()}`;
    const rotatedRefreshToken = `rotated-refresh-${randomUUID()}`;
    const gate = google.pauseNextRefresh(rotatedAccessToken, rotatedRefreshToken);
    const firstWorker = processCalendarSyncJobs();

    await gate.reached;
    try {
      const secondBookingId = await coachingBooking(player);
      const secondWorker = processCalendarSyncJobs();
      await expect.poll(async () => (await prisma.calendarSyncJob.findUnique({
        where: { bookingId: secondBookingId }, select: { leaseToken: true },
      }))?.leaseToken).toEqual(expect.any(String));
      expect(google.calls.filter(call => call.url.pathname === '/token')).toHaveLength(1);
      gate.release();
      await Promise.all([firstWorker, secondWorker]);

      const persisted = await prisma.calendarConnection.findUniqueOrThrow({
        where: { id: learner.connection.id },
      });
      expect(decryptCalendarSecret(
        persisted.refreshTokenCiphertext!,
        calendarSecretAad('connection', persisted.id, 'refresh-token'),
      )).toBe(rotatedRefreshToken);
      expect(google.calls.filter(call => call.url.pathname === '/token')).toHaveLength(1);
      expect(google.calls.filter(call => call.url.pathname === '/token').map(call => call.refreshToken))
        .toEqual([learner.refreshToken]);
      expect(new Set([
        ...google.writesFor(firstBookingId), ...google.writesFor(secondBookingId),
      ].map(call => call.accessToken))).toEqual(new Set([rotatedAccessToken]));
    } finally {
      gate.release();
    }
  }, 20_000);

  it('persists a rotated token during disconnect and revokes that generation', async () => {
    const player = await newPerson('Disconnecting Refresh Player');
    const learner = await connection(player.id, 'disconnecting-refresh');
    await prisma.calendarConnection.update({
      where: { id: learner.connection.id },
      data: {
        accessTokenExpiresAt: new Date(Date.now() - 60_000),
        busyCheckEnabled: true, busyRefreshAfter: new Date(Date.now() - 60_000),
      },
    });
    const rotatedAccessToken = `disconnect-access-${randomUUID()}`;
    const rotatedRefreshToken = `disconnect-refresh-${randomUUID()}`;
    const gate = google.pauseNextRefresh(rotatedAccessToken, rotatedRefreshToken);
    const busyWorker = refreshDueCalendarBusyIntervals();

    await gate.reached;
    try {
      await disconnectCalendarConnection(player.id);
      const leasedDisconnect = await prisma.calendarConnection.findUniqueOrThrow({
        where: { id: learner.connection.id },
      });
      expect(leasedDisconnect).toMatchObject({
        status: 'DISCONNECTING', busyRefreshLeaseToken: expect.any(String),
      });
      expect(leasedDisconnect.busyRefreshLeaseUntil!.getTime()).toBeGreaterThan(Date.now());
      gate.release();
      await busyWorker;

      const disconnecting = await prisma.calendarConnection.findUniqueOrThrow({
        where: { id: learner.connection.id },
      });
      expect(disconnecting).toMatchObject({
        status: 'DISCONNECTING', busyCheckEnabled: false,
        busyRefreshLeaseUntil: null, busyRefreshLeaseToken: null,
      });
      expect(decryptCalendarSecret(
        disconnecting.refreshTokenCiphertext!,
        calendarSecretAad('connection', disconnecting.id, 'refresh-token'),
      )).toBe(rotatedRefreshToken);
      expect(await prisma.calendarBusyInterval.count({
        where: { connectionId: learner.connection.id },
      })).toBe(0);

      expect(await processCalendarDisconnects()).toBe(1);
      expect(await prisma.calendarConnection.findUnique({ where: { id: learner.connection.id } })).toBeNull();
      expect(google.calls.filter(call => call.url.pathname === '/revoke').map(call => call.formToken))
        .toEqual([rotatedRefreshToken]);
    } finally {
      gate.release();
    }
  }, 20_000);

  it('deletes projected events before revoking and removing a disconnected connection', async () => {
    const { player, learner, bookingId } = await confirmedBooking();
    await processCalendarSyncJobs();
    const playerProjection = await prisma.calendarEventProjection.findUniqueOrThrow({
      where: { connectionId_bookingId: { connectionId: learner.connection.id, bookingId } },
    });

    expect(await disconnectCalendarConnection(player.id)).toMatchObject({
      id: learner.connection.id, status: 'DISCONNECTING', syncEnabled: false, busyCheckEnabled: false,
    });
    await processCalendarSyncJobs();
    await processCalendarDisconnects();

    expect(await prisma.calendarConnection.findUnique({ where: { id: learner.connection.id } })).toBeNull();
    expect(await prisma.calendarEventProjection.findUnique({ where: { id: playerProjection.id } })).toBeNull();
    expect(google.events.has(playerProjection.providerEventId)).toBe(false);
    const revocations = google.calls.filter(call =>
      call.url.origin === 'https://oauth2.googleapis.com' && call.url.pathname === '/revoke');
    expect(revocations).toHaveLength(1);
    expect(revocations[0]!.formToken).toBe(learner.refreshToken);
  });

  it('completes explicit local cleanup when a disconnect token can no longer be decrypted', async () => {
    const { player, learner, bookingId } = await confirmedBooking();
    await processCalendarSyncJobs();
    await disconnectCalendarConnection(player.id);
    await prisma.calendarConnection.update({
      where: { id: learner.connection.id },
      data: { accessTokenCiphertext: 'v1.removed-key.invalid.invalid.invalid', refreshTokenCiphertext: null },
    });
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await processCalendarSyncJobs();
    expect(await prisma.calendarEventProjection.count({
      where: { connectionId: learner.connection.id, bookingId },
    })).toBe(0);
    await processCalendarDisconnects();

    expect(await prisma.calendarConnection.findUnique({ where: { id: learner.connection.id } })).toBeNull();
    expect(warning).toHaveBeenCalled();
  });

  it('uses an orphan projection to delete a remote event after its booking is removed', async () => {
    await connection(sample.coach.id, 'orphan-coach');
    const { at } = clubHour(sample, 5, 10);
    const { id: bookingId } = await prisma.booking.create({ data: {
      businessId: sample.club.id, outletId: sample.outlet.id, kind: 'CLASS', classTypeId: sample.classType.id, capacity: 4,
      coachMemberId: sample.coachMember.id, coachUserId: sample.coach.id, startAt: at, endAt: new Date(Date.parse(at) + 7_200_000),
    } });
    expect(await queueCalendarBookingsForUser(sample.coach.id)).toBe(1);
    await processCalendarSyncJobs();
    const projection = await prisma.calendarEventProjection.findFirstOrThrow({ where: { bookingId } });
    expect(google.events.has(projection.providerEventId)).toBe(true);

    await prisma.booking.delete({ where: { id: bookingId } });
    expect(await prisma.calendarEventProjection.findUniqueOrThrow({ where: { id: projection.id } }))
      .toMatchObject({ bookingId: null });

    await processOrphanCalendarProjections();
    expect(await prisma.calendarEventProjection.findUnique({ where: { id: projection.id } })).toBeNull();
    expect(google.events.has(projection.providerEventId)).toBe(false);
    expect(google.calls.some(call => call.method === 'DELETE' && call.eventId === projection.providerEventId))
      .toBe(true);
  });
});
