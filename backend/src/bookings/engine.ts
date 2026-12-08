import { Prisma, type Business, type User } from '@prisma/client';
import type { BookingTarget, CancelBookingInput, CreateBookingInput, MoveBookingInput } from '../contract.js';
import { enqueueCalendarSync } from '../calendar-sync.js';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockCoaches, lockOutlets, lockWallet } from '../locks.js';
import { lockCoachingCatalogue, redeemBundle, resizeBundlePlace } from '../money/coaching-bundles.js';
import { creditBalance, spendCredits } from '../money/credits.js';
import { formatCredits, tableName } from '../money/format.js';
import { openPlaceOrder } from '../money/orders.js';
import { usablePasses } from '../money/passes.js';
import { DAY, livePlace, MINUTE } from './availability.js';
import { endPlace, giveBack, lockBooking, placeIn, placeValue, releaseExpiredHolds, reload } from './ending.js';
import { bookingInclude, canMove, comesBack, movePending, type FullBooking, type FullPlace } from './json.js';
import { tellCoachBooked, tellCoachMoved, tellCoachPlayerLeft, tellConfirmed, tellDeskPlayerLeft, tellMoved, tellRequested } from './news.js';
import { takesCards } from './online-payment.js';
import { bookingRevision } from './review.js';
import { answerBy, assertBookableTime, cancelHoursNow, coachById, decide, listPrice, movesFree, movingOf, named, type Decision, type Moving } from './target.js';

type Tx = Prisma.TransactionClient;

/** What a player does: book, move, cancel. Staff actions are in staff.ts. */

/** How long a table or class waits for its card payment. */
export const CARD_HOLD = 15 * MINUTE;
/** Unpaid holds cost nothing, so one person may only have a few at a club. */
const MAX_UNPAID_HOLDS = 5;

export const priceChanged = (price: number) => new HttpError(409, `The price is now S$${(price / 100).toFixed(2)}. Please check it and confirm again.`, { code: 'QUOTE_CHANGED', price });

/** The club knows this person from now on. */
export const rememberPlayer = (tx: Tx, businessId: string, userId: string) => tx.clubPlayer.createMany({ data: [{ businessId, userId }], skipDuplicates: true });
/** A reminder a day ahead is pointless when the start is already closer. */
export const reminderFor = (startAt: Date, now: Date) => (startAt.getTime() - now.getTime() <= DAY ? now : null);

const placeByKey = (db: Tx | typeof prisma, businessId: string, userId: string, idempotencyKey: string) =>
  db.place.findUnique({ where: { businessId_userId_idempotencyKey: { businessId, userId, idempotencyKey } }, select: { id: true } });

export async function bookForPlayer(club: Business, user: User, input: CreateBookingInput): Promise<string> {
  const { target, idempotencyKey } = input;
  if (target.kind === 'COACHING') assertAgreed(input.agreed);
  const earlier = await placeByKey(prisma, club.id, user.id, idempotencyKey);
  if (earlier) return earlier.id;

  // Locks come before reading, so find what to lock first. decide() rechecks it.
  const now = new Date();
  const session = target.kind === 'CLASS' ? await prisma.booking.findFirst({ where: { id: target.bookingId, businessId: club.id }, select: { outletId: true } }) : null;
  const outletId = target.kind === 'CLASS' ? session?.outletId : target.outletId;
  if (!outletId) throw new HttpError(404, 'That class is no longer on.');
  const coachUserId = target.kind === 'COACHING' ? (await coachById(prisma, club, target.memberId)).userId : undefined;
  await releaseExpiredHolds(target.kind === 'CLASS' ? { bookingId: target.bookingId } : { outletId, coachUserId, window: { startAt: new Date(target.startAt), endAt: new Date(Date.parse(target.startAt) + DAY) } }, now);

  try {
    return await retryingTransaction(async tx => {
      if (target.kind === 'COACHING') await lockCoachingCatalogue(tx, club.id);
      await lockOutlets(tx, outletId);
      if (coachUserId) await lockCoaches(tx, coachUserId);
      await lockWallet(tx, club.id, user.id);
      // The first attempt of this same request may have finished meanwhile.
      const done = await placeByKey(tx, club.id, user.id, idempotencyKey);
      if (done) return done.id;
      const decision = await decide(tx, club, user, target, now);
      if (decision.price !== input.expectedPrice) throw priceChanged(decision.price);
      const bookingId = decision.kind === 'CLASS' ? decision.bookingId : await createBooking(tx, club, user, decision, now);
      const place = await takePlace(tx, club, user, bookingId, decision, input, now);
      await announce(tx, bookingId, place.id);
      return place.id;
    });
  } catch (error) {
    // The same request was sent twice at once and the other one won.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const winner = await placeByKey(prisma, club.id, user.id, idempotencyKey);
      if (winner) return winner.id;
    }
    throw error;
  }
}

