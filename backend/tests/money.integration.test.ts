import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app.js';
import { prisma } from '../src/db.js';
import { config } from '../src/config.js';
import type { CheckoutSession, ManageOrder, ManageOrders, OrderDetail, PlayerDetail, Wallet } from '../src/contract.js';
import { grantCredits, spendCredits } from '../src/money/credits.js';
import { moneyHeldForPlace, recordCounterPlaceOrder } from '../src/money/orders.js';
import { sweepStripePayments } from '../src/payments/sweep.js';
import { PaymentProviderError } from '../src/payments/provider.js';
import { createPerson, createSampleClub, type SampleClub } from '../src/sample-club.js';
import { acceptCards, acceptance, deliver, heldPlace, releasePlace, succeededEvent, useFakeStripe, type FakeStripe } from './helpers/payments.js';
import { clubHour } from './helpers/bookings.js';
import { signIn } from './helpers/session.js';


type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let other: SampleClub; let account: string; let stripe: FakeStripe;
let player: Agent; let owner: Agent; let coach: Agent;
const emailEnabled = config.email.enabled;
beforeAll(async () => {
  stripe = useFakeStripe();
  config.email.enabled = true;
  [sample, other] = [await prisma.$transaction(tx => createSampleClub(tx)), await prisma.$transaction(tx => createSampleClub(tx))];
  account = (await acceptCards(sample)).providerAccountId;
  [player, owner, coach] = await Promise.all([signIn(sample.player), signIn(sample.owner), signIn(sample.coach)]);
});
beforeEach(() => { vi.clearAllMocks(); stripe.refunds.clear(); });
afterAll(async () => { config.email.enabled = emailEnabled; await prisma.$disconnect(); });

const manage = (path: string, club = sample) => `/api/clubs/${club.club.slug}/manage${path}`;
const wallet = async () => (await player.get(`/api/clubs/${sample.club.slug}/wallet`).expect(200)).body as Wallet;
const buyPackage = async () => (await player.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: sample.package.id } }).expect(201)).body as OrderDetail;
async function checkout(orderId: string) {
  const review = (await player.get(`/api/me/orders/${orderId}/checkout`).expect(200)).body;
  const response = await player.post(`/api/me/orders/${orderId}/checkout`).send({ acceptance: acceptance(review), idempotencyKey: randomUUID() });
  if (response.status >= 400) throw new Error(`Checkout answered ${response.status}: ${JSON.stringify(response.body)}`);
  const session = response.body as CheckoutSession;
  const { providerReference } = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
  return { review, session, remote: providerReference! };
}
async function paidPackage() {
  const order = await buyPackage();
  const { session, remote } = await checkout(order.id);
  stripe.pay(remote);
  await deliver('payment_intent.succeeded', account, succeededEvent(stripe.intents.get(remote)!, session.intentId)).expect(200);
  return { order, remote, intentId: session.intentId };
}
const refund = (orderId: string, amount: number, reason = 'Asked for it') => owner.post(manage(`/orders/${orderId}/refund`)).send({ idempotencyKey: randomUUID(), amount, reason });
const lotOf = (orderId: string) => prisma.creditLot.findUniqueOrThrow({ where: { orderId } });

