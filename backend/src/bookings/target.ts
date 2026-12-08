import type { Business, ClassType, CoachTier, CoachingType, User } from '@prisma/client';
import type { BookingTarget, Quote } from '../contract.js';
import { clubWhen } from '../club-time.js';
import { HttpError, slotTaken } from '../http.js';
import { availableBundles, currentBundleOffer } from '../money/coaching-bundles.js';
import { creditBalance } from '../money/credits.js';
import { judgePasses } from '../money/passes.js';
import { passJson } from '../money/wallet.js';
import { coachedTerms, hourlyAmount, SLOT_MINUTES, tablePrice } from '../pricing.js';
import {
  ANSWER_LEAD, ANSWER_TIME, during, earliestStart, HOUR, MINUTE, isBookableTime, isOnGrid, livePlace, loadCommitments, loadOutletTimes, overlaps, plus, type Db, type PricedTable,
} from './availability.js';
import { bookingBrief } from './json.js';
import { takesCards } from './online-payment.js';

/** A booking a player could make right now, fully worked out. */
export type Decision = {
  price: number; startAt: Date; endAt: Date; outletId: string;
  needsApproval: Quote['needsApproval'];
} & (
  | { kind: 'TABLE'; table: PricedTable; minutes: number }
  | { kind: 'CLASS'; bookingId: string; classType: ClassType }
  | { kind: 'COACHING'; table: PricedTable; coachingType: CoachingType | null; minutes: number; coachHourlyPay: number | null; coach: { memberId: string; userId: string; name: string; tier: CoachTier | null }; coachPay: number });

const CANCEL_HOURS = { TABLE: 'tableCancelHours', CLASS: 'classCancelHours', COACHING: 'coachingCancelHours' } as const;
type CancelRules = Pick<Business, (typeof CANCEL_HOURS)[keyof typeof CANCEL_HOURS]>;
export const cancelHoursNow = (club: CancelRules, kind: keyof typeof CANCEL_HOURS) => club[CANCEL_HOURS[kind]];
/** Last moment to cancel or move without losing anything. `promised` is the
 * limit kept on a place (`cancelHours`): a club that changes its limit later
 * can only make it easier for people who have already booked. */
export const freeCancelUntil = (club: CancelRules, kind: keyof typeof CANCEL_HOURS, startAt: Date, promised: number | null = null) =>
  new Date(startAt.getTime() - Math.min(cancelHoursNow(club, kind), promised ?? Infinity) * HOUR);
/** When an unanswered request ends by itself. */
export const answerBy = (startAt: Date, now: Date) => new Date(Math.min(now.getTime() + ANSWER_TIME, startAt.getTime() - ANSWER_LEAD));

export const listPrice = (club: Business, tables: PricedTable[], startAt: Date, minutes: number) =>
  tables.reduce((sum, table) => sum + tablePrice(club, table.tier, startAt, minutes), 0);

/** Nobody took it, so the browser must not say that someone did. */
export const notBookable = (message: string) => new HttpError(409, message, { code: 'TIME_NOT_BOOKABLE' });
export const closedThen = () => notBookable('The club is closed then. Please pick another time.');

/** Say why a player cannot start then. Staff skip this. */
export function assertBookableTime(club: Business, startAt: Date, now: Date, needsAnswer = false) {
  if (isBookableTime(club, startAt, now, needsAnswer)) return;
  if (!isOnGrid(club, startAt)) throw new HttpError(400, `Start times are every ${SLOT_MINUTES} minutes.`);
  if (startAt <= now) throw notBookable('That time has already started. Please pick another.');
  if (startAt < earliestStart(club, now, needsAnswer)) {
    throw notBookable(needsAnswer ? 'That is too soon for the coach to answer. Please pick a later time, or contact the club.' : 'That is too soon to book online. Please pick a later time, or contact the club.');
  }
  throw notBookable(`You can book up to ${club.advanceDays} days ahead. Please pick an earlier date.`);
}
export function assertBookableLength(club: Business, minutes: number) {
  if (minutes % SLOT_MINUTES || minutes < club.minBookingMinutes || minutes > club.maxBookingMinutes) {
    throw new HttpError(400, `Bookings are ${club.minBookingMinutes / 60} to ${club.maxBookingMinutes / 60} hours, in half hours.`);
  }
}