async function createBooking(tx: Tx, club: Business, user: User, decision: Exclude<Decision, { kind: 'CLASS' }>, now: Date) {
  const { startAt, endAt, outletId, kind } = decision;
  const booking = await tx.booking.create({ data: {
    businessId: club.id, outletId, kind, startAt, endAt, createdById: user.id, reminderSentAt: reminderFor(startAt, now),
    ...(decision.kind === 'COACHING' ? { coachingTypeId: decision.coachingType?.id ?? null, coachHourlyPay: decision.coachHourlyPay, coachMemberId: decision.coach.memberId, coachUserId: decision.coach.userId, coachPay: decision.coachPay } : {}),
    tables: { create: [{ tableId: decision.table.id, startAt, endAt }] },
  } });
  return booking.id;
}

async function takePlace(tx: Tx, club: Business, user: User, bookingId: string, decision: Decision, input: CreateBookingInput, now: Date) {
  const { method } = input;
  const guestName = input.guest?.name ?? '';
  if (decision.kind === 'CLASS' && await tx.place.findFirst({ where: { bookingId, userId: user.id, guestName, ...livePlace(now) } })) {
    throw new HttpError(409, guestName ? `${guestName} already has a place in this class.` : 'You already have a place in this class.');
  }
  let passId: string | null = null;
  if (method === 'PASS') {
    if (decision.kind !== 'TABLE') throw new HttpError(400, 'A membership only pays for tables.');
    const passes = await usablePasses(tx, club, user.id, { tierId: decision.table.tierId, startAt: decision.startAt, minutes: decision.minutes });
    passId = (input.passId ? passes.find(pass => pass.id === input.passId) : passes[0])?.id ?? null;
    if (!passId) throw new HttpError(409, 'Your membership does not cover this booking. Please choose another way to pay.', { code: 'QUOTE_CHANGED' });
  }
  if (method === 'CARD') {
    if (!await takesCards(tx, club, decision.price)) throw new HttpError(409, 'This club cannot take card payments right now. Please use credits or contact the club.', { code: 'ONLINE_PAYMENT_UNAVAILABLE' });
    const unpaid = await tx.place.count({ where: { businessId: club.id, userId: user.id, method: 'CARD', status: { in: ['REQUESTED', 'AWAITING_PAYMENT'] }, holdExpiresAt: { gt: now } } });
    if (unpaid >= MAX_UNPAID_HOLDS) throw new HttpError(409, 'You have several bookings waiting for payment. Please pay for or cancel those first.');
  }
  let bundle = { bundlePurchaseId: null as string | null, bundleMinutesUsed: null as number | null };
  if (method === 'BUNDLE') {
    if (decision.kind !== 'COACHING') throw new HttpError(400, 'A coaching bundle only pays for 1-to-1 coaching.');
    bundle = await redeemBundle(tx, { businessId: club.id, userId: user.id }, input.bundlePurchaseId, decision.coach.tier?.id, decision.coachingType?.id ?? null, decision.minutes);
  }
  const status = decision.needsApproval ? 'REQUESTED' : method === 'CARD' ? 'AWAITING_PAYMENT' : 'CONFIRMED';
  const place = await tx.place.create({ data: {
    businessId: club.id, bookingId, userId: user.id, guestName, guestAge: input.guest?.age ?? null, status, method, passId, ...bundle,
    price: method === 'PASS' || method === 'BUNDLE' ? 0 : decision.price, cancelHours: cancelHoursNow(club, decision.kind), idempotencyKey: input.idempotencyKey,
    holdExpiresAt: status === 'REQUESTED' ? answerBy(decision.startAt, now) : status === 'AWAITING_PAYMENT' ? new Date(now.getTime() + CARD_HOLD) : null,
  } });
  await rememberPlayer(tx, club.id, user.id);
  // Credits are taken with the request, so two requests cannot spend them twice.
  if (method === 'CREDITS') await spendCredits(tx, { businessId: club.id, userId: user.id }, decision.price, place.id, null, now);
  if (status === 'AWAITING_PAYMENT') await openPlaceOrder(tx, place, named(club, describe(decision), decision.startAt));
  return place;
}
const describe = (decision: Decision) => decision.kind === 'TABLE' ? tableName(decision.table) : decision.kind === 'CLASS' ? decision.classType.name : `${decision.coachingType?.name ?? '1-1 coaching'} with ${decision.coach.name}`;

