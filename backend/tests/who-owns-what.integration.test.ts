import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CalendarBooking, CheckoutReview, CreateBookingInput, MyBooking, OrderDetail } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { clubHour, coachingTarget, newPerson, retryKey, tableTarget } from './helpers/bookings.js';
import { reviewedCancellation, reviewedMove } from './helpers/booking-review.js';
import { acceptCards, acceptance, deliver, succeededEvent, useFakeStripe, type FakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/**
 * One signed-in person can never read or change another person's things
 * through the account routes (/api/me/..., /api/clubs/:slug/... for players,
 * privacy, account security, invitations). Someone else's id answers 404 and
 * changes nothing, and nobody sees another player's details (spec §2: the club
 * team sees players; players see only their own).
 */
type Agent = Awaited<ReturnType<typeof signIn>>;
type Person = Awaited<ReturnType<typeof newPerson>>;
let x: SampleClub; let y: SampleClub; let stripe: FakeStripe; let account: string;
let alice: Person; let bob: Person; let a: Agent; let b: Agent; let owner: Agent; let coach: Agent;
/** What Alice made, by id. */
const her = {} as {
  table: MyBooking; guest: MyBooking; lesson: MyBooking; card: MyBooking; seat: MyBooking;
  cardOrder: OrderDetail; paidOrder: OrderDetail; review: CheckoutReview; receiptId: string;
  classId: string; passId: string; notificationId: string; privacyId: string; inviteId: string; sessionId: string;
};
const ALICE_PHONE = '+65 9123 4567';
const STAFF_NOTE = 'Owes the desk a racket';
const CLASS_NOTE = 'Bring the spare balls from the store';

const book = (agent: Agent, input: Partial<CreateBookingInput> & Pick<CreateBookingInput, 'target' | 'expectedPrice'>, slug = x.club.slug) =>
  agent.post(`/api/clubs/${slug}/bookings`).send({ method: 'CREDITS', idempotencyKey: retryKey(), ...input });
const booked = async (...args: Parameters<typeof book>) => {
  const response = await book(...args);
  if (response.status !== 201) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as MyBooking;
};
const manage = (path: string) => `/api/clubs/${x.club.slug}/manage${path}`;
const topUp = (userId: string, at: SampleClub, amount = 50_000) =>
  prisma.$transaction(tx => grantCredits(tx, { businessId: at.club.id, userId }, { amount, source: 'ADMIN', label: 'Test', usableFor: [], expiresAt: null }));
/** Days ahead whose club date is a weekday, for the membership's weekday mornings. */
const weekday = (from: number) => {
  for (let days = from; ; days += 1) if (![0, 6].includes(new Date(clubHour(x, days, 9).date).getUTCDay())) return days;
};

/** Everything of Alice's a stranger might try to change. */
async function aliceWorld() {
  const [places, orders, intents, lots, passes, notices, privacy, sessions, invite, members] = await Promise.all([
    prisma.place.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' }, include: { booking: { select: { startAt: true, endAt: true, status: true, tables: { select: { tableId: true } } } } } }),
    prisma.order.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' } }),
    prisma.paymentIntent.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' }, select: { id: true, status: true, idempotencyKey: true } }),
    prisma.creditLot.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' }, select: { id: true, remaining: true, expiresAt: true } }),
    prisma.pass.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' } }),
    prisma.notification.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' }, select: { id: true, readAt: true } }),
    prisma.privacyRequest.findMany({ where: { subjectUserId: alice.id }, select: { id: true, status: true, cancelledAt: true } }),
    prisma.authSession.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' }, select: { publicId: true } }),
    prisma.clubInvite.findUniqueOrThrow({ where: { id: her.inviteId }, select: { acceptedAt: true, acceptedById: true } }),
    prisma.clubMember.findMany({ where: { userId: { in: [alice.id, bob.id] } }, select: { userId: true, businessId: true } }),
  ]);
  return { places, orders, intents, lots, passes, notices, privacy, sessions, invite, members };
}
/** Alice's name, email, phone, guest and the staff's notes, which nobody else may read. */
const secretsOf = () => [alice.name, alice.email, ALICE_PHONE, 'Little Alice', STAFF_NOTE, CLASS_NOTE];
const expectNoSecrets = (body: unknown) => { const text = JSON.stringify(body); for (const secret of secretsOf()) expect(text).not.toContain(secret); };

beforeAll(async () => {
  stripe = useFakeStripe();
  [x, y] = [await prisma.$transaction(tx => createSampleClub(tx)), await prisma.$transaction(tx => createSampleClub(tx))];
  account = (await acceptCards(x)).providerAccountId;
  await acceptCards(y);
  alice = await prisma.user.update({ where: { id: (await newPerson('Alice Aardvark')).id }, data: { phone: ALICE_PHONE } });
  bob = await newPerson('Bob Bystander');
  await Promise.all([topUp(alice.id, x), topUp(bob.id, x), topUp(bob.id, y)]);
  [a, b, owner, coach] = await Promise.all([signIn(alice), signIn(bob), signIn(x.owner), signIn(x.coach)]);

  her.table = await booked(a, { target: tableTarget(x, clubHour(x, 6, 10).at), expectedPrice: 1200 });
  her.guest = await booked(a, { target: tableTarget(x, clubHour(x, 6, 12).at, 1), expectedPrice: 1200, guest: { name: 'Little Alice', age: 9 } });
  her.lesson = await booked(a, { target: coachingTarget(x, clubHour(x, 7, 10).at), expectedPrice: 8000 });
  her.card = await booked(a, { target: tableTarget(x, clubHour(x, 8, 10).at, 2), expectedPrice: 1200, method: 'CARD' });
  her.cardOrder = (await a.get(`/api/me/orders/${her.card.orderId}`).expect(200)).body;
  her.review = (await a.get(`/api/me/orders/${her.card.orderId}/checkout`).expect(200)).body;

  // A class with a staff note, which Alice and then Bob join.
  const made = await owner.post(manage('/bookings')).send({
    kind: 'CLASS', outletId: x.outlet.id, startAt: clubHour(x, 9, 10).at, tableIds: [x.tables[5]!.id], weeks: 1, notes: CLASS_NOTE, classTypeId: x.classType.id, memberId: x.coachMember.id,
  }).expect(201);
  her.classId = (made.body.bookings as CalendarBooking[])[0]!.id;
  her.seat = await booked(a, { target: { kind: 'CLASS', bookingId: her.classId }, expectedPrice: 7000 });

  // A package paid by card, with its receipt.
  const order = (await a.post(`/api/clubs/${x.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: x.package.id } }).expect(201)).body as OrderDetail;
  const review = (await a.get(`/api/me/orders/${order.id}/checkout`).expect(200)).body;
  const session = (await a.post(`/api/me/orders/${order.id}/checkout`).send({ acceptance: acceptance(review), idempotencyKey: randomUUID() }).expect(201)).body;
  const { providerReference } = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
  stripe.pay(providerReference!);
  await deliver('payment_intent.succeeded', account, succeededEvent(stripe.intents.get(providerReference!)!, session.intentId)).expect(200);
  her.paidOrder = (await a.get(`/api/me/orders/${order.id}`).expect(200)).body;
  her.receiptId = her.paidOrder.receiptId!;

  // The desk sells her a membership and keeps a note about her.
  await owner.post(manage(`/players/${alice.id}/sales`)).send({ item: { kind: 'PASS', passPlanId: x.passPlan.id }, amount: 0, note: '' }).expect(201);
  her.passId = (await prisma.pass.findFirstOrThrow({ where: { userId: alice.id } })).id;
  await owner.patch(manage(`/players/${alice.id}`)).send({ notes: STAFF_NOTE }).expect(200);

  her.notificationId = (await prisma.notification.findFirstOrThrow({ where: { userId: alice.id, readAt: null } })).id;
  her.privacyId = (await a.post('/api/privacy/requests').send({ type: 'ACCESS', details: 'Everything you hold, please.' }).expect(201)).body.request.id;
  await owner.post(manage('/invites')).send({ email: alice.email, isCoach: true, permissions: ['MONEY'] }).expect(201);
  her.inviteId = (await prisma.clubInvite.findFirstOrThrow({ where: { email: alice.email } })).id;
  her.sessionId = (await prisma.authSession.findFirstOrThrow({ where: { userId: alice.id }, orderBy: { createdAt: 'desc' } })).publicId;
});
afterAll(async () => {
  // The operators' privacy list is shared by every test file: leave no open request behind.
  if (her.privacyId) await a.post(`/api/privacy/requests/${her.privacyId}/cancel`).send({}).expect(200);
  await prisma.$disconnect();
});

describe('another person’s things', () => {
  it('cannot be read, cancelled, moved or paid through the account routes, and nothing changes', async () => {
    const before = await aliceWorld();
    const places = [her.table, her.guest, her.lesson, her.card, her.seat];
    for (const place of places) {
      // The revision a stranger cannot read; Alice's own is the strongest attempt.
      const review = await reviewedCancellation(a, place.placeId);
      await b.get(`/api/me/bookings/${place.placeId}`).expect(404);
      await b.post(`/api/me/bookings/${place.placeId}/cancel`).send(review).expect(404);
      await b.post(`/api/me/bookings/${place.placeId}/move`).send(await reviewedMove(a, place.placeId, { startAt: clubHour(x, 20, 15).at, expectedPrice: place.price })).expect(404);
    }
    for (const order of [her.cardOrder, her.paidOrder]) {
      await b.get(`/api/me/orders/${order.id}`).expect(404);
      await b.get(`/api/me/orders/${order.id}/checkout`).expect(404);
      await b.post(`/api/me/orders/${order.id}/checkout`).send({ acceptance: acceptance(her.review), idempotencyKey: randomUUID() }).expect(404);
      await b.post(`/api/me/orders/${order.id}/checkout/refresh`).send({}).expect(404);
    }
    await b.get(`/api/me/receipts/${her.receiptId}`).expect(404);
    // A receipt is looked up by its own id, never by its order's.
    await b.get(`/api/me/receipts/${her.paidOrder.id}`).expect(404);

    // Marking someone else's alert read is quietly a no-op.
    await b.post('/api/me/notifications/read').send({ ids: [her.notificationId] }).expect(200);
    await b.post('/api/me/notifications/read').send({}).expect(200);
    await b.post(`/api/privacy/requests/${her.privacyId}/cancel`).send({}).expect(404);
    await b.delete(`/api/account/security/sessions/${her.sessionId}`).expect(404);
    await b.post(`/api/invites/${her.inviteId}/accept`).send({}).expect(404);
    await b.get(`/api/public/invites/${her.inviteId}`).expect(404);

    // Her membership pays for nothing of Bob's.
    const day = weekday(10);
    const morning = { target: tableTarget(x, clubHour(x, day, 9).at), expectedPrice: 1200 };
    expect((await book(b, { ...morning, method: 'PASS', passId: her.passId })).status).toBe(409);
    expect((await b.post(`/api/clubs/${x.club.slug}/quote`).send({ target: morning.target })).body.methods).not.toContainEqual(expect.objectContaining({ method: 'PASS' }));

    expect(await aliceWorld()).toEqual(before);
    expect(await prisma.place.count({ where: { userId: bob.id } })).toBe(0);
    expect(await prisma.notification.count({ where: { id: her.notificationId, readAt: null } })).toBe(1);
  });

  it('does not stand aside when a stranger says they are moving it', async () => {
    const at = clubHour(x, 6, 10);
    const target = tableTarget(x, at.at);
    // Alice moving her own booking sees her table free; Bob naming her booking does not.
    expect((await a.post(`/api/clubs/${x.club.slug}/quote`).send({ target, moving: her.table.placeId }).expect(200)).body.table.id).toBe(x.tables[0]!.id);
    const quote = await b.post(`/api/clubs/${x.club.slug}/quote`).send({ target, moving: her.table.placeId });
    expect([quote.status, quote.body.code]).toEqual([409, 'SLOT_TAKEN']);
    expect(JSON.stringify(quote.body)).not.toContain(her.table.placeId);
    const slots = (await b.get(`/api/public/clubs/${x.club.slug}/outlets/${x.outlet.id}/table-slots`).query({ date: at.date, minutes: 60, moving: her.table.placeId }).expect(200)).body;
    const ours = (await b.get(`/api/public/clubs/${x.club.slug}/outlets/${x.outlet.id}/table-slots`).query({ date: at.date, minutes: 60 }).expect(200)).body;
    expect(slots).toEqual(ours);
    expect((await book(b, { target, expectedPrice: 1200 })).body.code).toBe('SLOT_TAKEN');
  });

  it('is not reachable by paging from it', async () => {
    // Bob's own rows, then newer ones of Alice's to start a page after. Prisma
    // starts after a cursor's row wherever it sorts, even one outside the list,
    // which would show where hers falls and hide one of his.
    const his = [await booked(b, { target: tableTarget(x, clubHour(x, 13, 10).at), expectedPrice: 1200 }), await booked(b, { target: tableTarget(x, clubHour(x, 14, 10).at), expectedPrice: 1200 })];
    for (const item of [{ kind: 'PACKAGE', packageId: x.package.id }, { kind: 'PASS', passPlanId: x.passPlan.id }]) await b.post(`/api/clubs/${x.club.slug}/orders`).send({ item }).expect(201);
    const notice = await prisma.notification.create({ data: { userId: alice.id, type: 'BOOKING_CONFIRMED', title: 'Booked', body: 'Booked', href: '/' } });
    const order = (await a.post(`/api/clubs/${x.club.slug}/orders`).send({ item: { kind: 'PASS', passPlanId: x.passPlan.id } }).expect(201)).body as OrderDetail;
    await topUp(alice.id, x, 100);
    const entry = await prisma.creditEntry.findFirstOrThrow({ where: { userId: alice.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    const lists = [['/api/me/bookings', her.lesson.placeId], ['/api/me/orders', order.id], ['/api/me/notifications', notice.id], [`/api/clubs/${x.club.slug}/wallet/history`, entry.id]] as const;
    for (const [path] of lists) expect((await b.get(path).expect(200)).body.items.length, path).toBeGreaterThanOrEqual(2);
    for (const [path, cursor] of lists) expect((await b.get(path).query({ cursor }).expect(200)).body, path).toEqual({ items: [], nextCursor: null });
    // His own cursor still pages through his own rows.
    const first = (await b.get('/api/me/bookings').query({ take: 1 }).expect(200)).body;
    const next = (await b.get('/api/me/bookings').query({ take: 1, cursor: first.nextCursor }).expect(200)).body;
    expect([...first.items, ...next.items].map((item: MyBooking) => item.placeId)).toEqual(his.map(item => item.placeId));
    // The same for club staff paging their lists with another club's rows.
    const other = await signIn(y.owner);
    await other.post(`/api/clubs/${y.club.slug}/manage/players`).send({ email: bob.email }).expect(201);
    await other.post(`/api/clubs/${y.club.slug}/manage/players/${bob.id}/sales`).send({ item: { kind: 'PACKAGE', packageId: y.package.id }, amount: 0, note: '' }).expect(201);
    const theirs = await prisma.clubPlayer.findFirstOrThrow({ where: { businessId: x.club.id, userId: alice.id } });
    expect((await other.get(`/api/clubs/${y.club.slug}/manage/players`).query({ cursor: theirs.id }).expect(200)).body).toEqual({ items: [], nextCursor: null });
    expect((await other.get(`/api/clubs/${y.club.slug}/manage/orders`).query({ cursor: order.id }).expect(200)).body.items).toEqual([]);
    for (const item of his) await b.post(`/api/me/bookings/${item.placeId}/cancel`).send(await reviewedCancellation(b, item.placeId)).expect(200);
  });

  it('stays hidden from the coach and the desk on the player routes too', async () => {
    for (const agent of [coach, owner]) {
      await agent.get(`/api/me/bookings/${her.lesson.placeId}`).expect(404);
      await agent.post(`/api/me/bookings/${her.lesson.placeId}/cancel`).send(await reviewedCancellation(a, her.lesson.placeId)).expect(404);
      await agent.get(`/api/me/orders/${her.paidOrder.id}`).expect(404);
      await agent.get(`/api/me/receipts/${her.receiptId}`).expect(404);
    }
    expect((await prisma.place.findUniqueOrThrow({ where: { id: her.lesson.placeId } })).status).toBe('REQUESTED');
  });
});

describe('ids from another club', () => {
  it('answer 404 at a club they do not belong to, and make nothing', async () => {
    const at = clubHour(y, 11, 10).at;
    const quote = (target: object) => b.post(`/api/clubs/${y.club.slug}/quote`).send({ target });
    const atY = () => Promise.all([prisma.place.count({ where: { userId: bob.id, businessId: y.club.id } }), prisma.order.count({ where: { userId: bob.id, businessId: y.club.id } })]);
    const before = await atY();
    const targets = [
      { kind: 'TABLE', outletId: x.outlet.id, startAt: at, minutes: 60, tableId: null, tierId: null },
      { kind: 'TABLE', outletId: y.outlet.id, startAt: at, minutes: 60, tableId: x.tables[0]!.id, tierId: null },
      { kind: 'CLASS', bookingId: her.classId },
      { kind: 'COACHING', coachingTypeId: x.coachingType.id, memberId: y.coachMember.id, outletId: y.outlet.id, startAt: at },
      { kind: 'COACHING', coachingTypeId: y.coachingType.id, memberId: x.coachMember.id, outletId: y.outlet.id, startAt: at },
      { kind: 'COACHING', coachingTypeId: y.coachingType.id, memberId: y.coachMember.id, outletId: x.outlet.id, startAt: at },
    ];
    for (const target of targets) {
      expect((await quote(target)).status, JSON.stringify(target)).toBe(404);
      expect((await book(b, { target: target as CreateBookingInput['target'], expectedPrice: 1200 }, y.club.slug)).status, JSON.stringify(target)).toBe(404);
    }
    // A tier of the other club finds no table here.
    const tiered = await quote({ kind: 'TABLE', outletId: y.outlet.id, startAt: at, minutes: 60, tableId: null, tierId: x.tiers.normal.id });
    expect(tiered.status).toBeGreaterThanOrEqual(400);
    expect(tiered.status).toBeLessThan(500);
    for (const item of [{ kind: 'PACKAGE', packageId: x.package.id }, { kind: 'PASS', passPlanId: x.passPlan.id }]) {
      await b.post(`/api/clubs/${y.club.slug}/orders`).send({ item }).expect(404);
    }
    // Moving one of club X's bookings is no reason to free a table at club Y.
    const mine = await booked(b, { target: tableTarget(x, clubHour(x, 12, 10).at), expectedPrice: 1200 });
    expect((await b.post(`/api/clubs/${y.club.slug}/quote`).send({ target: tableTarget(y, clubHour(y, 12, 10).at), moving: mine.placeId })).status).toBe(200);
    expect(await atY()).toEqual(before);
    // Nor is a table of another club or outlet a table that someone took.
    const elsewhere = await b.post(`/api/me/bookings/${mine.placeId}/move`).send(await reviewedMove(b, mine.placeId, { startAt: clubHour(x, 12, 11).at, tableId: y.tables[0]!.id, expectedPrice: 1200 }));
    expect([elsewhere.status, elsewhere.body.code]).toEqual([404, undefined]);
    expect((await b.get(`/api/me/bookings/${mine.placeId}`).expect(200)).body).toMatchObject({ startAt: clubHour(x, 12, 10).at, tables: [{ id: x.tables[0]!.id }] });
    await b.post(`/api/me/bookings/${mine.placeId}/cancel`).send(await reviewedCancellation(b, mine.placeId)).expect(200);
  });
  it('shows nothing of another club’s wallet that the person never used', async () => {
    const wallet = (await a.get(`/api/clubs/${y.club.slug}/wallet`).expect(200)).body;
    expect(wallet).toMatchObject({ balance: 0, lots: [] });
    const hidden = await prisma.business.update({ where: { id: y.club.id }, data: { status: 'SUSPENDED' } });
    try {
      await a.get(`/api/clubs/${hidden.slug}/wallet`).expect(404);
      await b.get(`/api/clubs/${hidden.slug}/wallet`).expect(200);
    } finally { await prisma.business.update({ where: { id: y.club.id }, data: { status: 'LIVE' } }); }
  });
});

describe('ids that are not ids', () => {
  const hostile = ['nope', 'x'.repeat(600), '1%27%20OR%20%271%27%3D%271', '%7B%7D', '..%2F..%2Fadmin', '%E0%A4%A', '%00', '0', '-1', 'null'];
  it('answer 400 or 404, never a server error', async () => {
    for (const bad of hostile) {
      const tries = await Promise.all([
        b.get(`/api/me/bookings/${bad}`), b.post(`/api/me/bookings/${bad}/cancel`).send({ revision: 'r', expectedCreditsBack: 0, expectedLateCancel: false }),
        b.post(`/api/me/bookings/${bad}/move`).send({ revision: 'r', startAt: clubHour(x, 20, 10).at, expectedPrice: 0 }),
        b.get(`/api/me/orders/${bad}`), b.get(`/api/me/orders/${bad}/checkout`), b.post(`/api/me/orders/${bad}/checkout/refresh`).send({}),
        b.post(`/api/me/orders/${bad}/checkout`).send({ acceptance: acceptance(her.review), idempotencyKey: randomUUID() }),
        b.get(`/api/me/receipts/${bad}`), b.post(`/api/privacy/requests/${bad}/cancel`).send({}), b.delete(`/api/account/security/sessions/${bad}`),
        b.post(`/api/invites/${bad}/accept`).send({}), b.get(`/api/clubs/${bad}/wallet`), b.get(`/api/me/bookings`).query({ cursor: bad.slice(0, 64) }),
        b.get('/api/me/notifications').query({ cursor: bad.slice(0, 64) }), b.get('/api/me/orders').query({ cursor: bad.slice(0, 64) }),
        b.get(`/api/clubs/${x.club.slug}/wallet/history`).query({ cursor: bad.slice(0, 64) }), b.get('/api/privacy/requests').query({ cursor: bad }),
        b.post(`/api/clubs/${x.club.slug}/quote`).send({ target: { kind: 'CLASS', bookingId: bad.slice(0, 64) } }),
        b.post(`/api/clubs/${x.club.slug}/quote`).send({ target: tableTarget(x, clubHour(x, 6, 10).at), moving: bad.slice(0, 64) }),
      ]);
      for (const response of tries) {
        // An unknown place in a list is simply the end of it.
        const expected = response.req.path.includes('cursor=') ? [200, 400] : [400, 404, 409];
        expect(expected, `${response.req.method} ${response.req.path} → ${response.status} ${JSON.stringify(response.body)}`).toContain(response.status);
        if (response.status === 200) expect(response.body.items).toEqual([]);
      }
    }
  });
  it('of the wrong type answer 400', async () => {
    const tries = await Promise.all([
      b.post('/api/me/notifications/read').send({ ids: 'all' }), b.post('/api/me/notifications/read').send({ ids: [{ id: her.notificationId }] }),
      b.post('/api/me/notifications/read').send({ ids: [her.notificationId], userId: alice.id }),
      b.post(`/api/me/bookings/${her.table.placeId}/cancel`).send({ revision: ['x'], expectedCreditsBack: '0', expectedLateCancel: 'no' }),
      b.post(`/api/clubs/${x.club.slug}/quote`).send({ target: { ...tableTarget(x, clubHour(x, 6, 10).at), outletId: [x.outlet.id] } }),
      b.post(`/api/clubs/${x.club.slug}/quote`).send({ target: tableTarget(x, clubHour(x, 6, 10).at), moving: { id: her.table.placeId } }),
      b.post(`/api/clubs/${x.club.slug}/bookings`).send({ target: tableTarget(x, clubHour(x, 6, 10).at), method: 'CREDITS', expectedPrice: 1200, idempotencyKey: retryKey(), userId: alice.id }),
      b.post(`/api/clubs/${x.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: x.package.id }, userId: alice.id }),
      b.get('/api/me/bookings').query({ when: 'everyone' }), b.get('/api/me/bookings').query('cursor[]=a&cursor[]=b'), b.get('/api/me/orders').query({ take: 'all' }),
      b.get('/api/me/notifications').query('cursor[$ne]=x'), b.post('/api/privacy/requests').send({ type: 'ACCESS', subjectUserId: alice.id }),
      b.put('/api/me/notifications/preferences').send({ emailTransactionalEnabled: 'yes', emailReminderEnabled: true, emailActionNeededEnabled: true }),
    ]);
    for (const response of tries) expect(response.status, `${response.req.method} ${response.req.path} ${JSON.stringify(response.body)}`).toBe(400);
    expect(await prisma.notification.count({ where: { id: her.notificationId, readAt: null } })).toBe(1);
  });
});