/**
 * Work out a target: is it free, what does it cost, who must agree. Quotes call
 * it on its own; the engine calls it again while holding the locks, so both
 * follow exactly the same rules.
 */
export async function decide(db: Db, club: Business, user: Pick<User, 'id'>, target: BookingTarget, now: Date, moving?: Moving): Promise<Decision> {
  try { return await decideTarget(db, club, user, target, now, moving); }
  catch (error) {
    if (error instanceof HttpError && (error.details.code === 'SLOT_TAKEN' || error.details.code === 'TIME_NOT_BOOKABLE')) await assertNotAlreadyTheirs(db, club, user, target, now);
    throw error;
  }
}

/** The booking a person is moving. It does not stand in its own way. `keepTier`
 * is set for one the club made free: its player may take it to any free time,
 * but only on that kind of table. Staff move it anywhere. */
export type Moving = { placeId: string; bookingId: string; tableIds: string[]; cancelHours: number | null; keepTier: { id: string; name: string } | null;
  coaching?: { typeId: string | null; outletId: string; memberId: string; userId: string; minutes: number; tierId: string | null; price: number };
};
export async function movingPlace(db: Db, club: Business, userId: string | undefined, placeId: string | null | undefined): Promise<Moving | undefined> {
  const place = userId && placeId ? await db.place.findFirst({
    where: { id: placeId, userId, businessId: club.id, status: 'CONFIRMED' },
    select: { id: true, bookingId: true, cancelHours: true, method: true, price: true, booking: { select: {
      kind: true, startAt: true, endAt: true, outletId: true, coachMemberId: true, coachUserId: true, coachingTypeId: true,
      coachingType: { select: { tierId: true } }, tables: { select: { tableId: true, table: { select: { tier: { select: { id: true, name: true } } } } }, orderBy: { table: { number: 'asc' } } } } } },
  }) : null;
  return place ? {
    placeId: place.id, bookingId: place.bookingId, tableIds: place.booking.tables.map(row => row.tableId), cancelHours: place.cancelHours,
    keepTier: keptTier(place.method, place.booking.kind, place.booking.tables[0]?.table.tier),
    ...(place.booking.kind === 'COACHING' && place.booking.coachMemberId && place.booking.coachUserId && { coaching: {
      typeId: place.booking.coachingTypeId, outletId: place.booking.outletId, memberId: place.booking.coachMemberId, userId: place.booking.coachUserId,
      minutes: (place.booking.endAt.getTime() - place.booking.startAt.getTime()) / MINUTE,
      tierId: place.booking.coachingType?.tierId ?? null, price: place.price,
    } }),
  } : undefined;
}
/** The one owner of "a free booking keeps to its kind of table". */
export const keptTier = (method: string, kind: string, tier: { id: string; name: string } | undefined) =>
  method === 'FREE' && kind === 'TABLE' && tier ? { id: tier.id, name: tier.name } : null;
export const freeKeepsKind = (tier: { name: string }) =>
  new HttpError(409, `This booking was made free by the club, so it stays on a ${tier.name} table. Ask the club to move it to another kind.`, { code: 'FREE_KEEPS_KIND' });

/** Someone who goes back from the payment page must not read that a stranger
 * took their table: it is held for them. */