async function announce(tx: Tx, bookingId: string, placeId: string) {
  const booking = await reload(tx, bookingId);
  const place = placeIn(booking, placeId);
  if (place.status === 'REQUESTED') await tellRequested(tx, booking, place);
  // The player's own record of what they booked, which they expect by email.
  if (place.status === 'CONFIRMED') { await tellConfirmed(tx, booking, place); await enqueueCalendarSync(tx, booking.id); }
  // By card the coach hears once it is paid (confirmPaidPlace).
  if (place.status === 'CONFIRMED' && booking.kind === 'COACHING') await tellCoachBooked(tx, booking, place);
}
/** A 1-1 no longer waits for the coach's answer: the player says they have
 * checked with the coach instead (owner decision, 2026-12-08). */
function assertAgreed(agreed: boolean | undefined) {
  if (agreed !== true) throw new HttpError(400, 'Please confirm you have checked this with your coach.');
}

/* A player's own place ---------------------------------------------------- */

export async function myPlace(userId: string, placeId: string): Promise<{ booking: FullBooking; place: FullPlace }> {
  const booking = await prisma.booking.findFirst({ where: { places: { some: { id: placeId, userId } } }, include: bookingInclude });
  if (!booking) throw new HttpError(404, 'Booking not found');
  return { booking, place: placeIn(booking, placeId) };
}

export async function cancelMyPlace(user: User, placeId: string, input: CancelBookingInput) {
  const { booking: found } = await myPlace(user.id, placeId);
  await retryingTransaction(async tx => {
    const booking = await lockBooking(tx, found.id);
    const now = new Date();
    const place = placeIn(booking, placeId);
    // Pressing cancel twice is fine.
    if (place.status === 'CANCELLED') return;
    if (booking.startAt <= now) throw new HttpError(409, 'This has already started, so it can’t be cancelled here. Please contact the club.');
    const wasAgreed = place.status === 'CONFIRMED' || place.status === 'AWAITING_PAYMENT';
    const everythingBack = comesBack(booking, place, now);
    const creditsBack = everythingBack ? await placeValue(tx, place) : 0;
    if (input.revision !== bookingRevision(booking, place) || input.expectedCreditsBack !== creditsBack || input.expectedLateCancel !== !everythingBack) {
      throw new HttpError(409, 'The booking or what comes back has changed. Check the current details before cancelling.', { code: 'CHANGED_SINCE' });
    }
    await endPlace(tx, booking, place, { by: 'PLAYER', reason: '', everythingBack, actorId: null, now });
    // The coach was told about the request too, but only an agreed session needs news.
    if (booking.kind === 'COACHING' && wasAgreed) await tellCoachPlayerLeft(tx, booking, place, !everythingBack);
    if (wasAgreed) await tellDeskPlayerLeft(tx, booking, place, !everythingBack, now);
  });
}

