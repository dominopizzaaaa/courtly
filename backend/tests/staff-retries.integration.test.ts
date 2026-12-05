import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AddPlaceInput, CalendarBooking, RefundOrderInput } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { openOrder, recordCounterSale } from '../src/money/orders.js';
import { checkoutReview, startCheckout } from '../src/payments/checkout.js';
import { applyProviderPaymentIntent } from '../src/payments/fulfillment.js';
import { PaymentProviderError } from '../src/payments/provider.js';
import { sweepStripePayments } from '../src/payments/sweep.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { clubHour } from './helpers/bookings.js';
import { acceptCards, acceptance, useFakeStripe, type FakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

let sample: SampleClub;
let owner: Awaited<ReturnType<typeof signIn>>;
let stripe: FakeStripe;
let day = 80;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  await acceptCards(sample);
  owner = await signIn(sample.owner);
});
beforeEach(() => { stripe = useFakeStripe(); });
afterAll(() => prisma.$disconnect());
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
const refund = (orderId: string, input: RefundOrderInput) => owner.post(manage(`/orders/${orderId}/refund`)).send(input);
const action = (amount = 1000): RefundOrderInput => ({ idempotencyKey: randomUUID(), amount, reason: 'Asked for it' });

async function paid(method: 'CARD' | 'COUNTER', amount = 12000) {
  if (method === 'COUNTER') {
    const key = randomUUID();
    await recordCounterSale(sample.club, sample.player.id, { idempotencyKey: key, item: { kind: 'PACKAGE', packageId: sample.package.id }, amount, note: key }, sample.owner);
    return prisma.order.findFirstOrThrow({ where: { businessId: sample.club.id, note: key } });
  }
  const order = await openOrder(sample.club, sample.player.id, { kind: 'PACKAGE', packageId: sample.package.id });
  const { intent } = await startCheckout(stripe.provider, {
    userId: sample.player.id, orderId: order.id, idempotencyKey: randomUUID(), sessionId: 's'.repeat(64),
    acceptance: acceptance(await checkoutReview(sample.player.id, order.id)),
  });
  stripe.pay(intent.providerReference!);
  await applyProviderPaymentIntent(intent.id, stripe.intents.get(intent.providerReference!)!);
  return order;
}

async function counts(orderId: string) {
  return {
    refunds: await prisma.paymentRefund.count({ where: { orderId } }),
    audits: await prisma.businessAuditEvent.count({ where: { businessId: sample.club.id, resourceId: orderId, action: 'ORDER_REFUNDED' } }),
    notices: await prisma.notification.count({ where: { userId: sample.player.id, href: `/orders/${orderId}`, type: 'PAYMENT_REFUNDED' } }),
  };
}

describe.each(['CARD', 'COUNTER'] as const)('%s refund action identity', method => {
  it('returns a completed partial refund on sequential and concurrent replay, and permits a real second refund', async () => {
    const order = await paid(method);
    const input = action();
    await refund(order.id, input).expect(200);
    for (const response of await Promise.all([refund(order.id, input), refund(order.id, input)])) {
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ status: 'PAID', refundedAmount: 1000 });
    }
    expect(await counts(order.id)).toEqual({ refunds: 1, audits: 1, notices: 1 });
    expect(stripe.provider.createRefund).toHaveBeenCalledTimes(method === 'CARD' ? 1 : 0);
    await refund(order.id, { ...input, idempotencyKey: randomUUID() }).expect(200);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).refundedAmount).toBe(2000);
    expect(await counts(order.id)).toEqual({ refunds: 2, audits: 2, notices: 2 });
  });

  it('serializes simultaneous first attempts and returns a replay even after the whole amount was refunded', async () => {
    const order = await paid(method);
    const input = action(order.amount);
    expect((await Promise.all([refund(order.id, input), refund(order.id, input)])).map(response => response.status)).toEqual([200, 200]);
    await refund(order.id, input).expect(200);
    expect(await counts(order.id)).toEqual({ refunds: 1, audits: 1, notices: 1 });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).refundedAmount).toBe(order.amount);
    expect(stripe.provider.createRefund).toHaveBeenCalledTimes(method === 'CARD' ? 1 : 0);
  });

  it('refuses missing keys and incompatible reuse without changing either sale', async () => {
    const order = await paid(method);
    const another = await paid(method);
    const input = action();
    await owner.post(manage(`/orders/${order.id}/refund`)).send({ amount: 1000, reason: 'No key' }).expect(400);
    await refund(order.id, input).expect(200);
    await refund(order.id, { ...input, amount: 1001 }).expect(409);
    await refund(order.id, { ...input, reason: 'Something else' }).expect(409);
    await refund(another.id, input).expect(409);
    expect(await counts(order.id)).toEqual({ refunds: 1, audits: 1, notices: 1 });
    expect(await counts(another.id)).toEqual({ refunds: 0, audits: 0, notices: 0 });
  });
});

