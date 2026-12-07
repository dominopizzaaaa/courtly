import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clubWhen } from '../src/club-time.js';
import type { CalendarBooking, CheckoutReview, MyBooking, OrderDetail, PlayerDetail, Quote, TableSlots, Wallet } from '../src/contract.js';
import { prisma } from '../src/db.js';
import { grantCredits } from '../src/money/credits.js';
import { PaymentProviderError } from '../src/payments/provider.js';
import { sweepStripePayments } from '../src/payments/sweep.js';
import { createSampleClub, type SampleClub } from '../src/sample-club.js';
import { reviewedMove } from './helpers/booking-review.js';
import { balanceOf, clubHour, newPerson, noticesTo, retryKey, tableTarget } from './helpers/bookings.js';
import { acceptance, acceptCards, deliver, succeededEvent, useFakeStripe, type FakeStripe } from './helpers/payments.js';
import { signIn } from './helpers/session.js';

/** Three decisions the owner made on 2026-12-07: a membership bought ahead may be
 * started early, an open purchase does not keep an old price, and a booking the
 * club made free keeps to its kind of table when its player moves it. */
type Agent = Awaited<ReturnType<typeof signIn>>;
let sample: SampleClub; let other: SampleClub; let owner: Agent; let stripe: FakeStripe; let account: string;
beforeAll(async () => {
  sample = await prisma.$transaction(tx => createSampleClub(tx));
  other = await prisma.$transaction(tx => createSampleClub(tx));
  account = (await acceptCards(sample)).providerAccountId;
  owner = await signIn(sample.owner);
});
beforeEach(() => { stripe = useFakeStripe(); });
afterAll(() => prisma.$disconnect());

async function ok<T>(request: PromiseLike<{ status: number; body: unknown }>) {
  const response = await request;
  if (response.status >= 300) throw new Error(`${response.status} ${JSON.stringify(response.body)}`);
  return response.body as T;
}
const DAY = 86_400_000;
const manage = (path: string) => `/api/clubs/${sample.club.slug}/manage${path}`;
async function member(name: string) {
  const user = await newPerson(name);
  await prisma.clubPlayer.create({ data: { businessId: sample.club.id, userId: user.id } });
  return { user, agent: await signIn(user) };
}

