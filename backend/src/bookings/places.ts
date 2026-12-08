import type { Business, ClubMember, Prisma, User } from '@prisma/client';
import { can } from '../access.js';
import type { Attendance } from '../contract.js';
import { recordAudit } from '../audit.js';
import { enqueueCalendarSync } from '../calendar-sync.js';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError, slotTaken } from '../http.js';
import { lockOutlets } from '../locks.js';
import { assertBundleMoveTier, lockCoachingCatalogue } from '../money/coaching-bundles.js';
import { openPlaceOrder } from '../money/orders.js';
import { ANSWER_LEAD, ANSWER_TIME, DAY, MINUTE, plus } from './availability.js';
import { endPlace, giveBack, lockBooking, placeIn, releaseExpiredHolds, reload } from './ending.js';
import { announceMove, moveBooking } from './engine.js';
import { comesBack, moveAnswerUntil, movePending, type FullBooking, type FullPlace } from './json.js';

export { moveAnswerUntil };
import {
  bookingName, bookingWhen, playerName, tellAccepted, tellCancelledAsAsked, tellCoachBooked, tellCoachConfirmed, tellCoachPlayerLeft, tellConfirmed, tellDeclined, tellGivenBack, tellMoveRefused, tellTakenOut, wasAccepted,
} from './news.js';
import { freeCoachingTable, named } from './target.js';

type Tx = Prisma.TransactionClient;
export type Actor = { club: Business; member: ClubMember; user: User };

/** What happens to one person's place after it exists: paid, answered, cancelled
 * by the club, marked present. */

/**
 * The money slice calls this when Stripe says an order for a place was paid,
 * holding lockOrder().
 * CONFIRMED: the place is now booked. GONE: it was cancelled or released first,
 * so the caller must refund the card in full.
 */
export async function confirmPaidPlace(tx: Tx, placeId: string): Promise<'CONFIRMED' | 'GONE'> {
  const found = await tx.place.findUnique({ where: { id: placeId }, select: { bookingId: true, booking: { select: { outletId: true } } } });
  if (!found) return 'GONE';
  await lockOutlets(tx, found.booking.outletId);
  const before = placeIn(await reload(tx, found.bookingId), placeId);
  // Stripe may report the same payment more than once.
  if (before.status === 'CONFIRMED') return 'CONFIRMED';
  // A hold that ran out a moment ago still has its table until it is swept.
  if (before.status !== 'AWAITING_PAYMENT') return 'GONE';
  await tx.place.update({ where: { id: placeId }, data: { status: 'CONFIRMED', holdExpiresAt: null } });
  await enqueueCalendarSync(tx, found.bookingId);
  const booking = await reload(tx, found.bookingId);
  const place = placeIn(booking, placeId);
  await tellConfirmed(tx, booking, place);
  // A coach who accepted the request hears it is paid; otherwise this is the first they hear of it.
  if (booking.kind === 'COACHING') await (await wasAccepted(tx, booking) ? tellCoachConfirmed : tellCoachBooked)(tx, booking, place);
  return 'CONFIRMED';
}

/** The booking a place at this club is in. Any other club's place is a 404. */
async function bookingOfPlace(club: Business, placeId: string) {
  const place = await prisma.place.findFirst({ where: { id: placeId, businessId: club.id }, select: { bookingId: true } });
  if (!place) throw new HttpError(404, 'Booking not found');
  return place.bookingId;
}
/** The session's own coach, or anyone with BOOKINGS. */
export function assertRunsSession(member: ClubMember, booking: { coachMemberId: string | null }) {
  if (!can(member, 'BOOKINGS') && booking.coachMemberId !== member.id) throw new HttpError(403, 'Only this session’s coach or the booking desk can do this.');
}