/**
 * A player moves their own table or 1-1 at once, and may make it longer or
 * shorter (owner decision, 2026-12-08). decide() works out the new time and its
 * price with the booking itself out of the way, exactly as the quote with
 * `moving` does; the difference is taken from or returned as credits.
 */
export async function moveMyPlace(user: User, placeId: string, input: MoveBookingInput) {
  const { booking: found } = await myPlace(user.id, placeId);
  const startAt = new Date(input.startAt);
  if (found.kind === 'COACHING') assertAgreed(input.agreed);
  // What is free is judged at the moment of this sweep, so a hold running out
  // after it still counts, as it still does in PostgreSQL.
  const swept = new Date();
  await releaseExpiredHolds({ outletId: found.outletId, coachUserId: found.coachUserId ?? undefined, window: { startAt, endAt: new Date(startAt.getTime() + DAY) } }, swept);
  await retryingTransaction(async tx => {
    // A new length is priced from the coach's tier, which must not change meanwhile.
    if (found.kind === 'COACHING') await lockCoachingCatalogue(tx, found.businessId);
    const booking = await lockBooking(tx, found.id);
    const now = new Date();
    const place = placeIn(booking, placeId);
    if (input.revision !== bookingRevision(booking, place)) throw new HttpError(409, 'This booking changed while you were choosing. Check its current time before moving it.', { code: 'CHANGED_SINCE' });
    if (place.status === 'CANCELLED') throw new HttpError(409, 'This booking was cancelled.');
    if (booking.kind === 'CLASS') throw new HttpError(409, 'Classes can’t be moved. Cancel this one and book another date.');
    // Only a move asked for before moves became instant can still be waiting.
    if (movePending(booking, place, now)) throw new HttpError(409, 'You already asked to move this. Please wait for the coach to answer.');
    if (!canMove(booking, place, now)) throw new HttpError(409, 'It is too late to move this online. Please contact the club.');
    const moving = movingOf(booking, place);
    const minutes = input.minutes ?? moving.minutes;
    const sameTable = booking.kind === 'COACHING' || !input.tableId || input.tableId === booking.tables[0]!.tableId;
    if (startAt.getTime() === booking.startAt.getTime() && minutes === moving.minutes && sameTable) throw new HttpError(400, 'Please choose a different time, length or table.');
    await moveOwnPlace(tx, user, booking, place, moving, targetOf(booking, startAt, minutes, input.tableId ?? null), input.expectedPrice, now, swept);
  });
}

/** Where the move asks to go. Without a table named, a table keeps its kind. */
function targetOf(booking: FullBooking, startAt: Date, minutes: number, tableId: string | null): BookingTarget {
  const at = startAt.toISOString();
  if (booking.kind === 'COACHING') return { kind: 'COACHING', memberId: booking.coachMemberId!, outletId: booking.outletId, startAt: at, minutes };
  return { kind: 'TABLE', outletId: booking.outletId, startAt: at, minutes, tableId, tierId: tableId ? null : booking.tables[0]!.table.tierId };
}

