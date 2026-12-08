import type { CancelledBy, Prisma } from '@prisma/client';
import { enqueueCalendarSync } from '../calendar-sync.js';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockCoaches, lockOrder, lockOutlets, lockWallet } from '../locks.js';
import { creditsHeldByPlace, creditsReturnedForPlace, creditsSpentOnPlace, grantCredits, returnCredits } from '../money/credits.js';
import { cancelUnpaidPlaceOrder, moneyHeldForPlace, refundPending } from '../money/orders.js';
import { expiredHold, type Db, type Interval } from './availability.js';
import { bookingInclude, type FullBooking, type FullPlace } from './json.js';
import { bookingName, bookingWhen, tellRequestExpired, tellUnpaid } from './news.js';

type Tx = Prisma.TransactionClient;

/**
 * Lock everything these bookings touch, in the agreed order, then read them.
 * Every change to a booking holds its outlet lock, so what this returns stays
 * true until the transaction ends. Answers in the order of `bookingIds`.
 */
export async function lockBookings(tx: Tx, bookingIds: string[], also: { coachUserIds?: string[]; walletUserIds?: string[] } = {}): Promise<FullBooking[]> {
  const orders = await tx.order.findMany({ where: { status: 'PENDING', place: { bookingId: { in: bookingIds } } }, select: { id: true }, orderBy: { id: 'asc' } });
  for (const order of orders) await lockOrder(tx, order.id);
  // A booking never changes outlet, so this is safe to read before the lock.
  const outlets = await tx.booking.findMany({ where: { id: { in: bookingIds } }, select: { outletId: true } });
  await lockOutlets(tx, ...outlets.map(row => row.outletId));
  const rows = await tx.booking.findMany({ where: { id: { in: bookingIds } }, include: bookingInclude });
  await lockCoaches(tx, ...rows.flatMap(row => row.coachUserId ?? []), ...(also.coachUserIds ?? []));
  for (const businessId of new Set(rows.map(row => row.businessId))) {
    await lockWallet(tx, businessId, ...rows.filter(row => row.businessId === businessId).flatMap(row => row.places.flatMap(place => place.userId ?? [])), ...(also.walletUserIds ?? []));
  }
  return bookingIds.flatMap(id => rows.find(row => row.id === id) ?? []);
}
export async function lockBooking(tx: Tx, bookingId: string, also?: Parameters<typeof lockBookings>[2]) {
  const [booking] = await lockBookings(tx, [bookingId], also);
  if (!booking) throw new HttpError(404, 'Booking not found');
  return booking;
}
export const reload = (tx: Tx, bookingId: string) => tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: bookingInclude });
export const placeIn = (booking: FullBooking, placeId: string) => {
  const place = booking.places.find(candidate => candidate.id === placeId);
  if (!place) throw new HttpError(404, 'Booking not found');
  return place;
};

/** What ending a place with everything returned gives back, in credit cents:
 * the credits and money still in it, and never more than it costs. */
export async function placeValue(db: Db, place: Pick<FullPlace, 'id' | 'userId' | 'status' | 'lateCancel' | 'price'>) {
  if (!place.userId || !place.price || (place.status !== 'CONFIRMED' && place.status !== 'REQUESTED' && !place.lateCancel)) return 0;
  const tx = db as Tx;
  return Math.min(place.price, await creditsHeldByPlace(tx, place.id) + await moneyHeldForPlace(tx, place.id));
}

/** What its owner got back for a place: credits when it was cancelled, and money
 * the club refunded. What a cheaper move returned before is not counted, so the
 * amount is the one that belongs to the price on the booking. */
export async function placeReturned(db: Db, place: Pick<FullPlace, 'id' | 'userId' | 'status' | 'lateCancel' | 'price'>) {
  if (!place.userId || !place.price) return { credits: 0, money: 0 };
  const tx = db as Tx;
  const paid = await tx.order.findMany({ where: { placeId: place.id, status: { in: ['PAID', 'REFUNDED'] } }, select: { id: true, amount: true, refundedAmount: true } });
  let money = 0;
  for (const order of paid) money += order.refundedAmount + await refundPending(tx, order.id);
  if (place.status !== 'CANCELLED' || place.lateCancel) return { credits: 0, money };
  const byMove = Math.max(0, await creditsSpentOnPlace(tx, place.id) + paid.reduce((sum, order) => sum + order.amount, 0) - place.price);
  return { credits: Math.max(0, await creditsReturnedForPlace(tx, place.id) - byMove), money };
}

/** Return credits to the lots they came from, and turn money that was paid into
 * credits that never expire. `part` is the difference of a cheaper move; without
 * it the place ends and everything goes. Answers how much came back. */