/** Yes to a request, or to a move someone asked for. */
export async function acceptPlace(actor: Actor, placeId: string) {
  const bookingId = await bookingOfPlace(actor.club, placeId);
  // A hold that ran out still occupies its table and coach in PostgreSQL until it
  // is let go, so a move lets go of those at its new time first. Times are judged
  // by the moment of that sweep: a hold running out later still counts.
  const swept = new Date();
  const asked = await prisma.place.findUnique({ where: { id: placeId, businessId: actor.club.id }, select: {
    moveToStartAt: true, bundlePurchaseId: true, booking: { select: { outletId: true, coachUserId: true } },
  } });
  if (asked?.moveToStartAt) {
    await releaseExpiredHolds({ outletId: asked.booking.outletId, coachUserId: asked.booking.coachUserId ?? undefined, window: { startAt: asked.moveToStartAt, endAt: plus(asked.moveToStartAt, DAY / MINUTE) } }, swept);
  }
  await retryingTransaction(async tx => {
    if (asked?.moveToStartAt && asked.bundlePurchaseId) await lockCoachingCatalogue(tx, actor.club.id);
    const booking = await lockBooking(tx, bookingId);
    const now = new Date();
    const place = placeIn(booking, placeId);
    assertRunsSession(actor.member, booking);
    if (place.moveToStartAt) return acceptMove(tx, actor, booking, place, place.moveToStartAt, now, swept);
    if (place.status !== 'REQUESTED') throw new HttpError(409, 'This request was already answered or has ended.');
    if (place.holdExpiresAt! <= now) throw new HttpError(409, 'There was no answer in time, so this request has ended.');
    const status = place.method === 'CARD' ? 'AWAITING_PAYMENT' : 'CONFIRMED';
    const updated = await tx.place.update({ where: { id: placeId }, data: {
      status, holdExpiresAt: status === 'CONFIRMED' ? null : new Date(Math.min(now.getTime() + ANSWER_TIME, booking.startAt.getTime())),
    } });
    if (status === 'AWAITING_PAYMENT') await openPlaceOrder(tx, updated, named(booking.business, bookingName(booking), booking.startAt));
    await enqueueCalendarSync(tx, bookingId);
    const after = await reload(tx, bookingId);
    await tellAccepted(tx, after, placeIn(after, placeId));
    await audit(tx, actor, after, 'BOOKING_ACCEPTED', `Accepted ${playerName(place)} for ${bookingName(booking)}, ${bookingWhen(booking)}`);
  });
  return bookingId;
}

async function acceptMove(tx: Tx, actor: Actor, booking: FullBooking, place: FullPlace, startAt: Date, now: Date, swept: Date) {
  const until = moveAnswerUntil(booking.startAt, place);
  if (!until || until <= now) throw new HttpError(409, 'There was no answer in time, so this move request has ended. The original time stays booked.');
  if (startAt <= now) throw new HttpError(409, 'The time they asked for has already passed. Please decline the move.');
  if (place.method === 'BUNDLE') await assertBundleMoveTier(tx, booking.businessId, place.bundlePurchaseId, booking.coachMember?.coachTierId ?? null);
  const minutes = (booking.endAt.getTime() - booking.startAt.getTime()) / MINUTE;
  const session = { outletId: booking.outletId, coachUserId: booking.coachUserId!, coachName: booking.coachMember!.user.name, startAt, endAt: plus(startAt, minutes), minutes, tierId: booking.coachingType?.tierId ?? null };
  // Google Calendar only hides times from players; the coach saying yes decides.
  const table = await freeCoachingTable(tx, booking.business, session, { now: swept, ignoreBookingIds: [booking.id], preferTableId: booking.tables[0]?.tableId, google: false })
    .catch(error => { throw error instanceof HttpError && error.status === 409 ? slotTaken('That time is no longer free, so this can’t be moved there. Please decline the move, or move it yourself.') : error; });
  await tx.place.update({ where: { id: place.id }, data: { moveToStartAt: null, moveRequestedAt: null } });
  await moveBooking(tx, booking, { startAt, endAt: session.endAt, tableIds: [table.id] }, now);
  const after = await announceMove(tx, booking, now, null);
  await audit(tx, actor, after, 'BOOKING_MOVED', `Accepted moving ${bookingName(booking)} with ${playerName(place)} from ${bookingWhen(booking)} to ${bookingWhen(after)}`);
}