async function moveOwnPlace(tx: Tx, user: User, booking: FullBooking, place: FullPlace, moving: Moving, target: BookingTarget, expectedPrice: number, now: Date, swept: Date) {
  const club = booking.business;
  // decide() judges what is free by the sweep's clock; how soon the new time is
  // is judged by the clock read after the locks, so waiting cannot stretch it.
  if (target.kind !== 'CLASS') assertBookableTime(club, new Date(target.startAt), now);
  const decision = await decide(tx, club, user, target, swept, moving).catch(error => {
    // The booking's own outlet exists, so a missing one was closed for bookings.
    throw error instanceof HttpError && error.message === 'Outlet not found' ? new HttpError(409, 'This outlet is no longer open for bookings. Please contact the club.') : error;
  });
  if (decision.kind === 'CLASS') throw new HttpError(409, 'Classes can’t be moved.');
  const { startAt, endAt, price } = decision;
  // A membership or free booking costs nothing, whichever of the two the person was shown.
  const freeShownAtList = decision.kind === 'TABLE' && movesFree(place.method) && expectedPrice === listPrice(club, [decision.table], startAt, decision.minutes);
  if (expectedPrice !== price && !freeShownAtList) throw priceChanged(price);
  if (decision.kind === 'TABLE' && place.method === 'PASS'
    && !(await usablePasses(tx, club, place.userId!, { tierId: decision.table.tierId, startAt, minutes: decision.minutes }, place.id)).some(pass => pass.id === place.passId)) {
    throw new HttpError(409, 'Your membership does not cover that time or table. Pick another, or cancel and book again.');
  }
  const holder = { businessId: club.id, userId: place.userId! };
  if (price > place.price) {
    const extra = price - place.price;
    if (await creditBalance(tx, holder, now) < extra) throw new HttpError(409, `This costs ${formatCredits(extra)} more than yours, and you don’t have enough credits.`, { code: 'NOT_ENOUGH_CREDITS' });
    await spendCredits(tx, holder, extra, place.id, null, now);
  } else if (price < place.price) await giveBack(tx, booking, place, null, now, place.price - price);
  // Prepaid hours by the minute: a new length takes from or gives back to the same package.
  if (place.method === 'BUNDLE' && decision.kind === 'COACHING') await resizeBundlePlace(tx, place, decision.minutes);

  const coach = decision.kind === 'COACHING' ? { memberId: decision.coach.memberId, userId: decision.coach.userId, coachPay: decision.coachPay, coachHourlyPay: decision.coachHourlyPay } : undefined;
  await moveBooking(tx, booking, { startAt, endAt, tableIds: [decision.table.id], coach }, now);
  // A move asked for long ago that nobody answered is settled by this one.
  await tx.place.update({ where: { id: place.id }, data: { price, moveToStartAt: null, moveRequestedAt: null } });
  const after = await announceMove(tx, booking, now, place.userId);
  if (booking.kind === 'COACHING') await tellCoachMoved(tx, after, booking.startAt, 1, user.id, now);
}

/** Change when and where. Tables that go are released first, because the new
 * time may be taken on them; the rest follow the booking by themselves. */
export async function moveBooking(tx: Tx, booking: FullBooking, to: { startAt: Date; endAt: Date; tableIds: string[]; coach?: { memberId: string | null; userId: string | null; coachPay: number; coachHourlyPay: number | null } }, now: Date) {
  const has = booking.tables.map(row => row.tableId);
  await tx.bookingTable.deleteMany({ where: { bookingId: booking.id, tableId: { notIn: to.tableIds } } });
  await tx.booking.update({ where: { id: booking.id }, data: {
    startAt: to.startAt, endAt: to.endAt,
    ...(to.startAt.getTime() === booking.startAt.getTime() ? {} : { reminderSentAt: reminderFor(to.startAt, now) }),
    ...(to.coach ? { coachMemberId: to.coach.memberId, coachUserId: to.coach.userId, coachPay: to.coach.coachPay, coachHourlyPay: to.coach.coachHourlyPay } : {}),
  } });
  const added = to.tableIds.filter(id => !has.includes(id));
  if (added.length) await tx.bookingTable.createMany({ data: added.map(tableId => ({ bookingId: booking.id, tableId, startAt: to.startAt, endAt: to.endAt })) });
  await enqueueCalendarSync(tx, booking.id);
}
/** Tell everyone with a place, except whoever moved it. */
export async function announceMove(tx: Tx, before: FullBooking, now: Date, moverId: string | null) {
  const booking = await reload(tx, before.id);
  for (const place of booking.places) if (place.status !== 'CANCELLED' && place.userId !== moverId) await tellMoved(tx, booking, place, before.startAt, now);
  return booking;
}