export async function giveBack(tx: Tx, booking: FullBooking, place: FullPlace, actorId: string | null, now: Date, part?: number) {
  if (part === undefined && place.bundlePurchaseId && !place.bundleReturned) {
    await tx.coachingBundlePurchase.update({ where: { id: place.bundlePurchaseId }, data: place.bundleMinutesUsed === null ? { remaining: { increment: 1 } } : { remainingMinutes: { increment: place.bundleMinutesUsed } } });
    place.bundleReturned = true;
  }
  const amount = part ?? await placeValue(tx, place);
  if (!place.userId || amount <= 0) return 0;
  const holder = { businessId: place.businessId, userId: place.userId };
  const returned = await returnCredits(tx, holder, place.id, { amount, actorId, now });
  const paid = place.orders.find(order => order.status === 'PAID');
  // Money already refunded, or on its way back, cannot also become credits.
  const rest = paid ? Math.min(amount - returned, await moneyHeldForPlace(tx, place.id)) : 0;
  if (rest > 0) await grantCredits(tx, holder, {
    amount: rest, source: 'REFUND', label: `From ${bookingName(booking)}, ${bookingWhen(booking)}`, expiresAt: null, placeId: place.id, actorId,
    // Names the payment it came from, so refunding that payment takes it back.
    orderId: part === undefined && !paid!.creditLot ? paid!.id : null,
  });
  return returned + Math.max(0, rest);
}

/**
 * The one way a place ends. The caller holds lockBookings() and has decided who
 * ended it and whether everything comes back. Frees the table and coach when
 * nobody is left in a table booking or 1-1. `afterLimit` is a player's own
 * cancelling past the free time, which can still pay the coach even when staff
 * give the player everything back; it is `!everythingBack` unless said.
 */
export async function endPlace(tx: Tx, booking: FullBooking, place: FullPlace, ending: { by: CancelledBy; reason: string; everythingBack: boolean; afterLimit?: boolean; actorId: string | null; now: Date }) {
  if (place.status === 'CANCELLED') return 0;
  const { now } = ending;
  if (place.status === 'AWAITING_PAYMENT') await cancelUnpaidPlaceOrder(tx, place.id);
  const returned = ending.everythingBack ? await giveBack(tx, booking, place, ending.actorId, now) : 0;
  const late = !ending.everythingBack;
  await tx.place.update({ where: { id: place.id }, data: {
    status: 'CANCELLED', bundleReturned: place.bundleReturned, cancelledAt: now, cancelledBy: ending.by, cancelReason: ending.reason, lateCancel: late, holdExpiresAt: null, moveToStartAt: null, moveRequestedAt: null,
  } });
  const othersLeft = booking.places.some(other => other.id !== place.id && other.status !== 'CANCELLED');
  if (booking.kind !== 'CLASS' && !othersLeft) {
    // Giving a late cancellation back is between the player and the club; the coach's pay follows the time.
    await endBooking(tx, booking, { ...ending, stillPaysCoach: (ending.afterLimit ?? late) && booking.business.payCoachForLateCancel });
  } else await enqueueCalendarSync(tx, booking.id);
  place.status = 'CANCELLED';
  return returned;
}

/** Release the tables and the coach. Its places must have ended already. */
export async function endBooking(tx: Tx, booking: FullBooking, ending: { reason: string; actorId: string | null; now: Date; stillPaysCoach?: boolean }) {
  await tx.booking.update({ where: { id: booking.id }, data: {
    status: 'CANCELLED', cancelledAt: ending.now, cancelledById: ending.actorId, cancelReason: ending.reason,
    ...(ending.stillPaysCoach ? {} : { coachPayDue: false }),
  } });
  await enqueueCalendarSync(tx, booking.id);
}

/**
 * Let go of requests nobody answered, places nobody paid for and moves nobody
 * answered. The background job sweeps everything; before someone books, the
 * times they want are swept too, because the job may run only every half hour.
 */
export async function releaseExpiredHolds(scope: { outletId?: string; coachUserId?: string; /** Every coach whose time is about to be written. */ coachUserIds?: string[]; bookingId?: string; window?: Interval } = {}, now = new Date(), limit = 100, until = Infinity) {
  const overlap = scope.window ? { startAt: { lt: scope.window.endAt }, endAt: { gt: scope.window.startAt } } : {};
  const coachUserIds = [...new Set([...(scope.coachUserId ? [scope.coachUserId] : []), ...(scope.coachUserIds ?? [])])];
  const expired = await prisma.place.findMany({
    where: { ...expiredHold(now), booking: {
      ...overlap, ...(scope.bookingId ? { id: scope.bookingId } : {}),
      ...(scope.outletId || coachUserIds.length ? { OR: [...(scope.outletId ? [{ outletId: scope.outletId }] : []), ...(coachUserIds.length ? [{ coachUserId: { in: coachUserIds } }] : [])] } : {}),
    } }, select: { id: true, bookingId: true }, orderBy: { holdExpiresAt: 'asc' }, take: limit,
  });
  let released = 0;
  for (const { id, bookingId } of expired) {
    // A background pass leaves the rest for the next one rather than starve the jobs after it.
    if (Date.now() >= until) break;
    released += await retryingTransaction(async tx => {
      const booking = await lockBooking(tx, bookingId);
      const place = placeIn(booking, id);
      // Answered or paid while we waited for the lock.
      if (!place.holdExpiresAt || place.holdExpiresAt > now) return 0;
      const wasRequest = place.status === 'REQUESTED';
      const returned = await endPlace(tx, booking, place, { by: 'SYSTEM', reason: wasRequest ? 'Not answered in time' : 'Not paid in time', everythingBack: true, actorId: null, now });
      if (wasRequest) await tellRequestExpired(tx, booking, place, returned); else await tellUnpaid(tx, booking, place);
      return 1;
    });
  }
  return released;
}