async function assertNotAlreadyTheirs(db: Db, club: Business, user: Pick<User, 'id'>, target: BookingTarget, now: Date) {
  if (target.kind === 'CLASS') {
    // Someone with a place may be here to add a child, and then a full class is
    // full. But a place of theirs still waiting for payment is theirs to pay for.
    const held = await db.place.findFirst({ where: { bookingId: target.bookingId, businessId: club.id, userId: user.id, status: 'AWAITING_PAYMENT', holdExpiresAt: { gt: now } }, orderBy: { createdAt: 'asc' }, select: { id: true, guestName: true } });
    if (held) throw new HttpError(409, `${held.guestName ? `A place for ${held.guestName}` : 'Your place'} is held until you pay. To pay another way, cancel it there and book again.`, { code: 'ALREADY_YOURS', placeId: held.id });
    return;
  }
  const startAt = new Date(target.startAt);
  const place = await db.place.findFirst({
    where: { userId: user.id, businessId: club.id, ...livePlace(now), booking: {
      kind: target.kind, outletId: target.outletId, startAt,
      ...(target.kind === 'TABLE' ? { endAt: plus(startAt, target.minutes), ...(target.tableId ? { tables: { some: { tableId: target.tableId } } } : {}) } : { coachMemberId: target.memberId }),
    } }, select: { id: true, status: true },
  });
  if (!place) return;
  throw new HttpError(409, place.status === 'AWAITING_PAYMENT' ? 'It is held for you until you pay. To pay another way, cancel it there and book again.'
    : place.status === 'REQUESTED' ? 'You already asked for this time and are waiting for an answer.' : 'This is already booked for you.', { code: 'ALREADY_YOURS', placeId: place.id });
}

async function decideTarget(db: Db, club: Business, user: Pick<User, 'id'>, target: BookingTarget, now: Date, moving?: Moving): Promise<Decision> {
  const options = { now, ignoreBookingIds: moving ? [moving.bookingId] : [] };
  if (target.kind === 'CLASS') return decideClass(db, club, target.bookingId, now);
  const startAt = new Date(target.startAt);
  if (target.kind === 'TABLE') {
    const { minutes } = target;
    assertBookableLength(club, minutes);
    assertBookableTime(club, startAt, now);
    const endAt = plus(startAt, minutes);
    const times = await loadOutletTimes(db, club, target.outletId, { startAt, endAt }, options);
    if (!times) throw new HttpError(404, 'Outlet not found');
    if (!times.isOpen(startAt, minutes)) throw closedThen();
    const keep = moving?.keepTier;
    if (keep && (target.tableId ? times.tables.some(candidate => candidate.id === target.tableId && candidate.tierId !== keep.id) : target.tierId !== null && target.tierId !== keep.id)) throw freeKeepsKind(keep);
    // A kind only narrows "any free table". A table that was named is judged by
    // itself, as a move judges it, so one of another kind is never called taken.
    const free = times.freeTables({ startAt, endAt }, target.tableId ? null : keep?.id ?? target.tierId);
    const table = target.tableId ? free.find(candidate => candidate.id === target.tableId) : anyFreeTable(club, free, startAt, minutes, moving?.tableIds);
    if (!table) {
      if (target.tableId && !times.tables.some(candidate => candidate.id === target.tableId)) throw new HttpError(404, 'Table not found');
      throw slotTaken(target.tableId ? 'That table was just taken. Please pick another.' : 'Every table is taken then. Please pick another time.');
    }
    return { kind: 'TABLE', price: listPrice(club, [table], startAt, minutes), startAt, endAt, outletId: target.outletId, needsApproval: null, table, minutes };
  }
  if (target.minutes !== undefined && target.minutes > club.maxBookingMinutes) {
    throw new HttpError(400, 'Choose a shorter coaching session.');
  }
  const { type, coach, minutes, tierId, price, coachPay, coachHourlyPay } = await coachingPlan(db, club, target);
  if (coach.userId === user.id) throw new HttpError(400, 'You can’t book a session with yourself.');
  assertBookableTime(club, startAt, now, true);
  const endAt = plus(startAt, minutes);
  const table = await freeCoachingTable(db, club, { outletId: target.outletId, coachUserId: coach.userId, coachName: coach.name, startAt, endAt, minutes, tierId }, { ...options, google: true });
  return { kind: 'COACHING', price, coachPay, coachHourlyPay, minutes, startAt, endAt, outletId: target.outletId, needsApproval: 'COACH', table, coachingType: type, coach };
}

/** What "any free table" means. A move keeps the table it has when that is free
 * and of the kind asked for; otherwise it is the one that costs least at that
 * time, peak prices included, and then the lowest number. */
export const anyFreeTable = (club: Business, free: PricedTable[], startAt: Date, minutes: number, keep: string[] = []) =>
  free.find(candidate => keep.includes(candidate.id)) ?? cheapest(club, free, startAt, minutes);