describe('a membership bought ahead', () => {
  const sell = (userId: string) => ok<PlayerDetail>(owner.post(manage(`/players/${userId}/sales`)).send({ idempotencyKey: randomUUID(), item: { kind: 'PASS', passPlanId: sample.passPlan.id }, amount: 15000, note: 'Cash' }));
  const wallet = (agent: Agent) => ok<Wallet>(agent.get(`/api/clubs/${sample.club.slug}/wallet`));
  const start = (agent: Agent, passId: string, slug = sample.club.slug) => agent.post(`/api/clubs/${slug}/passes/${passId}/start`).send({});
  const refundFirst = async (userId: string) => {
    const first = await prisma.pass.findFirstOrThrow({ where: { userId, businessId: sample.club.id }, orderBy: { startsAt: 'asc' } });
    await ok(owner.post(manage(`/orders/${first.orderId}/refund`)).send({ idempotencyKey: randomUUID(), amount: 15000, reason: 'Changed their mind' }));
  };
  /** Two of the same membership, the second waiting for the first to end. */
  async function twice(name: string) {
    const holder = await member(name);
    await sell(holder.user.id); await sell(holder.user.id);
    const [first, second] = (await wallet(holder.agent)).passes;
    return { ...holder, first: first!, second: second! };
  }

  it('waits for the one before it, and can be started today once that one is refunded', async () => {
    const { user, agent, first, second } = await twice('Early Starter');
    expect(second.startsAt).toBe(first.endsAt);
    // While the first one runs there is nothing to choose.
    expect([first.startToday, second.startToday]).toEqual([null, null]);
    expect(await start(agent, second.id)).toMatchObject({ status: 409, body: { error: 'Your earlier membership of this kind is still running, so this one starts when it ends.' } });

    await refundFirst(user.id);
    const refunded = (await noticesTo(user.id)).find(notice => notice.type === 'PAYMENT_REFUNDED')!;
    expect(refunded.body).toContain(`Your next Off-peak membership starts on ${clubWhen(sample.club, new Date(second.startsAt))}. You can start it today instead, under Credits and memberships.`);
    // Nothing moved by itself: leaving it is the default.
    const [waiting, ...rest] = (await wallet(agent)).passes;
    expect(rest).toEqual([]);
    expect(waiting).toMatchObject({ id: second.id, startsAt: second.startsAt, endsAt: second.endsAt });
    expect(Math.abs(Date.parse(waiting!.startToday!.endsAt) - (Date.now() + 30 * DAY))).toBeLessThan(60_000);

    const before = Date.now();
    const [started] = (await ok<Wallet>(start(agent, second.id))).passes;
    expect(Date.parse(started!.startsAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(Date.parse(started!.startsAt)).toBeLessThanOrEqual(Date.now());
    // The same length, so it ends earlier by as much as it started earlier.
    expect(Date.parse(started!.endsAt) - Date.parse(started!.startsAt)).toBe(30 * DAY);
    expect(started!.startToday).toBeNull();
    // The dates in the message are the club's, not the server's.
    const told = (await noticesTo(user.id)).filter(notice => notice.title === 'Off-peak membership started today');
    expect(told).toHaveLength(1);
    expect(told[0]!.body).toBe(`You started your membership at ${sample.club.name} early. It now runs until ${clubWhen(sample.club, new Date(started!.endsAt))} instead of ${clubWhen(sample.club, new Date(second.endsAt))}. It doesn’t renew by itself.`);

    // A second click changes nothing and says nothing.
    expect((await ok<Wallet>(start(agent, second.id))).passes[0]).toMatchObject({ startsAt: started!.startsAt, endsAt: started!.endsAt });
    expect((await noticesTo(user.id)).filter(notice => notice.title === 'Off-peak membership started today')).toHaveLength(1);
  });

  it('starts once when the button is pressed twice at the same moment', async () => {
    const { user, agent, second } = await twice('Double Clicker');
    await refundFirst(user.id);
    const answers = await Promise.all([start(agent, second.id), start(agent, second.id), start(agent, second.id)]);
    expect(answers.map(answer => answer.status)).toEqual([200, 200, 200]);
    const pass = await prisma.pass.findUniqueOrThrow({ where: { id: second.id } });
    expect(pass.endsAt.getTime() - pass.startsAt.getTime()).toBe(30 * DAY);
    expect((await noticesTo(user.id)).filter(notice => notice.title === 'Off-peak membership started today')).toHaveLength(1);
  });

  it('is nobody else’s to start, and not through another club', async () => {
    const { user, second } = await twice('Pass Holder');
    await refundFirst(user.id);
    const stranger = await member('Pass Stranger');
    expect(await start(stranger.agent, second.id)).toMatchObject({ status: 404, body: { error: 'Membership not found' } });
    expect(await start(owner, second.id)).toMatchObject({ status: 404 });
    const holder = await signIn(user);
    expect((await start(holder, second.id, other.club.slug)).status).toBe(404);
    expect((await start(holder, 'nothing')).status).toBe(404);
    expect(await prisma.pass.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ startsAt: new Date(second.startsAt) });
  });

  it('only the next one in line can start, and never past a booking it already pays for', async () => {
    const holder = await member('Third Buyer');
    await sell(holder.user.id); await sell(holder.user.id); await sell(holder.user.id);
    await refundFirst(holder.user.id);
    const [next, last] = (await wallet(holder.agent)).passes;
    expect([Boolean(next!.startToday), last!.startToday]).toEqual([true, null]);
    expect((await start(holder.agent, last!.id)).status).toBe(409);

    // A booking near the end of the waiting membership would fall outside it.
    const startAt = new Date(Date.parse(next!.endsAt) - 2 * DAY);
    const booking = await prisma.booking.create({ data: {
      businessId: sample.club.id, outletId: sample.outlet.id, kind: 'TABLE', startAt, endAt: new Date(startAt.getTime() + 3_600_000),
      tables: { create: [{ tableId: sample.tables[3]!.id, startAt, endAt: new Date(startAt.getTime() + 3_600_000) }] },
    } });
    await prisma.place.create({ data: { businessId: sample.club.id, bookingId: booking.id, userId: holder.user.id, status: 'CONFIRMED', method: 'PASS', passId: next!.id, price: 0 } });
    const refused = await start(holder.agent, next!.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toContain('You have booked with this membership after');
    expect(refused.body.error).toContain('Cancel or move that booking first, or leave the membership as it is.');
    expect(await prisma.pass.findUniqueOrThrow({ where: { id: next!.id } })).toMatchObject({ startsAt: new Date(next!.startsAt) });
    await prisma.place.updateMany({ where: { bookingId: booking.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: 'CLUB' } });
    await prisma.booking.update({ where: { id: booking.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
    await ok(start(holder.agent, next!.id));
  });

  /** Owner decision, 2026-12-07: the holder chooses whether the ones behind it move up too. */
  describe('with more of the same waiting behind it', () => {
    const bring = (agent: Agent, passId: string) => agent.post(`/api/clubs/${sample.club.slug}/passes/${passId}/start`).send({ bringLater: true });
    const length = (pass: { startsAt: string | Date; endsAt: string | Date }) => new Date(pass.endsAt).getTime() - new Date(pass.startsAt).getTime();
    const told = async (userId: string) => (await noticesTo(userId)).filter(notice => notice.title === 'Off-peak membership started today');
    /** `count` of the same membership in a row, the first one refunded: the next can start today. */
    async function row(name: string, count: number) {
      const holder = await member(name);
      for (let sold = 0; sold < count; sold += 1) await sell(holder.user.id);
      await refundFirst(holder.user.id);
      return { ...holder, waiting: (await wallet(holder.agent)).passes };
    }

    it('says what each choice gives, and only when there is something to choose', async () => {
      const { agent, waiting: [next, last] } = await row('Chooser', 3);
      expect(last!.startToday).toBeNull();
      const { endsAt, later } = next!.startToday!;
      // Left where it is, the next one still starts on its date; brought forward, both run for 60 days from today.
      expect(later).toMatchObject({ count: 1, nextStartsAt: last!.startsAt });
      expect(Date.parse(later!.broughtEndsAt) - Date.parse(endsAt)).toBe(30 * DAY);
      expect(Math.abs(Date.parse(later!.broughtEndsAt) - (Date.now() + 60 * DAY))).toBeLessThan(60_000);
      const alone = await row('Nothing To Choose', 2);
      expect(alone.waiting[0]!.startToday).toMatchObject({ later: null });
      expect((await agent.post(`/api/clubs/${sample.club.slug}/passes/${next!.id}/start`).send({ bringLater: 'yes' })).status).toBe(400);
    });

    it('leaves the later ones where they are unless asked, as before', async () => {
      const { user, agent, waiting: [next, last] } = await row('Only This One', 3);
      const [started, after] = (await ok<Wallet>(start(agent, next!.id))).passes;
      expect(length(started!)).toBe(30 * DAY);
      expect(after).toMatchObject({ id: last!.id, startsAt: last!.startsAt, endsAt: last!.endsAt });
      expect(Date.parse(after!.startsAt)).toBeGreaterThan(Date.parse(started!.endsAt));
      expect((await told(user.id))[0]!.body).toBe(`You started your membership at ${sample.club.name} early. It now runs until ${clubWhen(sample.club, new Date(started!.endsAt))} instead of ${clubWhen(sample.club, new Date(next!.endsAt))}. It doesn’t renew by itself.`);
    });

    it('brings them forward back to back, each as long as it was, and touches no other membership', async () => {
      const { user, agent, waiting: [next, second, third] } = await row('Bring Them All', 4);
      expect(next!.startToday!.later).toMatchObject({ count: 2 });
      // Another membership of theirs, also bought twice, is none of this one's business.
      const plan = await prisma.passPlan.create({ data: { businessId: sample.club.id, name: 'Weekend month', price: 5000, durationDays: 30, tiers: { create: [{ tierId: sample.tiers.normal.id }] } } });
      for (const _ of [1, 2]) await ok(owner.post(manage(`/players/${user.id}/sales`)).send({ idempotencyKey: randomUUID(), item: { kind: 'PASS', passPlanId: plan.id }, amount: 5000, note: 'Cash' }));
      const others = () => prisma.pass.findMany({ where: { userId: user.id, planId: plan.id }, orderBy: { startsAt: 'asc' }, select: { startsAt: true, endsAt: true } });
      const untouched = await others();

      const answers = await Promise.all([bring(agent, next!.id), bring(agent, next!.id), bring(agent, next!.id)]);
      expect(answers.map(answer => answer.status)).toEqual([200, 200, 200]);
      const [a, b, c] = (await wallet(agent)).passes.filter(pass => pass.name === 'Off-peak membership');
      expect([a!.id, b!.id, c!.id]).toEqual([next!.id, second!.id, third!.id]);
      expect([length(a!), length(b!), length(c!)]).toEqual([30 * DAY, 30 * DAY, 30 * DAY]);
      expect([b!.startsAt, c!.startsAt]).toEqual([a!.endsAt, b!.endsAt]);
      expect(Math.abs(Date.parse(a!.startsAt) - Date.now())).toBeLessThan(60_000);
      expect(await others()).toEqual(untouched);
      // One message, with the club's dates, however often the button was pressed.
      const notices = await told(user.id);
      expect(notices).toHaveLength(1);
      expect(notices[0]!.body).toBe(`You started your membership at ${sample.club.name} early. It now runs until ${clubWhen(sample.club, new Date(a!.endsAt))} instead of ${clubWhen(sample.club, new Date(next!.endsAt))}. Your next 2 follow it back to back, until ${clubWhen(sample.club, new Date(c!.endsAt))} instead of ${clubWhen(sample.club, new Date(third!.endsAt))}. It doesn’t renew by itself.`);
      // Asking again, either way, changes nothing.
      await ok(bring(agent, next!.id)); await ok(start(agent, next!.id));
      expect((await wallet(agent)).passes.filter(pass => pass.name === 'Off-peak membership')).toMatchObject([{ endsAt: a!.endsAt }, { startsAt: b!.startsAt }, { endsAt: c!.endsAt }]);
      expect(await told(user.id)).toHaveLength(1);
    });

    it('is nobody else’s to bring forward', async () => {
      const { agent, waiting } = await row('Row Holder', 3);
      const stranger = await member('Row Stranger');
      expect(await bring(stranger.agent, waiting[0]!.id)).toMatchObject({ status: 404, body: { error: 'Membership not found' } });
      expect((await bring(owner, waiting[0]!.id)).status).toBe(404);
      expect((await bring(agent, 'nothing')).status).toBe(404);
      expect((await wallet(agent)).passes).toMatchObject(waiting.map(({ id, startsAt, endsAt }) => ({ id, startsAt, endsAt })));
    });

    it('refuses to bring forward a membership past a booking it already pays for, and names it', async () => {
      const { agent, waiting: [next, last] } = await row('Later Booker', 3);
      const startAt = new Date(Date.parse(last!.endsAt) - 2 * DAY);
      const booking = await prisma.booking.create({ data: {
        businessId: sample.club.id, outletId: sample.outlet.id, kind: 'TABLE', startAt, endAt: new Date(startAt.getTime() + 3_600_000),
        tables: { create: [{ tableId: sample.tables[2]!.id, startAt, endAt: new Date(startAt.getTime() + 3_600_000) }] },
      } });
      await prisma.place.create({ data: { businessId: sample.club.id, bookingId: booking.id, userId: (await prisma.pass.findUniqueOrThrow({ where: { id: last!.id } })).userId, status: 'CONFIRMED', method: 'PASS', passId: last!.id, price: 0 } });
      const refused = await bring(agent, next!.id);
      expect(refused.status).toBe(409);
      expect(refused.body.error).toContain(`Your Off-peak membership that starts on ${clubWhen(sample.club, new Date(last!.startsAt))} already pays for a booking on ${clubWhen(sample.club, startAt)}.`);
      expect(refused.body.error).toContain('Cancel or move that booking first, or start only this one today.');
      expect(refused.body.error).toContain('Brought forward it would end on ');
      // Nothing moved, not even the one that could have started.
      expect((await wallet(agent)).passes).toMatchObject([{ id: next!.id, startsAt: next!.startsAt, endsAt: next!.endsAt }, { id: last!.id, startsAt: last!.startsAt, endsAt: last!.endsAt }]);
      // Starting only this one is still theirs to choose: the later one stays and still covers its booking.
      const [started, after] = (await ok<Wallet>(start(agent, next!.id))).passes;
      expect(length(started!)).toBe(30 * DAY);
      expect(after).toMatchObject({ id: last!.id, startsAt: last!.startsAt, endsAt: last!.endsAt });
    });
  });
});

describe('an open purchase', () => {
  /** A package of this test's own, so changing it disturbs nothing else. */
  const pack = () => prisma.package.create({ data: { businessId: sample.club.id, name: `Ten hours ${randomUUID().slice(0, 8)}`, price: 12000, credits: 14400, validityDays: 180 } });
  async function buyer(item: object) {
    const user = await newPerson('Careful Buyer');
    const agent = await signIn(user);
    const order = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item }));
    return { user, agent, order };
  }
  const review = (agent: Agent, orderId: string) => agent.get(`/api/me/orders/${orderId}/checkout`);
  const pay = async (agent: Agent, orderId: string, seen?: CheckoutReview) =>
    agent.post(`/api/me/orders/${orderId}/checkout`).send({ acceptance: acceptance(seen ?? await ok<CheckoutReview>(review(agent, orderId))), idempotencyKey: retryKey() });
  /** A checkout the buyer has opened and not paid yet. */
  async function opened(agent: Agent, orderId: string) {
    const seen = await ok<CheckoutReview>(review(agent, orderId));
    const session = await ok<{ intentId: string }>(pay(agent, orderId, seen));
    const { id, providerReference } = await prisma.paymentIntent.findUniqueOrThrow({ where: { id: session.intentId } });
    return { id, stripeId: providerReference!, seen };
  }
  const arrives = (intent: { id: string; stripeId: string }) => ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(intent.stripeId), intent.id)));
  const orderNow = (id: string) => prisma.order.findUniqueOrThrow({ where: { id }, include: { refunds: true, paymentIntents: true } });
  const mine = (agent: Agent, orderId: string) => ok<OrderDetail>(agent.get(`/api/me/orders/${orderId}`));
  const PRICE_CHANGED = { status: 409, body: { code: 'PRICE_CHANGED', error: 'The price changed. Refresh to see the new price.' } };

  it('is paid as usual while the club changes nothing that is part of the deal', async () => {
    const item = await pack();
    const { user, agent, order } = await buyer({ kind: 'PACKAGE', packageId: item.id });
    expect(order).toMatchObject({ item: { kind: 'PACKAGE', packageId: item.id }, saleChange: null });
    const intent = await opened(agent, order.id);
    // A new name, description or place in the list is not a new deal.
    await prisma.package.update({ where: { id: item.id }, data: { name: 'Ten hours, renamed', description: 'Now with a description.', category: 'Tables', sortOrder: 9 } });
    expect((await mine(agent, order.id)).saleChange).toBeNull();
    expect((await review(agent, order.id)).status).toBe(200);
    await arrives(intent);
    expect(await orderNow(order.id)).toMatchObject({ status: 'PAID', refunds: [] });
    expect(await balanceOf(sample, user.id)).toBe(14400);
  });

  it('cannot be paid at the old price, and its open payment is closed at Stripe', async () => {
    const item = await pack();
    const { user, agent, order } = await buyer({ kind: 'PACKAGE', packageId: item.id });
    const intent = await opened(agent, order.id);
    await prisma.package.update({ where: { id: item.id }, data: { price: 13000 } });
    // The page says so before anyone tries to pay.
    expect(await mine(agent, order.id)).toMatchObject({ status: 'PENDING', saleChange: 'PRICE_CHANGED', item: { kind: 'PACKAGE', packageId: item.id } });
    expect(await review(agent, order.id)).toMatchObject(PRICE_CHANGED);
    expect(await pay(agent, order.id, intent.seen)).toMatchObject(PRICE_CHANGED);
    expect(stripe.intents.get(intent.stripeId)).toMatchObject({ state: 'CANCELLED' });
    expect(await orderNow(order.id)).toMatchObject({ status: 'CANCELLED', refunds: [], paymentIntents: [{ id: intent.id, status: 'CANCELLED' }] });
    expect(stripe.provider.createRefund).not.toHaveBeenCalled();
    expect(await balanceOf(sample, user.id)).toBe(0);
    // Closed, and it still says why and what to ask for again.
    expect(await mine(agent, order.id)).toMatchObject({ status: 'CANCELLED', saleChange: 'PRICE_CHANGED', item: { kind: 'PACKAGE', packageId: item.id } });
    // Starting again gives a new order at today's price.
    const again = await ok<OrderDetail>(agent.post(`/api/clubs/${sample.club.slug}/orders`).send({ item: { kind: 'PACKAGE', packageId: item.id } }));
    expect(again).toMatchObject({ status: 'PENDING', amount: 13000, saleChange: null });
    expect(again.id).not.toBe(order.id);
  });

  it('is closed the same way when what the money buys changed, or before any payment was opened', async () => {
    for (const data of [{ credits: 13000 }, { validityDays: 90 }, { usableFor: ['TABLE' as const] }]) {
      const item = await pack();
      const { agent, order } = await buyer({ kind: 'PACKAGE', packageId: item.id });
      const seen = await ok<CheckoutReview>(review(agent, order.id));
      await prisma.package.update({ where: { id: item.id }, data });
      expect(await pay(agent, order.id, seen)).toMatchObject(PRICE_CHANGED);
      expect(await orderNow(order.id)).toMatchObject({ status: 'CANCELLED', paymentIntents: [] });
    }
    const plan = await prisma.passPlan.create({ data: { businessId: sample.club.id, name: 'Morning month', price: 9000, durationDays: 30, tiers: { create: [{ tierId: sample.tiers.normal.id }] } } });
    for (const data of [{ durationDays: 20 }, { maxBookingsPerDay: 1 }, { windows: [{ weekdays: [1], startMinute: 480, endMinute: 720 }] }, { tiers: { create: [{ tierId: sample.tiers.premium.id }] } }]) {
      const { agent, order } = await buyer({ kind: 'PASS', passPlanId: plan.id });
      expect((await review(agent, order.id)).status).toBe(200);
      await prisma.passPlan.update({ where: { id: plan.id }, data });
      expect(await review(agent, order.id)).toMatchObject(PRICE_CHANGED);
    }
  });

  it('cannot be paid once the club takes it off sale', async () => {
    const item = await pack();
    const { user, agent, order } = await buyer({ kind: 'PACKAGE', packageId: item.id });
    const intent = await opened(agent, order.id);
    await prisma.package.update({ where: { id: item.id }, data: { active: false } });
    expect(await mine(agent, order.id)).toMatchObject({ saleChange: 'NO_LONGER_ON_SALE' });
    const refused = await pay(agent, order.id, intent.seen);
    expect(refused).toMatchObject({ status: 409, body: { code: 'NO_LONGER_ON_SALE', error: 'This package is no longer on sale. See what the club sells now.' } });
    expect(stripe.intents.get(intent.stripeId)).toMatchObject({ state: 'CANCELLED' });
    expect(await orderNow(order.id)).toMatchObject({ status: 'CANCELLED' });
    expect(await balanceOf(sample, user.id)).toBe(0);
  });

  it('is closed by the open page’s own check, so its form stops working', async () => {
    const item = await pack();
    const { agent, order } = await buyer({ kind: 'PACKAGE', packageId: item.id });
    const intent = await opened(agent, order.id);
    await prisma.package.update({ where: { id: item.id }, data: { price: 9900 } });
    expect(await ok<OrderDetail>(agent.post(`/api/me/orders/${order.id}/checkout/refresh`).send({}))).toMatchObject({ status: 'CANCELLED', saleChange: 'PRICE_CHANGED' });
    expect(stripe.intents.get(intent.stripeId)).toMatchObject({ state: 'CANCELLED' });
  });

  it('gets all its money back when a payment still arrives after the change, and nothing is delivered', async () => {
    for (const [data, reason] of [[{ price: 13000 }, 'the club changed its price before the payment arrived'], [{ active: false }, 'the club stopped selling it before the payment arrived']] as const) {
      const item = await pack();
      const { user, agent, order } = await buyer({ kind: 'PACKAGE', packageId: item.id });
      // The form was already open, so the browser pays Stripe without asking Courtly again.
      const intent = await opened(agent, order.id);
      await prisma.package.update({ where: { id: item.id }, data });
      await arrives(intent);
      const after = await orderNow(order.id);
      expect(after).toMatchObject({ status: 'REFUNDED', amount: 12000, refundedAmount: 12000 });
      expect(after.refunds).toMatchObject([{ amount: 12000, status: 'SUCCEEDED', reason: expect.stringContaining(reason) }]);
      expect(stripe.provider.createRefund).toHaveBeenCalledTimes(1);
      expect(await balanceOf(sample, user.id)).toBe(0);
      expect(await prisma.creditLot.count({ where: { orderId: order.id } })).toBe(0);
      expect((await noticesTo(user.id)).map(notice => notice.title)).toContain('Your S$120 is being refunded');
      stripe = useFakeStripe();
    }
    // The same when the page had already closed it: the money was taken at Stripe first.
    const item = await pack();
    const { user, agent, order } = await buyer({ kind: 'PACKAGE', packageId: item.id });
    const intent = await opened(agent, order.id);
    stripe.pay(intent.stripeId);
    await prisma.package.update({ where: { id: item.id }, data: { price: 13000 } });
    expect((await pay(agent, order.id, intent.seen)).status).toBe(409);
    expect(await orderNow(order.id)).toMatchObject({ status: 'REFUNDED', refundedAmount: 12000 });
    expect(await balanceOf(sample, user.id)).toBe(0);
  });

  it('leaves a card booking alone: its hold keeps the price it was made at', async () => {
    const { user, agent } = await member('Card Booker');
    const at = clubHour(sample, 9, 15).at;
    const booked = await ok<MyBooking>(agent.post(`/api/clubs/${sample.club.slug}/bookings`).send({ target: tableTarget(sample, at, 1), method: 'CARD', expectedPrice: 1200, idempotencyKey: retryKey() }));
    await prisma.tableTier.update({ where: { id: sample.tiers.normal.id }, data: { hourlyPrice: 1500 } });
    try {
      expect(await mine(agent, booked.orderId!)).toMatchObject({ kind: 'PLACE', amount: 1200, item: null, saleChange: null });
      const intent = await opened(agent, booked.orderId!);
      await arrives(intent);
      expect(await prisma.place.findUniqueOrThrow({ where: { id: booked.placeId } })).toMatchObject({ status: 'CONFIRMED', price: 1200, userId: user.id });
    } finally { await prisma.tableTier.update({ where: { id: sample.tiers.normal.id }, data: { hourlyPrice: 1200 } }); }
  });

  /** Owner decision, 2026-12-07: money Stripe took before the club's change is
   * honoured on the terms it was sold, however late the news reaches Courtly. */
  describe('paid at Stripe before the club changed the deal', () => {
    const second = (date = new Date()) => new Date(Math.floor(date.getTime() / 1000) * 1000);
    /** The club changes it the way clubs do: in setup. */
    const edit = (path: string, id: string, body: object) => ok(owner.patch(manage(`/${path}/${id}`)).send(body));
    const archive = (path: string, id: string) => ok(owner.delete(manage(`/${path}/${id}`)));
    /** Stripe's news of a payment it took at `paidAt`, reaching Courtly now. */
    const news = (intent: { id: string; stripeId: string }, paidAt: Date, eventId = `evt_${randomUUID()}`) =>
      ok(deliver('payment_intent.succeeded', account, succeededEvent(stripe.pay(intent.stripeId, paidAt), intent.id), { id: eventId, created: paidAt.getTime() / 1000 }));
    const changes = (packageId: string) => prisma.dealChange.findMany({ where: { packageId }, orderBy: { at: 'asc' } });
    const titles = async (userId: string) => (await noticesTo(userId)).map(notice => notice.title);
    async function open() {
      const item = await pack();
      const { user, agent, order } = await buyer({ kind: 'PACKAGE', packageId: item.id });
      return { item, user, agent, order, intent: await opened(agent, order.id) };
    }

    it('is delivered once on the terms it was sold, also when the news comes twice', async () => {
      const { item, user, agent, order, intent } = await open();
      const paidAt = second();
      await edit('packages', item.id, { price: 13000, credits: 20000 });
      // Nobody can start or confirm a payment at the old deal any more.
      expect(await review(agent, order.id)).toMatchObject(PRICE_CHANGED);
      const eventId = `evt_${randomUUID()}`;
      await news(intent, paidAt, eventId);
      await news(intent, paidAt, eventId);
      await news(intent, paidAt);
      await sweepStripePayments(stripe.provider);
      expect(await orderNow(order.id)).toMatchObject({ status: 'PAID', amount: 12000, refundedAmount: 0, refunds: [], paymentIntents: [{ id: intent.id, status: 'SUCCEEDED' }] });
      // What they were sold: 144 credits for S$120, not the new 200 for S$130.
      expect(await balanceOf(sample, user.id)).toBe(14400);
      expect(await prisma.creditLot.count({ where: { orderId: order.id } })).toBe(1);
      expect(stripe.provider.createRefund).not.toHaveBeenCalled();
      expect(await titles(user.id)).not.toContain('Your S$120 is being refunded');
    });

    it('goes back in full when Stripe took it after the change', async () => {
      const { item, user, order, intent } = await open();
      await edit('packages', item.id, { price: 13000 });
      await news(intent, new Date(second().getTime() + 2000));
      const after = await orderNow(order.id);
      expect(after).toMatchObject({ status: 'REFUNDED', refundedAmount: 12000 });
      expect(after.refunds).toMatchObject([{ amount: 12000, status: 'SUCCEEDED', reason: expect.stringContaining('the club changed its price before the payment arrived') }]);
      expect(await balanceOf(sample, user.id)).toBe(0);
      expect(await prisma.creditLot.count({ where: { orderId: order.id } })).toBe(0);
    });

    it('counts a payment at the very moment of the change as before it, and one a moment later as after', async () => {
      for (const [later, status] of [[0, 'PAID'], [1000, 'REFUNDED']] as const) {
        const { item, order, intent } = await open();
        await edit('packages', item.id, { validityDays: 90 });
        const [change] = await changes(item.id);
        const at = second(new Date(Date.now() - 60_000));
        await prisma.dealChange.update({ where: { id: change!.id }, data: { at } });
        await news(intent, new Date(at.getTime() + later));
        expect(await orderNow(order.id)).toMatchObject({ status });
        stripe = useFakeStripe();
      }
    });

    it('is delivered when the club took it off sale afterwards, a membership too', async () => {
      const { item, user, order, intent } = await open();
      const paidAt = second();
      await archive('packages', item.id);
      await news(intent, paidAt);
      expect(await orderNow(order.id)).toMatchObject({ status: 'PAID', refunds: [] });
      expect(await balanceOf(sample, user.id)).toBe(14400);

      const plan = await prisma.passPlan.create({ data: { businessId: sample.club.id, name: 'Evening month', price: 9000, durationDays: 30, tiers: { create: [{ tierId: sample.tiers.normal.id }] } } });
      const member = await buyer({ kind: 'PASS', passPlanId: plan.id });
      const attempt = await opened(member.agent, member.order.id);
      const paid = second();
      await edit('pass-plans', plan.id, { durationDays: 20, tierIds: [sample.tiers.normal.id, sample.tiers.premium.id] });
      await news(attempt, paid);
      expect(await orderNow(member.order.id)).toMatchObject({ status: 'PAID', refunds: [] });
      const pass = await prisma.pass.findFirstOrThrow({ where: { orderId: member.order.id } });
      expect(pass.endsAt.getTime() - pass.startsAt.getTime()).toBe(30 * DAY);
      expect(pass.tierIds).toEqual([sample.tiers.normal.id]);
    });

    it('is still delivered, once, after the page closed the order without reaching Stripe', async () => {
      const { item, user, agent, order, intent } = await open();
      const paidAt = second();
      stripe.pay(intent.stripeId, paidAt);
      await edit('packages', item.id, { price: 13000 });
      // The page notices the change while Stripe cannot be asked about the payment.
      vi.mocked(stripe.provider.cancelPaymentIntent).mockRejectedValueOnce(new PaymentProviderError('PROVIDER_UNAVAILABLE', { status: 503, transient: true }));
      expect(await pay(agent, order.id, intent.seen)).toMatchObject(PRICE_CHANGED);
      expect(await orderNow(order.id)).toMatchObject({ status: 'CANCELLED', refunds: [], paymentIntents: [{ status: 'REQUIRES_CONFIRMATION' }] });
      expect(await balanceOf(sample, user.id)).toBe(0);

      const eventId = `evt_${randomUUID()}`;
      await Promise.all([news(intent, paidAt, eventId), news(intent, paidAt), sweepStripePayments(stripe.provider)]);
      await news(intent, paidAt, eventId);
      await sweepStripePayments(stripe.provider);
      expect(await orderNow(order.id)).toMatchObject({ status: 'PAID', refundedAmount: 0, refunds: [], paymentIntents: [{ status: 'SUCCEEDED' }] });
      expect(await balanceOf(sample, user.id)).toBe(14400);
      expect(await prisma.creditLot.count({ where: { orderId: order.id } })).toBe(1);
      expect(stripe.provider.createRefund).not.toHaveBeenCalled();
    });

    it('is delivered at once when closing the order finds the payment at Stripe', async () => {
      const { item, user, agent, order, intent } = await open();
      stripe.pay(intent.stripeId, second());
      await edit('packages', item.id, { price: 13000 });
      await ok(agent.post(`/api/me/orders/${order.id}/checkout/refresh`).send({}));
      expect(await orderNow(order.id)).toMatchObject({ status: 'PAID', refunds: [] });
      expect(await balanceOf(sample, user.id)).toBe(14400);
    });

    it('goes back as before when Stripe does not say when it was paid', async () => {
      const { item, user, agent, order, intent } = await open();
      stripe.pay(intent.stripeId, null);
      await edit('packages', item.id, { price: 13000 });
      await ok(agent.post(`/api/me/orders/${order.id}/checkout/refresh`).send({}));
      expect(await orderNow(order.id)).toMatchObject({ status: 'REFUNDED', refundedAmount: 12000 });
      expect(await balanceOf(sample, user.id)).toBe(0);
    });

    it('follows the deal that was on sale at that moment when the club changes it more than once', async () => {
      for (const [paidAfterFirst, status] of [[false, 'PAID'], [true, 'REFUNDED']] as const) {
        const { item, order, intent } = await open();
        await edit('packages', item.id, { price: 13000 });
        await edit('packages', item.id, { price: 14000 });
        const [first, last] = await changes(item.id);
        const t = second(new Date(Date.now() - 600_000));
        await prisma.dealChange.update({ where: { id: first!.id }, data: { at: t } });
        await prisma.dealChange.update({ where: { id: last!.id }, data: { at: new Date(t.getTime() + 120_000) } });
        // Paid a minute before the first change, or a minute after it: then the
        // deal on sale was already another one, whatever came later.
        await news(intent, new Date(t.getTime() + (paidAfterFirst ? 60_000 : -60_000)));
        expect(await orderNow(order.id)).toMatchObject({ status });
        stripe = useFakeStripe();
      }
    });

    it('keeps the moment a deal ended only when the deal really ended', async () => {
      const item = await pack();
      await edit('packages', item.id, { name: 'Ten hours, renamed', description: 'Words only.', category: 'Tables' });
      expect(await changes(item.id)).toEqual([]);
      await edit('packages', item.id, { price: 13000 });
      await archive('packages', item.id);
      // Not on sale, so no deal ends: neither by an edit nor by bringing it back.
      await edit('packages', item.id, { credits: 15000 });
      await edit('packages', item.id, { active: true });
      expect((await changes(item.id)).map(change => change.before)).toEqual([
        { price: 12000, terms: [14400, 180, []] }, { price: 13000, terms: [14400, 180, []] },
      ]);
      expect((await changes(item.id)).every(change => change.businessId === sample.club.id)).toBe(true);
    });
  });
});