/** No to a request, which returns everything, or to a move, which changes nothing. */
export async function declinePlace(actor: Actor, placeId: string, reason: string) {
  const bookingId = await bookingOfPlace(actor.club, placeId);
  await retryingTransaction(async tx => {
    const booking = await lockBooking(tx, bookingId);
    // After the lock, so waiting cannot change whether the move had lapsed.
    const now = new Date();
    const place = placeIn(booking, placeId);
    assertRunsSession(actor.member, booking);
    if (place.moveToStartAt) return refuseMove(tx, booking, place, reason, now, !movePending(booking, place, now));
    if (place.status !== 'REQUESTED') throw new HttpError(409, 'This request was already answered or has ended.');
    const returned = await endPlace(tx, booking, place, { by: 'CLUB', reason, everythingBack: true, actorId: actor.user.id, now });
    await tellDeclined(tx, booking, place, reason, returned);
    await audit(tx, actor, booking, 'BOOKING_DECLINED', `Declined ${playerName(place)} for ${bookingName(booking)}, ${bookingWhen(booking)}`);
  });
  return bookingId;
}
async function refuseMove(tx: Tx, booking: FullBooking, place: FullPlace, reason: string, now: Date, expired = false) {
  const asked = place.moveToStartAt!;
  await tx.place.update({ where: { id: place.id }, data: { moveToStartAt: null, moveRequestedAt: null } });
  await tellMoveRefused(tx, booking, place, asked, reason, now, expired);
}

/** A move nobody answered lapses like a request: after 24 hours, or 2 hours
 * before either start. The session itself stays as it was. */
export async function lapseMoveRequests(now = new Date(), limit = 100, until = Infinity) {
  const lead = new Date(now.getTime() + ANSWER_LEAD);
  const due = await prisma.place.findMany({
    where: { moveToStartAt: { not: null }, OR: [{ moveRequestedAt: { lte: new Date(now.getTime() - ANSWER_TIME) } }, { moveToStartAt: { lte: lead } }, { booking: { startAt: { lte: lead } } }] },
    select: { id: true, bookingId: true, moveRequestedAt: true }, take: limit,
  });
  let lapsed = 0;
  for (const { id, bookingId, moveRequestedAt } of due) {
    if (Date.now() >= until) break;
    lapsed += 1;
    await retryingTransaction(async tx => {
      const booking = await lockBooking(tx, bookingId);
      const place = placeIn(booking, id);
      const answerUntil = moveAnswerUntil(booking.startAt, place);
      if (place.moveToStartAt && place.moveRequestedAt?.getTime() === moveRequestedAt?.getTime() && (!answerUntil || answerUntil <= now)) await refuseMove(tx, booking, place, '', now, true);
    });
  }
  return lapsed;
}

/** Someone asked staff to cancel for them, so it counts as their own. The usual
 * limit decides what comes back unless staff choose to give it back, which also
 * works afterwards for a late one. `byClub` is the club taking one person out of a
 * class, which gives everything back like any cancelling by the club. A whole
 * booking or class is cancelByStaff(). */