const cheapest = (club: Business, tables: PricedTable[], startAt: Date, minutes: number) =>
  tables.map(table => ({ table, price: listPrice(club, [table], startAt, minutes) })).sort((a, b) => a.price - b.price || a.table.number - b.table.number)[0]?.table;

export async function coachById(db: Db, club: Business, memberId: string) {
  const member = await db.clubMember.findFirst({
    where: { id: memberId, businessId: club.id, active: true, isCoach: true },
    include: { coachTier: true, user: { select: { name: true } } },
  });
  if (!member) throw new HttpError(404, 'Coach not found');
  return { memberId: member.id, userId: member.userId, name: member.user.name, tier: member.coachTier,
    oneToOneHourlyPay: member.oneToOneHourlyPay, groupHourlyPay: member.groupHourlyPay };
}

/** Flexible hourly bookings and existing fixed-length options share availability and pricing. */
export async function coachingPlan(db: Db, club: Business, choice: { memberId: string; coachingTypeId?: string; minutes?: number }) {
  const typeId = choice.coachingTypeId;
  const [type, coach] = await Promise.all([
    typeId ? db.coachingType.findFirst({ where: { id: typeId, businessId: club.id, active: true }, include: { coachRates: true } }) : null,
    coachById(db, club, choice.memberId),
  ]);
  if (typeId && !type) throw new HttpError(404, 'That kind of session is no longer offered.');
  const minutes = type?.minutes ?? choice.minutes;
  const hourlyPrice = coach.tier?.hourlyPrice ?? null;
  if (!minutes || (!type && hourlyPrice === null)) throw new HttpError(409, 'This coach doesn’t have an hourly price yet.');
  const legacy = type ? coachedTerms(type, coach.memberId, coach.tier?.price) : null;
  // Without the coach's 1-1 rate an hourly session pays nothing for now; setting the
  // rate later pays it (setCoachHourlyRates). An old session type keeps its own pay.
  const coachHourlyPay = coach.oneToOneHourlyPay;
  return {
    type, coach, minutes, tierId: type?.tierId ?? null, coachHourlyPay,
    price: hourlyPrice === null ? legacy!.price : hourlyAmount(hourlyPrice, minutes),
    coachPay: coachHourlyPay !== null ? hourlyAmount(coachHourlyPay, minutes) : legacy ? legacy.coachPay : 0,
  };
}

/** A table or 1-1 this person has at the same time. Two tables for friends are
 * fine, so this only tells; a lost answer and a reload must not book twice. */
async function overlappingPlace(db: Db, club: Business, userId: string, slot: { startAt: Date; endAt: Date }, now: Date, moving?: Moving): Promise<Quote['overlapping']> {
  const place = await db.place.findFirst({
    where: { userId, businessId: club.id, ...livePlace(now), ...(moving ? { id: { not: moving.placeId } } : {}), booking: { kind: { in: ['TABLE', 'COACHING'] }, status: 'ACTIVE', ...during(slot) } },
    orderBy: [{ booking: { startAt: 'asc' } }, { createdAt: 'desc' }],
    include: { booking: { include: {
      classType: { select: { name: true } }, coachingType: { select: { name: true } }, coachMember: { select: { id: true, user: { select: { name: true } } } },
      tables: { include: { table: { include: { tier: { select: { name: true } } } } }, orderBy: { table: { number: 'asc' } } },
    } } },
  });
  return place && bookingBrief(place.booking, place);
}

/** The club is open, the coach is free everywhere and a suitable table is free:
 * the table the session has now when possible, otherwise the cheapest. */
export async function freeCoachingTable(db: Db, club: Business, session: {
  outletId: string; coachUserId: string; coachName: string; startAt: Date; endAt: Date; minutes: number; tierId: string | null;
}, options: { now: Date; ignoreBookingIds?: string[]; preferTableId?: string; /** Busy times from Google Calendar, which hide times from players only. */ google: boolean }) {
  const { startAt, endAt } = session;
  const [times, busy] = await Promise.all([
    loadOutletTimes(db, club, session.outletId, session, options),
    loadCommitments(db, session.coachUserId, session, options),
  ]);
  if (!times) throw new HttpError(404, 'Outlet not found');
  if (!times.isOpen(startAt, session.minutes)) throw closedThen();
  if (busy.some(commitment => overlaps(commitment, { startAt, endAt }))) throw slotTaken(`${session.coachName} is no longer free then. Please pick another time.`);
  const free = times.freeTables({ startAt, endAt }, session.tierId);
  const table = free.find(candidate => candidate.id === options.preferTableId) ?? cheapest(club, free, startAt, session.minutes);
  if (!table) throw slotTaken('Every suitable table is taken then. Please pick another time.');
  return table;
}