describe('a booking staff made for a player', () => {
  const book = async (userId: string, startAt: string, tableIndex: number, extra: object) => (await ok<{ bookings: CalendarBooking[] }>(owner.post(manage('/bookings')).send({
    kind: 'TABLE', outletId: sample.outlet.id, startAt, minutes: 60, tableIds: [sample.tables[tableIndex]!.id], weeks: 1, notes: '', for: { userId }, ...extra,
  }))).bookings[0]!;
  const quote = (agent: Agent, moving: string, target: object) => agent.post(`/api/clubs/${sample.club.slug}/quote`).send({ moving, target });
  const move = async (agent: Agent, placeId: string, input: object) => agent.post(`/api/me/bookings/${placeId}/move`).send(await reviewedMove(agent, placeId, input));
  const KEEPS = { status: 409, body: { code: 'FREE_KEEPS_KIND', error: 'This booking was made free by the club, so it stays on a Normal table. Ask the club to move it to another kind.' } };
  const normal = () => sample.tables.slice(0, 4).map(table => table.id);

  it('free: moves to any free time on its own kind of table, and to no other kind', async () => {
    const { user, agent } = await member('Free Guest');
    const date = clubHour(sample, 12, 10);
    const booking = await book(user.id, date.at, 0, { method: 'FREE' });
    const placeId = booking.places[0]!.id;
    const peak = clubHour(sample, 12, 19).at;

    // The lists offer only what the move will accept, so the map and the list agree.
    const slots = (moving?: string) => ok<TableSlots>(agent.get(`/api/public/clubs/${sample.club.slug}/outlets/${sample.outlet.id}/table-slots`).query({ date: date.date, minutes: 60, ...(moving ? { moving } : {}) }));
    const at = (list: TableSlots) => list.slots.find(slot => slot.startAt === peak)!.freeTableIds;
    expect(at(await slots())).toHaveLength(8);
    expect(at(await slots(placeId))).toEqual(normal());
    // Asking for another kind in the address changes nothing.
    expect(at(await ok<TableSlots>(agent.get(`/api/public/clubs/${sample.club.slug}/outlets/${sample.outlet.id}/table-slots`).query({ date: date.date, minutes: 60, moving: placeId, tierId: sample.tiers.private.id })))).toEqual(normal());

    // The Private table, also at the busiest time, is refused by the quote and by the move.
    expect(await quote(agent, placeId, tableTarget(sample, peak, 7))).toMatchObject(KEEPS);
    expect(await quote(agent, placeId, { ...tableTarget(sample, peak, null), tierId: sample.tiers.premium.id })).toMatchObject(KEEPS);
    expect(await move(agent, placeId, { startAt: peak, tableId: sample.tables[7]!.id, expectedPrice: 0 })).toMatchObject(KEEPS);
    expect(await move(agent, placeId, { startAt: date.at, tableId: sample.tables[4]!.id, expectedPrice: 1400 })).toMatchObject(KEEPS);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: booking.id }, include: { tables: true } })).toMatchObject({ startAt: new Date(date.at), tables: [{ tableId: sample.tables[0]!.id }] });

    // "Any free table" means one of its own kind, and it stays free.
    const any = await ok<Quote>(quote(agent, placeId, tableTarget(sample, peak, null)));
    expect(any.table).toMatchObject({ tierId: sample.tiers.normal.id });
    const before = await balanceOf(sample, user.id);
    const moved = await ok<MyBooking>(move(agent, placeId, { startAt: peak, tableId: sample.tables[2]!.id, expectedPrice: any.price }));
    expect(moved).toMatchObject({ startAt: peak, method: 'FREE', price: 0, tables: [{ number: 3, tierName: 'Normal' }] });
    expect(await balanceOf(sample, user.id)).toBe(before);

    // Staff may still move it to any kind, and then that is the kind it keeps.
    await ok(owner.post(manage(`/bookings/${booking.id}/move`)).send({ startAt: peak, tableIds: [sample.tables[7]!.id], series: false }));
    expect(await move(agent, placeId, { startAt: clubHour(sample, 12, 20).at, tableId: sample.tables[1]!.id, expectedPrice: 0 })).toMatchObject({ status: 409, body: { code: 'FREE_KEEPS_KIND', error: expect.stringContaining('stays on a Private table') } });
    expect(await ok<MyBooking>(move(agent, placeId, { startAt: clubHour(sample, 12, 20).at, tableId: null, expectedPrice: 0 }))).toMatchObject({ price: 0, tables: [{ number: 8, tierName: 'Private' }] });
  });

  it('paid by credits or at the counter: another kind is still theirs to choose', async () => {
    const { user, agent } = await member('Paying Guest');
    await prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId: user.id }, { amount: 5000, source: 'ADMIN', label: 'Test', usableFor: [], expiresAt: null }));
    const at = clubHour(sample, 13, 10).at;
    const booking = await book(user.id, at, 0, { method: 'CREDITS' });
    const moved = await ok<MyBooking>(move(agent, booking.places[0]!.id, { startAt: at, tableId: sample.tables[7]!.id, expectedPrice: 1600 }));
    expect(moved).toMatchObject({ price: 1600, tables: [{ tierName: 'Private' }] });
    expect(await balanceOf(sample, user.id)).toBe(5000 - 1600);
  });

  it('sold at a special counter price: moving it takes the difference up to the list price', async () => {
    const { user, agent } = await member('Counter Guest');
    await prisma.$transaction(tx => grantCredits(tx, { businessId: sample.club.id, userId: user.id }, { amount: 5000, source: 'ADMIN', label: 'Test', usableFor: [], expiresAt: null }));
    const booking = await book(user.id, clubHour(sample, 14, 10).at, 0, { method: 'COUNTER', price: 500 });
    const placeId = booking.places[0]!.id;
    const later = clubHour(sample, 14, 11).at;
    // Paying the 5 they already paid again is refused: the list price is 12.
    expect(await move(agent, placeId, { startAt: later, tableId: sample.tables[0]!.id, expectedPrice: 500 })).toMatchObject({ status: 409, body: { code: 'QUOTE_CHANGED' } });
    const moved = await ok<MyBooking>(move(agent, placeId, { startAt: later, tableId: sample.tables[0]!.id, expectedPrice: 1200 }));
    expect(moved).toMatchObject({ startAt: later, method: 'COUNTER', price: 1200 });
    expect(await balanceOf(sample, user.id)).toBe(5000 - 700);
  });
});