it('returns a pending card refund without calling Stripe again, then lets the worker finish the original refund', async () => {
  const order = await paid('CARD');
  const input = action();
  vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_TIMEOUT', { status: 504, transient: true }));
  await refund(order.id, input).expect(200);
  const original = await prisma.paymentRefund.findFirstOrThrow({ where: { orderId: order.id } });
  for (const response of await Promise.all([refund(order.id, input), refund(order.id, input)])) {
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ refundedAmount: 0, refundPending: 1000 });
  }
  await refund(order.id, action()).expect(409);
  expect(stripe.provider.createRefund).toHaveBeenCalledTimes(1);
  expect(stripe.provider.retrieveRefund).not.toHaveBeenCalled();
  await sweepStripePayments(stripe.provider, { businessIds: [sample.club.id], now: new Date(Date.now() + 6 * 60_000) });
  await refund(order.id, input).expect(200);
  expect(await counts(order.id)).toEqual({ refunds: 1, audits: 1, notices: 1 });
  expect(vi.mocked(stripe.provider.createRefund).mock.calls.map(([sent]) => sent.idempotencyKey)).toEqual([`courtly:refund:${original.id}`, `courtly:refund:${original.id}`]);
});

it('does not reissue a card refund that Stripe accepted but has not completed', async () => {
  const order = await paid('CARD');
  const input = action();
  const create = stripe.provider.createRefund;
  vi.mocked(create).mockImplementationOnce(async sent => ({
    id: `re_${randomUUID()}`, paymentIntentId: sent.paymentIntentId, amount: sent.amount,
    state: 'PENDING', providerStatus: 'pending', currency: 'SGD', failureCode: null,
  }));
  await refund(order.id, input).expect(200);
  await refund(order.id, input).expect(200);
  expect(create).toHaveBeenCalledTimes(1);
  expect(stripe.provider.retrieveRefund).not.toHaveBeenCalled();
  expect(await counts(order.id)).toEqual({ refunds: 1, audits: 1, notices: 0 });
});

it('keeps a failed refund attached to its key and permits a deliberate new attempt', async () => {
  const order = await paid('CARD');
  const input = action();
  vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_REJECTED', { status: 400 }));
  await refund(order.id, input).expect(400);
  await refund(order.id, input).expect(409);
  expect(stripe.provider.createRefund).toHaveBeenCalledTimes(1);
  expect((await prisma.creditLot.findUniqueOrThrow({ where: { orderId: order.id } })).remaining).toBe(14400);
  await refund(order.id, { ...input, idempotencyKey: randomUUID() }).expect(200);
  expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).refundedAmount).toBe(1000);
});

it('replays taking back a free counter sale without a second audit or an invalid zero refund', async () => {
  const order = await paid('COUNTER', 0);
  const input = action(0);
  await refund(order.id, input).expect(200);
  await refund(order.id, input).expect(200);
  expect(await counts(order.id)).toEqual({ refunds: 0, audits: 1, notices: 0 });
});