async function decideClass(db: Db, club: Business, bookingId: string, now: Date): Promise<Decision> {
  const session = await db.booking.findFirst({
    where: { id: bookingId, businessId: club.id, kind: 'CLASS', status: 'ACTIVE' },
    include: { classType: true, _count: { select: { places: { where: livePlace(now) } } } },
  });
  if (!session) throw new HttpError(404, 'That class is no longer on.');
  if (session.startAt <= now) throw notBookable('That class has already started. Please pick another date.');
  if (session._count.places >= session.capacity!) throw slotTaken('That class is full. Please pick another date.');
  const classType = session.classType!;
  if (classType.requiresApproval && answerBy(session.startAt, now) <= now) throw notBookable('That class starts too soon for the club to answer. Please contact the club.');
  return {
    kind: 'CLASS', price: classType.price, startAt: session.startAt, endAt: session.endAt, outletId: session.outletId,
    needsApproval: classType.requiresApproval ? 'CLUB' : null, bookingId: session.id, classType,
  };
}

export async function quote(db: Db, club: Business, user: Pick<User, 'id'>, target: BookingTarget, now: Date, moving?: Moving): Promise<Quote> {
  const decision = await decide(db, club, user, target, now, moving);
  const { price } = decision;
  const tier = decision.kind === 'COACHING' ? decision.coach.tier : null;
  const holder = { businessId: club.id, userId: user.id };
  const [balance, card, passes, overlapping, bundles] = await Promise.all([
    creditBalance(db as Parameters<typeof creditBalance>[0], { businessId: club.id, userId: user.id }, now),
    takesCards(db, club, price),
    decision.kind === 'TABLE' ? judgePasses(db as Parameters<typeof judgePasses>[0], club, user.id, { tierId: decision.table.tierId, startAt: decision.startAt, minutes: decision.minutes }, { from: now, ignorePlaceId: moving?.placeId }) : [],
    overlappingPlace(db, club, user.id, decision, now, moving),
    decision.kind === 'COACHING' && tier && !moving ? availableBundles(db, holder, tier.id, decision.coachingType?.id ?? null, decision.minutes) : [],
  ]);
  const offer = decision.kind === 'COACHING' && tier && !moving && !bundles.length ? currentBundleOffer(tier, decision.coachingType?.id ?? null) : null;
  const enough = balance >= price;
  const byCredits = { method: 'CREDITS' as const, balance, enough };
  return {
    price, startAt: decision.startAt.toISOString(), endAt: decision.endAt.toISOString(),
    table: decision.kind === 'TABLE' ? { id: decision.table.id, number: decision.table.number, tierId: decision.table.tierId } : null,
    ...(offer && tier && (offer.minutes === undefined || (decision.kind === 'COACHING' && offer.minutes >= decision.minutes)) && { bundleOffer: { ...offer, tierId: tier.id, tierName: tier.name, balance } }),
    methods: [
      ...bundles,
      ...passes.filter(item => !item.refusal).map(({ pass }) => ({ method: 'PASS' as const, passId: pass.id, name: pass.name })),
      ...(enough ? [byCredits] : []), ...(card ? [{ method: 'CARD' as const }] : []), ...(enough ? [] : [byCredits]),
    ],
    needsApproval: decision.needsApproval, freeCancelUntil: freeCancelUntil(club, decision.kind, decision.startAt, moving?.cancelHours).toISOString(),
    refusedPasses: passes.flatMap(({ pass, refusal }) => refusal ? [{ pass: passJson(pass), reason: refusal }] : []), overlapping,
  };
}

/** "Table 3, Fri 4 Dec, 7:00 pm": what a receipt or a clash calls it. */
export const named = (club: Business, what: string, startAt: Date) => `${what}, ${clubWhen(club, startAt)}`;
