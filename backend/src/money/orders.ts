import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Business, Order, Place, Prisma, PrismaClient, User } from '@prisma/client';
import { recordAudit } from '../audit.js';
import { confirmPaidPlace } from '../bookings/places.js';
import { clubWhen } from '../club-time.js';
import type { CounterSaleInput, CreditUse, OrderDetail, OrderItem, Sellable, TimeWindow } from '../contract.js';
import { retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockWallet } from '../locks.js';
import { notify, teamWith } from '../notify.js';
import { closeCreditLot, creditsGrantedForPlace, grantCredits, refundMark, reopenCreditLot } from './credits.js';
import { formatCredits, formatCreditUse, formatMoney } from './format.js';

type Tx = Prisma.TransactionClient;
const DAY_MS = 86_400_000;

/**
 * Purchases: what someone bought, and what they get when it is paid. Orders are
 * never deleted. Card money itself is the business of payments/, which calls
 * deliverOrder() once Stripe says an order was paid.
 */

/** The exact terms that were sold, so later catalogue edits change nothing. */
export type OrderSnapshot =
  | { kind: 'PACKAGE'; name: string; description: string; credits: number; validityDays: number | null; usableFor: CreditUse[] }
  | { kind: 'PASS'; name: string; description: string; durationDays: number; maxBookingsPerDay: number | null; windows: TimeWindow[]; tierIds: string[]; tierNames: string[] }
  | { kind: 'PLACE'; bookingId: string };
export const orderSnapshot = (order: Pick<Order, 'snapshot'>) => order.snapshot as unknown as OrderSnapshot;

/** What a club took for these orders, less what it refunded of them. Today and
 * Sales both show this, so they always agree. */
export async function moneyTaken(db: Tx | PrismaClient, where: Prisma.OrderWhereInput) {
  const { _sum } = await db.order.aggregate({ where: { AND: [where, { status: { in: ['PAID', 'REFUNDED'] } }] }, _sum: { amount: true, refundedAmount: true } });
  return (_sum.amount ?? 0) - (_sum.refundedAmount ?? 0);
}

/* ---- Called by the booking slice, inside its own transactions ------------ */

/** An unpaid card place needs a PENDING order the player can pay. Called inside
 * the booking transaction. `description` is what the receipt will say. */
export async function openPlaceOrder(tx: Tx, place: Place, description: string): Promise<Order> {
  const open = await tx.order.findFirst({ where: { placeId: place.id, status: 'PENDING' } });
  if (open && open.amount === place.price) return open;
  if (open) await cancelUnpaidPlaceOrder(tx, place.id);
  return createPlaceOrder(tx, place, description, { method: 'CARD', status: 'PENDING' });
}

/** An admin took money for this place at the counter: a PAID COUNTER order. */
export function recordCounterPlaceOrder(tx: Tx, place: Place, description: string, actorId: string): Promise<Order> {
  return createPlaceOrder(tx, place, description, { method: 'COUNTER', status: 'PAID', paidAt: new Date(), recordedById: actorId });
}

async function createPlaceOrder(
  tx: Tx, place: Place, description: string, state: Pick<Prisma.OrderUncheckedCreateInput, 'method' | 'status' | 'paidAt' | 'recordedById'>,
) {
  const { currency } = await tx.business.findUniqueOrThrow({ where: { id: place.businessId }, select: { currency: true } });
  return tx.order.create({ data: {
    ...state, businessId: place.businessId, userId: place.userId, kind: 'PLACE', placeId: place.id, description,
    amount: place.price, currency, snapshot: { kind: 'PLACE', bookingId: place.bookingId } satisfies OrderSnapshot,
  } });
}

/** The place was cancelled before it was paid. The Stripe sweep closes any open
 * payment attempt afterwards; never call Stripe here. Conditional instead of
 * locked, because the caller may already hold locks that come after the order's. */