describe('what a player sees of other people', () => {
  it('is nobody’s name, email, phone, guest or the staff’s notes', async () => {
    const day = 9;
    const seat = await booked(b, { target: { kind: 'CLASS', bookingId: her.classId }, expectedPrice: 7000 });
    // Bob takes the table beside Alice's on the same hour, too.
    const table = await booked(b, { target: tableTarget(x, clubHour(x, 6, 10).at, 4), expectedPrice: 1400 });
    const classes = await b.get(`/api/public/clubs/${x.club.slug}/classes`).query({ from: clubHour(x, day, 10).date, days: 1 }).expect(200);
    expect(classes.body).toContainEqual(expect.objectContaining({ bookingId: her.classId, placesLeft: 2, myPlaceStatus: 'CONFIRMED', myGuests: [] }));
    const seen = await Promise.all([
      classes, b.get(`/api/me/bookings/${seat.placeId}`), b.get(`/api/me/bookings/${table.placeId}`), b.get('/api/me/bookings'), b.get('/api/me/bookings').query({ when: 'past' }),
      b.post(`/api/clubs/${x.club.slug}/quote`).send({ target: { kind: 'CLASS', bookingId: her.classId } }),
      b.post(`/api/clubs/${x.club.slug}/quote`).send({ target: tableTarget(x, clubHour(x, 6, 10).at) }),
      b.post(`/api/clubs/${x.club.slug}/quote`).send({ target: coachingTarget(x, clubHour(x, 7, 10).at) }),
      b.get(`/api/public/clubs/${x.club.slug}/coaching-slots`).query({ coachingTypeId: x.coachingType.id, memberId: x.coachMember.id, outletId: x.outlet.id, date: clubHour(x, 7, 10).date }),
      b.get(`/api/public/clubs/${x.club.slug}/outlets/${x.outlet.id}/table-slots`).query({ date: clubHour(x, 6, 10).date, minutes: 60 }),
      b.get(`/api/public/clubs/${x.club.slug}`), b.get(`/api/clubs/${x.club.slug}/wallet`), b.get(`/api/clubs/${x.club.slug}/wallet/history`),
      b.get('/api/me/wallets'), b.get('/api/me/orders'), b.get('/api/me/notifications'), b.get('/api/auth/me'), b.get('/api/privacy/requests'),
      b.get('/api/account/security/sessions'), b.get('/api/account/security'),
    ]);
    for (const response of seen) {
      // Quoting what is taken answers 409, and its words must name nobody.
      expect(response.status, response.req.path).toBeLessThan(response.req.path.endsWith('/quote') ? 500 : 400);
      expectNoSecrets(response.body);
      // Coaches are shown by name only; their own contact details are theirs.
      expect(JSON.stringify(response.body), response.req.path).not.toContain(x.coach.email);
    }
    // The class's own staff note stays with the team.
    const desk = (await owner.get(manage(`/bookings/${her.classId}`)).expect(200)).body as CalendarBooking;
    expect(desk.notes).toBe(CLASS_NOTE);
    expect(desk.places.map(place => place.name)).toEqual([alice.name, bob.name]);
  });
});