describe('buying online', () => {
  it('turns a paid package into credits, a receipt and one email, however often Stripe repeats itself', async () => {
    await prisma.package.update({ where: { id: sample.package.id }, data: { usableFor: ['TABLE'] } });
    const before = await wallet();
    const order = await buyPackage();
    expect(order).toMatchObject({ kind: 'PACKAGE', status: 'PENDING', method: 'CARD', amount: 12000 });
    const { review, session, remote } = await checkout(order.id);
    expect(review).toMatchObject({ amount: 12000, merchant: { legalName: 'Bukit Merah Table Tennis Pte. Ltd.' }, item: { name: '10 + 2 hours, Normal table', details: ['144 credits to use at Bukit Merah Table Tennis', 'For tables only', 'The credits last 180 days from when you pay'] } });
    expect(session).toMatchObject({ publishableKey: 'pk_test_x', stripeAccountId: account, clientSecret: `${remote}_secret` });
    // A new name or description is not a new deal, so the open purchase still stands.
    await prisma.package.update({ where: { id: sample.package.id }, data: { description: 'Edited while the payment page was open.' } });
    stripe.pay(remote);
    const event = succeededEvent(stripe.intents.get(remote)!, session.intentId);
    const id = `evt_${randomUUID()}`; const created = Math.floor(Date.now() / 1000);
    await deliver('payment_intent.succeeded', account, event, { id, created }).expect(200);
    // An edit of the catalogue after it was paid must not change what was bought.
    // (One before the money arrives closes the purchase: owner-decisions tests.)
    await prisma.package.update({ where: { id: sample.package.id }, data: { credits: 1, usableFor: [], description: '' } });
    await deliver('payment_intent.succeeded', account, event, { id, created }).expect(200);
    await Promise.all([deliver('payment_intent.succeeded', account, event).expect(200), deliver('payment_intent.succeeded', account, event).expect(200)]);
    await prisma.package.update({ where: { id: sample.package.id }, data: { credits: 14400 } });

    const after = await wallet();
    expect(after.balance).toBe(before.balance + 14400);
    expect(after.usable).toEqual({ TABLE: before.balance + 14400, CLASS: before.balance, COACHING: before.balance });
    expect(after.lots).toContainEqual(expect.objectContaining({ label: '10 + 2 hours, Normal table', usableFor: ['TABLE'], remaining: 14400 }));
    const paid = (await player.get(`/api/me/orders/${order.id}`)).body as OrderDetail;
    expect(paid).toMatchObject({ status: 'PAID', refundedAmount: 0, receiptId: expect.any(String) });
    const receipt = (await player.get(`/api/me/receipts/${paid.receiptId}`).expect(200)).body;
    expect(receipt).toMatchObject({ amount: 12000, purchaser: { email: sample.player.email }, item: { details: expect.arrayContaining(['For tables only']) }, merchant: review.merchant });
    expect(receipt.number).toMatch(/^RCT-\d{8}-[A-F0-9]{20}$/u);
    const mail = await prisma.outboundDelivery.findMany({ where: { dedupeKey: `payment-receipt:${paid.receiptId}` } });
    expect(mail).toHaveLength(1);
    expect(JSON.stringify(mail[0]!.payload)).not.toMatch(/ch_|pi_|secret/u);
    await expect(prisma.paymentReceipt.update({ where: { id: paid.receiptId! }, data: { amount: 1 } })).rejects.toThrow(/cannot be changed/);
  });

  it('works when the browser asks before the webhook arrives', async () => {
    const order = await buyPackage();
    const { session, remote } = await checkout(order.id);
    expect((await player.post(`/api/me/orders/${order.id}/checkout/refresh`).send({}).expect(200)).body.status).toBe('PENDING');
    stripe.pay(remote);
    expect((await player.post(`/api/me/orders/${order.id}/checkout/refresh`).send({}).expect(200)).body.status).toBe('PAID');
    await deliver('payment_intent.succeeded', account, succeededEvent(stripe.intents.get(remote)!, session.intentId)).expect(200);
    expect(await prisma.creditLot.count({ where: { orderId: order.id } })).toBe(1);
  });

  it('starts a second membership when the first one ends', async () => {
    const buy = async () => {
      const order = (await player.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PASS', passPlanId: sample.passPlan.id } }).expect(201)).body as OrderDetail;
      const { review, session, remote } = await checkout(order.id);
      expect(review.item.details).toEqual(['Covers Normal tables at Bukit Merah Table Tennis', 'Mon, Tue, Wed, Thu, Fri, 8 am to 12 pm', 'Up to 2 bookings a day', 'Lasts 30 days. It doesn’t renew by itself']);
      stripe.pay(remote);
      await deliver('payment_intent.succeeded', account, succeededEvent(stripe.intents.get(remote)!, session.intentId)).expect(200);
    };
    await buy(); await buy();
    const [first, second] = (await wallet()).passes;
    expect(Date.parse(first!.endsAt) - Date.parse(first!.startsAt)).toBe(30 * 86_400_000);
    expect(second!.startsAt).toBe(first!.endsAt);
  });

  it('confirms a held place, and refunds one that was released before the money came', async () => {
    const kept = await heldPlace(sample);
    expect((await player.get(`/api/me/orders/${kept.order.id}`)).body.payBefore).toBe(kept.place.holdExpiresAt!.toISOString());
    const one = await checkout(kept.order.id);
    expect(one.review.item).toEqual({ name: 'Normal Table 1', details: [expect.stringMatching(/^\w{3} \d+ Jan, .* to .*m$/u), 'Bukit Merah, 1 Sample Road, Singapore 150001'] });
    stripe.pay(one.remote);
    await deliver('payment_intent.succeeded', account, succeededEvent(stripe.intents.get(one.remote)!, one.session.intentId)).expect(200);
    expect(await prisma.place.findUniqueOrThrow({ where: { id: kept.place.id } })).toMatchObject({ status: 'CONFIRMED' });

    const lost = await heldPlace(sample);
    const two = await checkout(lost.order.id);
    await releasePlace(lost.place.id);
    stripe.pay(two.remote);
    await deliver('payment_intent.succeeded', account, succeededEvent(stripe.intents.get(two.remote)!, two.session.intentId)).expect(200);
    expect((await player.get(`/api/me/orders/${lost.order.id}`)).body).toMatchObject({ status: 'REFUNDED', refundedAmount: 1200 });
  });

  it('refuses a forged event, the wrong mode, and an event reused for something else', async () => {
    const order = await buyPackage();
    const { session, remote } = await checkout(order.id);
    const event = succeededEvent(stripe.intents.get(remote)!, session.intentId);
    await deliver('payment_intent.succeeded', account, event, { secret: 'whsec_forged' }).expect(400);
    await deliver('payment_intent.succeeded', account, event, { livemode: true }).expect(400);
    // Another club's account cannot claim this payment.
    await deliver('payment_intent.succeeded', 'acct_someone_else', event).expect(200);
    expect((await player.get(`/api/me/orders/${order.id}`)).body.status).toBe('PENDING');
    const compressed = request(app).post('/api/payments/webhooks/stripe').set('Content-Type', 'application/json').set('Content-Encoding', 'gzip');
    compressed.write(gzipSync('{}'));
    expect((await compressed).status).toBe(415);
    const id = `evt_${randomUUID()}`;
    await deliver('charge.updated', account, { id: 'ch_1' }, { id }).expect(200);
    await deliver('charge.updated', account, { id: 'ch_2' }, { id }).expect(409);
  });

  it('sells nothing online when the club cannot be paid', async () => {
    const buyer = await signIn(other.player);
    const response = await buyer.post(`/api/clubs/${other.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: other.package.id } });
    expect([response.status, response.body.code]).toEqual([409, 'ONLINE_PAYMENT_UNAVAILABLE']);
    // Nor someone else's package through a club that can.
    await player.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: other.package.id } }).expect(404);
  });
});

describe('refunds', () => {
  it('sends card money back and takes back the credits that are left', async () => {
    const { order } = await paidPackage();
    const lot = await lotOf(order.id);
    // Ending first, this lot is the one that gets spent.
    const holder = { businessId: sample.club.id, userId: sample.player.id };
    const { place } = await heldPlace(sample);
    await prisma.$transaction(async tx => {
      await tx.creditLot.update({ where: { id: lot.id }, data: { expiresAt: new Date(Date.now() + 86_400_000) } });
      await spendCredits(tx, holder, 'TABLE', 5000, place.id);
    });
    const listed = ((await owner.get(manage('/orders?status=PAID')).expect(200)).body.items as ManageOrder[]).find(row => row.id === order.id)!;
    expect(listed).toMatchObject({ playerName: 'Pat Player', unusedCredits: 9400 });
    const refunded = (await refund(order.id, 7000).expect(200)).body as ManageOrder;
    expect(refunded).toMatchObject({ status: 'PAID', refundedAmount: 7000, refundPending: 0, unusedCredits: 0 });
    expect([...stripe.refunds.values()]).toEqual([expect.objectContaining({ amount: 7000 })]);
    expect((await lotOf(order.id)).remaining).toBe(0);
    expect((await player.get(`/api/clubs/${sample.club.slug}/wallet/history`)).body.items[0]).toMatchObject({ delta: -9400, reason: 'REVOKE' });
    // Never more than was paid, and the rest is still possible.
    expect((await refund(order.id, 5001)).status).toBe(409);
    expect((await refund(order.id, 5000).expect(200)).body).toMatchObject({ status: 'REFUNDED', refundedAmount: 12000 });
    expect((await refund(order.id, 1)).status).toBe(409);
    expect(await prisma.businessAuditEvent.count({ where: { businessId: sample.club.id, action: 'ORDER_REFUNDED', resourceId: order.id } })).toBe(2);
  });

  it('gives everything back when Stripe refuses, and the worker finishes an unanswered refund', async () => {
    const { order } = await paidPackage();
    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_REJECTED', { status: 400, providerCode: 'insufficient_funds' }));
    expect((await refund(order.id, 12000)).status).toBe(400);
    expect((await lotOf(order.id)).remaining).toBe(14400);
    expect((await player.get(`/api/me/orders/${order.id}`)).body).toMatchObject({ status: 'PAID', refundedAmount: 0 });

    vi.mocked(stripe.provider.createRefund).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_TIMEOUT', { status: 504, transient: true }));
    expect((await refund(order.id, 12000).expect(200)).body).toMatchObject({ status: 'PAID', refundPending: 12000 });
    expect((await lotOf(order.id)).remaining).toBe(0);
    expect((await refund(order.id, 6000)).status).toBe(409);
    await sweepStripePayments(stripe.provider, { businessIds: [sample.club.id], now: new Date(Date.now() + 6 * 60_000) });
    expect((await player.get(`/api/me/orders/${order.id}`).expect(200)).body).toMatchObject({ status: 'REFUNDED', refundedAmount: 12000 });
    const keys = vi.mocked(stripe.provider.createRefund).mock.calls.map(([input]) => input.idempotencyKey);
    expect(keys[2]).toBe(keys[1]);
    expect(stripe.refunds.size).toBe(1);
  });

  it('cannot refund more than was paid when two people press at once', async () => {
    const { order } = await paidPackage();
    const results = await Promise.all([refund(order.id, 8000), refund(order.id, 8001)]);
    expect(results.filter(result => result.status === 200)).toHaveLength(1);
    expect([...stripe.refunds.values()].reduce((sum, row) => sum + row.amount, 0)).toBeLessThanOrEqual(12000);
  });

  it('follows refunds made in the club’s Stripe Dashboard', async () => {
    const { order, remote } = await paidPackage();
    const dashboard = (id: string, amount: number) => deliver('refund.created', account, { id, payment_intent: remote, status: 'succeeded', amount, currency: 'sgd', metadata: {} });
    const first = `re_${randomUUID()}`;
    await dashboard(first, 2000).expect(200);
    await dashboard(first, 2000).expect(200);
    expect((await player.get(`/api/me/orders/${order.id}`)).body).toMatchObject({ status: 'PAID', refundedAmount: 2000 });
    expect((await lotOf(order.id)).remaining).toBe(14400);
    await dashboard(`re_${randomUUID()}`, 10000).expect(200);
    expect((await player.get(`/api/me/orders/${order.id}`)).body).toMatchObject({ status: 'REFUNDED', refundedAmount: 12000 });
    expect((await lotOf(order.id)).remaining).toBe(0);
  });

  it('takes back the credits a cancelled card booking became', async () => {
    const held = await heldPlace(sample);
    const { session, remote } = await checkout(held.order.id);
    stripe.pay(remote);
    await deliver('payment_intent.succeeded', account, succeededEvent(stripe.intents.get(remote)!, session.intentId)).expect(200);
    expect(await moneyHeldForPlace(prisma, held.place.id)).toBe(1200);
    const lot = await prisma.$transaction(async tx => {
      await tx.place.update({ where: { id: held.place.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: 'PLAYER' } });
      return grantCredits(tx, { businessId: sample.club.id, userId: sample.player.id }, { amount: 1200, source: 'REFUND', label: 'Cancelled booking', usableFor: [], expiresAt: null, placeId: held.place.id });
    });
    await refund(held.order.id, 1200).expect(200);
    expect((await prisma.creditLot.findUniqueOrThrow({ where: { id: lot.id } })).remaining).toBe(0);
    expect(await moneyHeldForPlace(prisma, held.place.id)).toBe(0);
  });
});

it('tells the club once when a bank disputes one of its payments', async () => {
  const { remote } = await paidPackage();
  const dispute = { id: `dp_${randomUUID()}`, status: 'needs_response', reason: 'fraudulent', amount: 12000, currency: 'sgd', payment_intent: remote, charge: `ch_${remote}` };
  const before = await prisma.notification.count({ where: { userId: sample.owner.id, type: 'STRIPE_ATTENTION' } });
  await deliver('charge.dispute.created', account, dispute).expect(200);
  await deliver('charge.dispute.updated', account, { ...dispute, status: 'under_review' }).expect(200);
  expect(await prisma.paymentRiskCase.findFirstOrThrow({ where: { providerCaseId: dispute.id } })).toMatchObject({ businessId: sample.club.id, kind: 'DISPUTE', status: 'UNDER_REVIEW', amount: 12000 });
  expect(await prisma.notification.count({ where: { userId: sample.owner.id, type: 'STRIPE_ATTENTION' } })).toBe(before + 1);
});

describe('at the counter', () => {
  const sell = (item: object, amount: number) => owner.post(manage(`/players/${sample.player.id}/sales`)).send({ item, amount, note: 'Cash' });
  it('gives a package or membership at once and records money handed back', async () => {
    const before = (await wallet()).balance;
    const sold = (await sell({ kind: 'PACKAGE', packageId: sample.package.id }, 10000).expect(201)).body as PlayerDetail;
    expect(sold.balance).toBe(before + 14400);
    const order = sold.orders[0]!;
    expect(order).toMatchObject({ method: 'COUNTER', status: 'PAID', amount: 10000, receiptId: null });
    expect((await refund(order.id, 10000).expect(200)).body).toMatchObject({ status: 'REFUNDED', recordedBy: 'Olivia Owner', note: 'Cash' });
    expect((await wallet()).balance).toBe(before);
    expect(stripe.provider.createRefund).not.toHaveBeenCalled();

    // Given for free, so there is nothing to refund, only something to take back.
    const given = (await sell({ kind: 'PASS', passPlanId: sample.passPlan.id }, 0).expect(201)).body as PlayerDetail;
    const passes = given.wallet.passes.length;
    expect((await refund(given.orders[0]!.id, 0).expect(200)).body.status).toBe('REFUNDED');
    expect((await wallet()).passes).toHaveLength(passes - 1);
  });

  it('records what a walk-in paid for a place', async () => {
    const { booking } = await heldPlace(sample);
    const order = await prisma.$transaction(async tx => recordCounterPlaceOrder(tx, await tx.place.create({ data: {
      businessId: sample.club.id, bookingId: booking.id, guestName: '=Walk In', status: 'CONFIRMED', method: 'COUNTER', price: 1500,
    } }), 'Normal Table 1', sample.owner.id));
    expect(order).toMatchObject({ status: 'PAID', userId: null, amount: 1500, recordedById: sample.owner.id });
    const csv = (await owner.get(manage('/orders.csv?search=Walk')).expect(200));
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain("'=Walk In");
    expect(csv.text).toContain('15.00');
    await refund(order.id, 1500).expect(200);
  });

  it('records a sale or a credit change once, however often its button is pressed', async () => {
    const buyer = await prisma.$transaction(tx => createSampleClub(tx)); const boss = await signIn(buyer.owner);
    const path = (what: string) => `/api/clubs/${buyer.club.slug}/manage/players/${buyer.player.id}/${what}`;
    const sell = (idempotencyKey: string) => boss.post(path('sales')).send({ idempotencyKey, item: { kind: 'PACKAGE', packageId: buyer.package.id }, amount: 12000, note: '' });
    const change = (idempotencyKey: string, amount: number) => boss.post(path('credits')).send({ idempotencyKey, amount, note: 'Goodwill' });
    const tries = await Promise.all([sell('sale-key-1'), sell('sale-key-1')]);
    expect([...tries, await sell('sale-key-1')].map(answer => answer.status)).toEqual([201, 201, 201]);
    expect(await prisma.order.count({ where: { businessId: buyer.club.id } })).toBe(1);
    await change('give-key-1', 5000); await change('give-key-1', 5000);
    await change('take-key-1', -1000);
    // 200 to start with, 144 bought, 50 given and 10 taken.
    expect((await change('take-key-1', -1000)).body.balance).toBe(20000 + 14400 + 5000 - 1000);
    expect((await sell('sale-key-2')).body.balance).toBe(20000 + 2 * 14400 + 4000);
  });
  it('adds sales up by the day they were paid, the same as Today', async () => {
    const fresh = await prisma.$transaction(tx => createSampleClub(tx));
    const boss = await signIn(fresh.owner);
    const list = async (filter = '') => (await boss.get(manage(`/orders${filter}`, fresh)).expect(200)).body as ManageOrders;
    const sale = async (amount: number) => ((await boss.post(manage(`/players/${fresh.player.id}/sales`, fresh)).send({ item: { kind: 'PACKAGE', packageId: fresh.package.id }, amount, note: '' }).expect(201)).body as PlayerDetail).orders[0]!;
    const first = await sale(12_000); await sale(5_000);
    await boss.post(manage(`/orders/${first.id}/refund`, fresh)).send({ idempotencyKey: randomUUID(), amount: 2_000, reason: 'Part' }).expect(200);
    // Started long ago and paid today, so it belongs to today.
    await prisma.order.update({ where: { id: first.id }, data: { createdAt: new Date(Date.now() - 60 * 86_400_000) } });
    const today = clubHour(fresh, 0, 0).date;
    expect(await list(`?from=${today}&to=${today}`)).toMatchObject({ taken: 15_000, items: [{}, {}] });
    expect(await list(`?to=${clubHour(fresh, -1, 0).date}`)).toMatchObject({ taken: 0, items: [] });
    expect((await boss.get(manage('/today', fresh)).expect(200)).body.takenThisMonth).toBe((await list('?status=PAID')).taken);
  });

  it('adds and takes credits with a reason, an end date and a limit', async () => {
    const before = (await wallet()).balance;
    const credits = (body: object) => owner.post(manage(`/players/${sample.player.id}/credits`)).send(body);
    const soon = new Date(Date.now() + 20 * 86_400_000).toISOString();
    const added = (await credits({ amount: 3000, note: 'Prize', expiresAt: soon, usableFor: ['CLASS', 'COACHING'] }).expect(200)).body as PlayerDetail;
    const lot = added.wallet.lots.find(row => row.label === 'Prize')!;
    expect(lot).toMatchObject({ remaining: 3000, expiresAt: soon, usableFor: ['CLASS', 'COACHING'] });
    expect(await prisma.notification.findFirst({ where: { userId: sample.player.id, title: '30 credits added' } })).toMatchObject({ body: expect.stringContaining('For classes and 1-1.') });
    const extended = (await owner.patch(manage(`/credit-lots/${lot.id}`)).send({ expiresAt: null }).expect(200)).body as PlayerDetail;
    expect(extended.wallet.lots.find(row => row.id === lot.id)!.expiresAt).toBeNull();
    await owner.patch(manage(`/credit-lots/${lot.id}`)).send({ expiresAt: '2020-01-01T00:00:00Z' }).expect(400);
    expect((await credits({ amount: -3000, note: 'Mistake' }).expect(200)).body.balance).toBe(before);
    expect((await credits({ amount: -4_999_999, note: 'Too much' })).body.code).toBe('NOT_ENOUGH_CREDITS');
    await credits({ amount: 100, note: ' ' }).expect(400);
  });
});

describe('who may do what', () => {
  it('finds players by name and adds them only by an exact, confirmed email', async () => {
    const person = await prisma.$transaction(tx => createPerson(tx, 'Nadia New'));
    expect((await owner.get(manage('/players?search=nadia'))).body.items).toEqual([]);
    expect((await owner.post(manage('/players')).send({ email: person.email.slice(1) })).status).toBe(404);
    await prisma.user.update({ where: { id: person.id }, data: { emailVerifiedAt: null } });
    expect((await owner.post(manage('/players')).send({ email: person.email })).status).toBe(404);
    await prisma.user.update({ where: { id: person.id }, data: { emailVerifiedAt: new Date() } });
    expect((await owner.post(manage('/players')).send({ email: person.email.toUpperCase() }).expect(201)).body).toMatchObject({ name: 'Nadia New', balance: 0, orders: [] });
    expect((await owner.patch(manage(`/players/${person.id}`)).send({ notes: 'Left-handed' }).expect(200)).body.notes).toBe('Left-handed');
    expect((await owner.get(manage('/players?search=nadia'))).body.items).toHaveLength(1);
    const first = (await owner.get(manage('/players?take=1'))).body;
    const second = (await owner.get(manage(`/players?take=1&cursor=${first.nextCursor}`))).body;
    expect([first.items[0].name, second.items[0].name]).toEqual(['Nadia New', 'Pat Player']);
  });

  it('answers the wrong club with 404 and the wrong role with 403', async () => {
    const { order } = await paidPackage();
    const stranger = await signIn(other.owner);
    const lot = await lotOf(order.id);
    for (const club of [sample, other]) {
      expect((await stranger.post(manage(`/orders/${order.id}/refund`, club)).send({ idempotencyKey: randomUUID(), amount: 1, reason: 'x' })).status).toBe(404);
      expect((await stranger.get(manage(`/players/${sample.player.id}`, club))).status).toBe(404);
      expect((await stranger.post(manage(`/players/${sample.player.id}/credits`, club)).send({ amount: 100, note: 'x' })).status).toBe(404);
      expect((await stranger.patch(manage(`/credit-lots/${lot.id}`, club)).send({ expiresAt: null })).status).toBe(404);
      expect((await stranger.post(manage(`/players/${sample.player.id}/sales`, club)).send({ item: { kind: 'PACKAGE', packageId: sample.package.id }, amount: 0, note: '' })).status).toBe(404);
    }
    const thief = await signIn(other.player);
    const receiptId = (await player.get(`/api/me/orders/${order.id}`)).body.receiptId;
    for (const path of [`/api/me/orders/${order.id}`, `/api/me/orders/${order.id}/checkout`, `/api/me/receipts/${receiptId}`]) await thief.get(path).expect(404);
    await thief.post(`/api/me/orders/${order.id}/checkout/refresh`).send({}).expect(404);

    // A coach without permissions sees none of it.
    for (const path of ['/players', `/players/${sample.player.id}`, '/orders', '/orders.csv', '/coach-pay', '/stripe']) expect((await coach.get(manage(path))).status).toBe(403);
    expect((await coach.post(manage(`/orders/${order.id}/refund`)).send({ idempotencyKey: randomUUID(), amount: 1, reason: 'x' })).status).toBe(403);
    // PLAYERS does not open the money pages, and MONEY does not open players.
    const desk = await prisma.$transaction(tx => createPerson(tx, 'Desk Staff'));
    const member = await prisma.clubMember.create({ data: { businessId: sample.club.id, userId: desk.id, permissions: ['PLAYERS'] } });
    const staff = await signIn(desk);
    expect([(await staff.get(manage('/players'))).status, (await staff.get(manage('/orders'))).status]).toEqual([200, 403]);
    await prisma.clubMember.update({ where: { id: member.id }, data: { permissions: ['MONEY'] } });
    expect([(await staff.get(manage('/players'))).status, (await staff.get(manage('/orders'))).status]).toEqual([403, 200]);
  });

  it('asks for the password again before money moves', async () => {
    const { order } = await paidPackage();
    const stale = await signIn(sample.owner);
    const session = await prisma.authSession.findFirstOrThrow({ where: { userId: sample.owner.id }, orderBy: { createdAt: 'desc' } });
    await prisma.authSession.update({ where: { id: session.id }, data: { recentAuthAt: new Date(0) } });
    for (const [path, body] of [
      [`/orders/${order.id}/refund`, { idempotencyKey: randomUUID(), amount: 1, reason: 'x' }], [`/players/${sample.player.id}/credits`, { amount: 100, note: 'x' }],
      [`/players/${sample.player.id}/sales`, {}], [`/coach-pay/${sample.coachMember.id}/payouts`, {}], ['/payouts/x/reverse', {}], ['/stripe/switch', { on: false }],
    ] as const) expect((await stale.post(manage(path)).send(body)).body.code).toBe('RECENT_AUTH_REQUIRED');
    // Ending credits tomorrow takes them away just as surely.
    expect((await stale.patch(manage(`/credit-lots/${(await lotOf(order.id)).id}`)).send({ expiresAt: new Date(Date.now() + 60_000).toISOString() })).body.code).toBe('RECENT_AUTH_REQUIRED');
  });

  it('keeps wallets per club and lists only the person’s own', async () => {
    const wallets = (await player.get('/api/me/wallets').expect(200)).body as Wallet[];
    expect(wallets.map(row => row.club.slug)).toEqual([sample.club.slug]);
    expect((await player.get(`/api/clubs/${other.club.slug}/wallet`)).body).toMatchObject({ balance: 0, lots: [], usable: { TABLE: 0, CLASS: 0, COACHING: 0 } });
    expect((await player.get('/api/me/orders')).body.items.every((row: OrderDetail) => row.club.slug === sample.club.slug)).toBe(true);
  });
});