export async function cancelUnpaidPlaceOrder(tx: Tx, placeId: string): Promise<void> {
  await tx.order.updateMany({ where: { placeId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
}

/** Money still held for a place: paid online or at the counter, not refunded or
 * on its way back, and not already turned into credits by a cheaper move.
 * Cancelling may turn at most this into credits. Money that may have gone back
 * (refundUnknown) is not held either: it must never also become credits. */
export async function moneyHeldForPlace(tx: Tx, placeId: string) {
  const order = await tx.order.findFirst({ where: { placeId, status: 'PAID' } });
  return order ? Math.max(0, order.amount - order.refundedAmount - await refundPending(tx, order.id) - await refundUnknown(tx, order.id) - await creditsGrantedForPlace(tx, placeId)) : 0;
}

/* ---- Buying a package or a membership ------------------------------------ */

async function saleTerms(tx: Tx | PrismaClient, businessId: string, item: OrderItem) {
  if (item.kind === 'PACKAGE') {
    const pack = await tx.package.findFirst({ where: { id: item.packageId, businessId, active: true } });
    if (!pack) throw new HttpError(404, 'This package is no longer on sale.');
    const snapshot: OrderSnapshot = { kind: 'PACKAGE', name: pack.name, description: pack.description, credits: pack.credits, validityDays: pack.validityDays, usableFor: pack.usableFor };
    return { kind: item.kind, packageId: pack.id, description: pack.name, price: pack.price, snapshot };
  }
  const plan = await tx.passPlan.findFirst({ where: { id: item.passPlanId, businessId, active: true }, include: { tiers: { include: { tier: true }, orderBy: { tier: { sortOrder: 'asc' } } } } });
  if (!plan) throw new HttpError(404, 'This membership is no longer on sale.');
  const snapshot: OrderSnapshot = {
    kind: 'PASS', name: plan.name, description: plan.description, durationDays: plan.durationDays, maxBookingsPerDay: plan.maxBookingsPerDay,
    windows: plan.windows as unknown as TimeWindow[], tierIds: plan.tiers.map(row => row.tierId), tierNames: plan.tiers.map(row => row.tier.name),
  };
  return { kind: item.kind, passPlanId: plan.id, description: plan.name, price: plan.price, snapshot };
}

/** What buying the same again asks for. Null for a place. */
export const orderItem = (order: Pick<Order, 'packageId' | 'passPlanId'>): OrderItem | null =>
  order.packageId ? { kind: 'PACKAGE', packageId: order.packageId } : order.passPlanId ? { kind: 'PASS', passPlanId: order.passPlanId } : null;

/**
 * The deal: the price and what the money buys. This is the one list of what
 * counts as it. A new name, description, category or place in the list does not.
 */
export type Deal = { price: number; terms: unknown[] };
const dealOf = (price: number, terms: OrderSnapshot): Deal => ({ price, terms: terms.kind === 'PACKAGE' ? [terms.credits, terms.validityDays, [...terms.usableFor].sort()]
  : terms.kind === 'PASS' ? [terms.durationDays, terms.maxBookingsPerDay, terms.windows, [...terms.tierIds].sort()] : [] });
const sameDeal = (one: Deal, other: Deal) => one.price === other.price && isDeepStrictEqual(one.terms, other.terms);
const itemRef = (item: OrderItem) => (item.kind === 'PACKAGE' ? { packageId: item.packageId } : { passPlanId: item.passPlanId });

/** The deal a package or membership is on sale at now, or null when it is not on sale. */
export async function dealOnSale(tx: Tx | PrismaClient, businessId: string, item: OrderItem): Promise<Deal | null> {
  try { const now = await saleTerms(tx, businessId, item); return dealOf(now.price, now.snapshot); }
  catch (error) { if (error instanceof HttpError && error.status === 404) return null; throw error; }
}

/**
 * Whoever edits or archives a package or membership reads dealOnSale() first and
 * calls this last, in the same transaction. When the deal it was on sale at is
 * over, that deal and this moment are kept, so a payment Stripe took before now
 * can still be honoured: see dealStoodAt().
 */
export async function endedDeal(tx: Tx, businessId: string, item: OrderItem, before: Deal | null) {
  if (!before) return;
  const now = await dealOnSale(tx, businessId, item);
  if (now && sameDeal(now, before)) return;
  await tx.dealChange.create({ data: { businessId, ...itemRef(item), before: before as unknown as Prisma.InputJsonValue, at: new Date() } });
}

/**
 * Whether the club was still selling this order's deal at `at`: the first change
 * recorded at or after that moment ended exactly this deal. A change nobody
 * recorded (from before Courtly kept them) answers false, which means a refund.
 */
export async function dealStoodAt(tx: Tx | PrismaClient, order: Pick<Order, 'businessId' | 'amount' | 'snapshot' | 'packageId' | 'passPlanId'>, at: Date) {
  const item = orderItem(order);
  if (!item) return false;
  const ended = await tx.dealChange.findFirst({ where: { businessId: order.businessId, ...itemRef(item), at: { gte: at } }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
  return Boolean(ended) && sameDeal(ended!.before as unknown as Deal, dealOf(order.amount, orderSnapshot(order)));
}

/**
 * An open purchase does not keep an old deal. When the club has since changed
 * the deal or taken the item off sale, the unpaid order can no longer be paid.
 * Money that still arrives for it goes back, unless Stripe took it while the
 * deal still stood. Hold lockOrder() when acting on the answer.
 */
export async function saleChange(tx: Tx | PrismaClient, order: Pick<Order, 'businessId' | 'method' | 'amount' | 'snapshot' | 'packageId' | 'passPlanId'>): Promise<OrderDetail['saleChange']> {
  const item = orderItem(order);
  if (!item || order.method !== 'CARD') return null;
  const now = await dealOnSale(tx, order.businessId, item);
  if (!now) return 'NO_LONGER_ON_SALE';
  return sameDeal(now, dealOf(order.amount, orderSnapshot(order))) ? null : 'PRICE_CHANGED';
}
export const saleChangeWords = (change: NonNullable<OrderDetail['saleChange']>, kind: Order['kind']) => change === 'PRICE_CHANGED'
  ? 'The price changed. Refresh to see the new price.'
  : `This ${kind === 'PASS' ? 'membership' : 'package'} is no longer on sale. See what the club sells now.`;

export async function sellable(tx: Tx, businessId: string): Promise<Sellable> {
  const onSale = { where: { businessId, active: true }, orderBy: [{ sortOrder: 'asc' as const }, { name: 'asc' as const }] };
  const [packages, plans] = await Promise.all([tx.package.findMany(onSale), tx.passPlan.findMany({ ...onSale, include: { tiers: { select: { tierId: true } } } })]);
  return {
    packages: packages.map(({ id, name, description, category, price, credits, validityDays, usableFor }) => ({ id, name, description, category, price, credits, validityDays, usableFor })),
    passPlans: plans.map(({ id, name, description, price, durationDays, maxBookingsPerDay, windows, tiers }) => ({
      id, name, description, price, durationDays, maxBookingsPerDay, windows: windows as unknown as TimeWindow[], tierIds: tiers.map(tier => tier.tierId),
    })),
  };
}

/** A player wants to buy online. Asking again on the same terms answers the
 * same order, so going back and forth does not pile up unpaid ones. */
export function openOrder(club: Business, userId: string, item: OrderItem) {
  return retryingTransaction(async tx => {
    await lockWallet(tx, club.id, userId);
    const { price, snapshot, ...terms } = await saleTerms(tx, club.id, item);
    if (!price) throw new HttpError(409, 'The club gives this one out itself. Please ask at the counter.');
    const earlier = await tx.order.findMany({ where: {
      businessId: club.id, userId, status: 'PENDING', method: 'CARD',
      ...(item.kind === 'PACKAGE' ? { packageId: item.packageId } : { passPlanId: item.passPlanId }),
    }, orderBy: { createdAt: 'desc' } });
    const same = earlier.find(order => order.amount === price && order.currency === club.currency && isDeepStrictEqual(order.snapshot, snapshot));
    await tx.order.updateMany({ where: { id: { in: earlier.filter(order => order !== same).map(order => order.id) }, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    // Touched, so the clean-up of abandoned orders starts counting again.
    if (same) return tx.order.update({ where: { id: same.id }, data: { updatedAt: new Date() } });
    return tx.order.create({ data: { ...terms, snapshot, businessId: club.id, userId, method: 'CARD', amount: price, currency: club.currency } });
  });
}

/** Staff sold or gave it at the counter, so it is paid and delivered at once. */
export function recordCounterSale(club: Business, userId: string, sale: CounterSaleInput, actor: User) {
  return retryingTransaction(async tx => {
    await assertPlayer(tx, club.id, userId);
    if (await alreadyDone(tx, club.id, sale.idempotencyKey)) return;
    const { price: _price, snapshot, ...terms } = await saleTerms(tx, club.id, sale.item);
    const paidAt = new Date();
    const order = await tx.order.create({ data: {
      ...terms, snapshot, businessId: club.id, userId, method: 'COUNTER', status: 'PAID', amount: sale.amount, currency: club.currency,
      note: sale.note, recordedById: actor.id, paidAt,
    } });
    await deliverOrder(tx, order, paidAt);
    const player = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
    await recordAudit(tx, actor, {
      businessId: club.id, action: 'COUNTER_SALE', resourceType: 'Order', resourceId: order.id,
      summary: `Sold ${order.description} to ${player.name} at the counter for ${formatMoney(order.amount, order.currency)}`,
    });
  });
}

/** Claims a staff write's key in the same transaction as the change. A second
 * try waits for the first to finish and then finds its key taken. */
export async function alreadyDone(tx: Tx, businessId: string, idempotencyKey: string | undefined) {
  if (!idempotencyKey) return false;
  return (await tx.staffWrite.createMany({ data: [{ businessId, idempotencyKey }], skipDuplicates: true })).count === 0;
}

/** A keyed action also remembers its input and result. The unique receipt
 * serializes concurrent tries, including actions aimed at different resources. */
export async function claimStaffWrite(tx: Tx, businessId: string, idempotencyKey: string, request: unknown, resultId: string) {
  const requestHash = createHash('sha256').update(JSON.stringify(request)).digest('hex');
  const { count } = await tx.staffWrite.createMany({ data: [{ businessId, idempotencyKey, requestHash, resultId }], skipDuplicates: true });
  if (count) return { replay: false, resultId };
  const original = await tx.staffWrite.findUniqueOrThrow({ where: { businessId_idempotencyKey: { businessId, idempotencyKey } } });
  if (original.requestHash !== requestHash || !original.resultId) throw new HttpError(409, 'This request was already used for a different change. Start a new action.');
  return { replay: true, resultId: original.resultId };
}

export async function assertPlayer(tx: Tx, businessId: string, userId: string) {
  const player = await tx.clubPlayer.findUnique({ where: { businessId_userId: { businessId, userId } } });
  if (!player) throw new HttpError(404, 'Player not found');
  return player;
}

/* ---- Paid ---------------------------------------------------------------- */

/**
 * Give the buyer what a paid order promised: credits, a pass, or their place.
 * GONE means it can no longer be given and the caller must return the money.
 * The caller holds lockOrder() unless it has just created the order, and marks
 * the order PAID afterwards: a cancellation updates the place and then its
 * order, so doing it in the same sequence keeps the two from deadlocking.
 */
export async function deliverOrder(tx: Tx, order: Order, paidAt: Date): Promise<'DELIVERED' | 'GONE'> {
  if (order.kind === 'PLACE') return await confirmPaidPlace(tx, order.placeId!) === 'CONFIRMED' ? 'DELIVERED' : 'GONE';
  const holder = { businessId: order.businessId, userId: order.userId! };
  await lockWallet(tx, holder.businessId, holder.userId);
  await tx.clubPlayer.createMany({ data: [holder], skipDuplicates: true });
  const club = await tx.business.findUniqueOrThrow({ where: { id: order.businessId } });
  const terms = orderSnapshot(order);
  let news: { type: 'CREDITS_ADDED' | 'PASS_ADDED'; title: string; body: string };
  if (terms.kind === 'PACKAGE') {
    const expiresAt = terms.validityDays === null ? null : new Date(paidAt.getTime() + terms.validityDays * DAY_MS);
    await grantCredits(tx, holder, { amount: terms.credits, source: 'PACKAGE', label: terms.name, usableFor: terms.usableFor, expiresAt, orderId: order.id, actorId: order.recordedById });
    const limit = formatCreditUse(terms.usableFor);
    news = {
      type: 'CREDITS_ADDED', title: `${formatCredits(terms.credits)} added`,
      body: `You have ${terms.name} at ${club.name}.${limit && ` ${limit}.`} ${expiresAt ? `Use the credits by ${clubWhen(club, expiresAt)}.` : 'The credits don’t expire.'}`,
    };
  } else if (terms.kind === 'PASS') {
    // Buying the same membership early adds time instead of wasting days.
    const current = await tx.pass.findFirst({ where: { ...holder, planId: order.passPlanId!, cancelledAt: null, endsAt: { gt: paidAt } }, orderBy: { endsAt: 'desc' } });
    const startsAt = current?.endsAt ?? paidAt;
    const endsAt = new Date(startsAt.getTime() + terms.durationDays * DAY_MS);
    await tx.pass.create({ data: {
      ...holder, planId: order.passPlanId!, orderId: order.id, name: terms.name, tierIds: terms.tierIds, windows: terms.windows,
      maxBookingsPerDay: terms.maxBookingsPerDay, startsAt, endsAt,
    } });
    news = {
      type: 'PASS_ADDED', title: `${terms.name} is yours`,
      body: `Your membership at ${club.name} runs ${current ? `from ${clubWhen(club, startsAt)} ` : ''}until ${clubWhen(club, endsAt)}. It doesn’t renew by itself.`,
    };
  } else throw new HttpError(500, 'This order has no terms to deliver.');
  // A card buyer gets a receipt by email, which is enough.
  await notify(tx, [holder.userId], { ...news, businessId: club.id, href: '/wallet', email: order.method === 'COUNTER' ? { key: `order-added:${order.id}`, actionLabel: 'See your credits', essential: true } : null });
  if (order.method === 'CARD') {
    const buyer = await tx.user.findUniqueOrThrow({ where: { id: holder.userId }, select: { name: true } });
    await notify(tx, await teamWith(tx, club.id, 'MONEY', holder.userId), {
      type: 'PAYMENT_RECEIVED', businessId: club.id, title: `${buyer.name} bought ${order.description}`,
      body: `${formatMoney(order.amount, order.currency)} was paid online.`, href: `/manage/${club.slug}/orders`, email: null,
    });
  }
  return 'DELIVERED';
}

/* ---- Refunds ------------------------------------------------------------- */

/** Refunds that belong to this order's own money. A second payment by accident
 * is returned in full and never counts against what the order cost. */
export const DUPLICATE_PAYMENT = 'DUPLICATE_PAYMENT';
export const ownRefunds = (orderId: string): Prisma.PaymentRefundWhereInput => ({
  orderId, OR: [{ paymentIntentId: null }, { paymentIntent: { OR: [{ failureCode: null }, { failureCode: { not: DUPLICATE_PAYMENT } }] } }],
});
/** A refund Courtly could no longer ask Stripe about, because the club's Stripe
 * account was disconnected or replaced while it was on its way. Nobody here
 * knows whether the money went back, so what it took is never returned on a
 * guess, and it counts as standing until Stripe says otherwise. */
export const REFUND_OUTCOME_UNKNOWN = 'OUTCOME_UNKNOWN';
export const unknownRefund = { status: 'FAILED', failureCode: REFUND_OUTCOME_UNKNOWN } satisfies Prisma.PaymentRefundWhereInput;
export async function refundUnknown(tx: Tx, orderId: string) {
  const total = await tx.paymentRefund.aggregate({ where: { ...ownRefunds(orderId), ...unknownRefund }, _sum: { amount: true } });
  return total._sum.amount ?? 0;
}
export async function refundPending(tx: Tx, orderId: string) {
  const total = await tx.paymentRefund.aggregate({ where: { ...ownRefunds(orderId), status: 'PENDING' }, _sum: { amount: true } });
  return total._sum.amount ?? 0;
}

/** Every lot this order's money turned into. A cancelled card booking becomes
 * credits too, and refunding the card afterwards has to find those. */
export const orderLots = (order: Pick<Order, 'id' | 'businessId' | 'placeId'>): Prisma.CreditLotWhereInput => ({
  businessId: order.businessId,
  OR: [{ orderId: order.id }, ...(order.placeId ? [{ source: 'REFUND' as const, entries: { some: { reason: 'GRANT' as const, placeId: order.placeId } } }] : [])],
});

/** Take back what is left of what the order gave: its unused credits or pass.
 * `refundId` names the refund doing it, so its failure can return exactly this. */
export async function takeBackOrder(tx: Tx, order: Order, actorId: string | null, refundId: string | null = null) {
  if (!order.userId) return;
  await lockWallet(tx, order.businessId, order.userId);
  const note = refundId ? refundMark(refundId) : '';
  for (const lot of await tx.creditLot.findMany({ where: orderLots(order), select: { id: true } })) await closeCreditLot(tx, lot.id, 'REVOKE', actorId, note);
  await tx.pass.updateMany({ where: { orderId: order.id, cancelledAt: null }, data: { cancelledAt: new Date() } });
}

/**
 * This refund failed, so the buyer gets back the credits it took. Credits that
 * came back after an earlier refund went through are among those. The pass only
 * reopens when no other refund still stands, because that one ended it.
 * The caller runs this once, when the refund stops being pending.
 */
export async function giveBackOrder(tx: Tx, order: Order, refundId: string, options: { otherRefundStands: boolean }) {
  if (!order.userId) return;
  await lockWallet(tx, order.businessId, order.userId);
  const lots = await tx.creditLot.findMany({ where: orderLots(order), select: { id: true } });
  const mark = refundMark(refundId);
  const marked = await tx.creditEntry.count({ where: { lotId: { in: lots.map(lot => lot.id) }, reason: 'REVOKE', note: mark } });
  // Refunds asked for before 5.4.2 left no mark. With no other refund standing,
  // everything still taken back was theirs.
  const legacy = !marked && !options.otherRefundStands;
  for (const lot of lots) await reopenCreditLot(tx, lot.id, legacy ? null : mark);
  if (!options.otherRefundStands) await tx.pass.updateMany({ where: { orderId: order.id }, data: { cancelledAt: null } });
}

/** Bring the order in line with the refunds that have gone through. */
export async function settleRefunds(tx: Tx, order: Order) {
  const total = await tx.paymentRefund.aggregate({ where: { ...ownRefunds(order.id), status: 'SUCCEEDED' }, _sum: { amount: true } });
  const refundedAmount = Math.min(order.amount, total._sum.amount ?? 0);
  return tx.order.update({ where: { id: order.id }, data: { refundedAmount, ...(refundedAmount >= order.amount ? { status: 'REFUNDED' as const } : {}) } });
}