export async function cancelPlaceByStaff(actor: Actor, placeId: string, input: { reason: string; giveBack: boolean; byClub?: boolean }) {
  const bookingId = await bookingOfPlace(actor.club, placeId);
  await retryingTransaction(async tx => {
    const booking = await lockBooking(tx, bookingId);
    // After the lock, so waiting for it cannot stretch the free cancellation time.
    const now = new Date();
    const place = placeIn(booking, placeId);
    const who = `${playerName(place)}, ${bookingName(booking)}, ${bookingWhen(booking)}`;
    if (place.status === 'CANCELLED') {
      if (!input.giveBack || !place.lateCancel) throw new HttpError(409, 'This was already cancelled.');
      const returned = await giveBack(tx, booking, place, actor.user.id, now);
      await tx.place.update({ where: { id: place.id }, data: { lateCancel: false, bundleReturned: place.bundleReturned } });
      if (returned || place.bundleReturned) await tellGivenBack(tx, booking, place, returned);
      return audit(tx, actor, booking, 'PLACE_GIVEN_BACK', `Gave back ${place.bundleReturned ? (place.bundleMinutesUsed ? 'coaching time' : 'one coaching session') : `${returned / 100} credits`} for ${who}`);
    }
    if (input.byClub) {
      if (booking.kind !== 'CLASS') throw new HttpError(409, 'Cancel the whole booking instead. The player then gets everything back.');
      const returned = await endPlace(tx, booking, place, { by: 'CLUB', reason: input.reason, everythingBack: true, actorId: actor.user.id, now });
      if (place.userId !== actor.user.id) await tellTakenOut(tx, booking, place, input.reason, returned);
      return audit(tx, actor, booking, 'PLACE_CANCELLED', `The club took out ${who}`);
    }
    if (booking.coachPayoutId && booking.kind === 'COACHING') throw paidOut();
    const inTime = comesBack(booking, place, now);
    const everythingBack = input.giveBack || inTime;
    const returned = await endPlace(tx, booking, place, { by: 'PLAYER', reason: input.reason, everythingBack, afterLimit: !inTime, actorId: actor.user.id, now });
    if (place.userId !== actor.user.id) await tellCancelledAsAsked(tx, booking, place, input.reason, { returned, late: !everythingBack });
    if (booking.kind === 'COACHING' && booking.coachUserId !== actor.user.id) await tellCoachPlayerLeft(tx, booking, place, !inTime);
    await audit(tx, actor, booking, 'PLACE_CANCELLED', `Cancelled ${who}${everythingBack ? '' : ', nothing returned'}`);
  });
  return bookingId;
}
export const paidOut = () => new HttpError(409, 'This session is already in a coach payment. Undo that payment first.');

export async function markAttendance(actor: Actor, placeId: string, attendance: Attendance) {
  const bookingId = await bookingOfPlace(actor.club, placeId);
  await retryingTransaction(async tx => {
    const booking = await lockBooking(tx, bookingId);
    const place = placeIn(booking, placeId);
    assertRunsSession(actor.member, booking);
    if (place.status !== 'CONFIRMED') throw new HttpError(409, 'Only someone with a confirmed place can be marked.');
    if (booking.startAt > new Date()) throw new HttpError(409, 'You can mark who came once it has started.');
    if (place.attendance === attendance) return;
    await tx.place.update({ where: { id: placeId }, data: { attendance } });
    // A club that does not pay for no-shows stops owing a 1-1, until corrected,
    // unless someone who looks after the money already decided it for this session.
    // The rule of the moment decides a no-show; taking one back always owes again,
    // also when the club has changed its rule since.
    const coachPayDue = attendance === 'ABSENT' ? booking.business.payCoachForLateCancel && booking.coachPayDue : place.attendance === 'ABSENT' ? true : booking.coachPayDue;
    if (booking.kind === 'COACHING' && coachPayDue !== booking.coachPayDue && !booking.coachPayoutId && !await payDecided(tx, booking)) {
      await tx.booking.update({ where: { id: bookingId }, data: { coachPayDue } });
    }
  });
  return bookingId;
}

/** The money person's own choice for one session, kept in the club's history
 * (updateBooking() writes it), so no rule applied later can undo it. */
export const COACH_PAY_CHANGED = 'COACH_PAY_CHANGED';
const payDecided = async (tx: Tx, booking: FullBooking) =>
  Boolean(await tx.businessAuditEvent.findFirst({ where: { businessId: booking.businessId, action: COACH_PAY_CHANGED, resourceType: 'CoachPay', resourceId: booking.id }, select: { id: true } }));

export const audit = (tx: Tx, actor: Actor, booking: FullBooking, action: string, summary: string) =>
  recordAudit(tx, actor.user, { businessId: actor.club.id, action, resourceType: 'Booking', resourceId: booking.id, summary });