async function scheduled(capacity: number) {
  const startAt = clubHour(sample, day++, 10).at;
  const response = await owner.post(manage('/bookings')).send({
    kind: 'CLASS', outletId: sample.outlet.id, tableIds: [sample.tables[0]!.id], startAt,
    classTypeId: sample.classType.id, memberId: null, weeks: 1, notes: '',
  }).expect(201);
  const booking = (response.body.bookings as CalendarBooking[])[0]!;
  await prisma.booking.update({ where: { id: booking.id }, data: { capacity } });
  return booking;
}
const walkIn = (): AddPlaceInput => ({ idempotencyKey: randomUUID(), for: { walkIn: 'Walk-in Wen' }, method: 'COUNTER', price: 10000 });
const add = (bookingId: string, input: AddPlaceInput) => owner.post(manage(`/bookings/${bookingId}/places`)).send(input);
async function classCounts(bookingId: string) {
  return {
    places: await prisma.place.count({ where: { bookingId } }),
    sales: await prisma.order.count({ where: { businessId: sample.club.id, place: { bookingId } } }),
    audits: await prisma.businessAuditEvent.count({ where: { businessId: sample.club.id, resourceId: bookingId, action: 'PLACE_ADDED' } }),
  };
}

it.each([false, true])('replays the last class seat before checking capacity (simultaneous=%s)', async concurrent => {
  const booking = await scheduled(1);
  const input = walkIn();
  const responses = concurrent ? await Promise.all([add(booking.id, input), add(booking.id, input)]) : [await add(booking.id, input), await add(booking.id, input)];
  expect(responses.map(response => response.status)).toEqual([201, 201]);
  expect(responses[0]!.body.places[0].id).toBe(responses[1]!.body.places[0].id);
  await add(booking.id, input).expect(201);
  await add(booking.id, walkIn()).expect(409);
  expect(await classCounts(booking.id)).toEqual({ places: 1, sales: 1, audits: 1 });
});

it('allows two real same-name walk-ins and refuses incompatible reuse and a third seat', async () => {
  const booking = await scheduled(2);
  const another = await scheduled(2);
  const input = walkIn();
  await owner.post(manage(`/bookings/${booking.id}/places`)).send({ for: input.for, method: input.method }).expect(400);
  await add(booking.id, input).expect(201);
  await add(booking.id, { ...input, price: 9999 }).expect(409);
  await add(booking.id, { ...input, for: { walkIn: 'Different person' } }).expect(409);
  await add(another.id, input).expect(409);
  await add(booking.id, { ...input, idempotencyKey: randomUUID() }).expect(201);
  await add(booking.id, input).expect(201);
  await add(booking.id, walkIn()).expect(409);
  expect(await classCounts(booking.id)).toEqual({ places: 2, sales: 2, audits: 2 });
  expect(await classCounts(another.id)).toEqual({ places: 0, sales: 0, audits: 0 });
});

it('replays a player credit addition once and rejects a refund key reused to add someone', async () => {
  const booking = await scheduled(1);
  const input: AddPlaceInput = { idempotencyKey: randomUUID(), for: { userId: sample.player.id }, method: 'CREDITS' };
  const before = await prisma.creditLot.aggregate({ where: { businessId: sample.club.id, userId: sample.player.id }, _sum: { remaining: true } });
  expect((await Promise.all([add(booking.id, input), add(booking.id, input)])).map(response => response.status)).toEqual([201, 201]);
  const after = await prisma.creditLot.aggregate({ where: { businessId: sample.club.id, userId: sample.player.id }, _sum: { remaining: true } });
  expect(before._sum.remaining! - after._sum.remaining!).toBe(sample.classType.price);
  expect(await classCounts(booking.id)).toEqual({ places: 1, sales: 0, audits: 1 });
  const order = await paid('COUNTER');
  const returned = action();
  await refund(order.id, returned).expect(200);
  const next = await scheduled(2);
  await add(next.id, { ...walkIn(), idempotencyKey: returned.idempotencyKey }).expect(409);
});
