import { randomUUID } from 'node:crypto';
import type { Business, Prisma } from '@prisma/client';
import { can } from '../access.js';
import { recordAudit } from '../audit.js';
import type { AddPlaceInput, BookFor, CancelEffect, StaffBookingInput, StaffBookingPreview, StaffCancelInput, StaffCancelPreview, StaffMoveInput } from '../contract.js';
import { atClubMinute, clubDate, clubWhen, localTime, minuteOfDay, weeksLater } from '../club-time.js';
import { enqueueCalendarSync } from '../calendar-sync.js';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockCoaches, lockOutlets, lockWallet } from '../locks.js';
import { allotBundles, assertBundleMoveTier, bundleStatus, lockCoachingCatalogue, notEnoughHours, redeemBundle, resizeBundlePlace, shortOfHours } from '../money/coaching-bundles.js';
import { creditBalance, spendCredits } from '../money/credits.js';
import { formatDuration, tablesName } from '../money/format.js';
import { claimStaffWrite, recordCounterPlaceOrder } from '../money/orders.js';
import { usablePasses } from '../money/passes.js';
import { coachedTerms, hourlyAmount, SLOT_MINUTES } from '../pricing.js';
import { clashText, DAY, isOnGrid, loadCommitments, loadOutletTimes, MINUTE, overlaps, plus, type Commitment, type Db, type Interval, type OutletTimes, type PricedTable } from './availability.js';
import { endBooking, endPlace, lockBooking, lockBookings, placeIn, releaseExpiredHolds, reload } from './ending.js';
import { moveBooking, reminderFor, rememberPlayer } from './engine.js';
import { bookingInclude, type FullBooking, type FullPlace } from './json.js';
import { bookingName, bookingWhen, playerName, tellCancelledByClub, tellCoachAssigned, tellCoachCancelled, tellCoachMoved, tellConfirmed, tellMoved } from './news.js';
import { assertRunsSession, audit, COACH_PAY_CHANGED, paidOut, type Actor } from './places.js';
import { assertBookableLength, cancelHoursNow, coachById, coachingPlan, listPrice, named } from './target.js';

type Tx = Prisma.TransactionClient;
type Method = 'FREE' | 'CREDITS' | 'COUNTER' | 'PASS' | 'BUNDLE';

/**
 * What the booking desk and coaches do. They may ignore opening hours, notice
 * and advance limits, but never double-book a table or a coach.
 */

/** Walk-ins are often typed in after they started. */
const LATEST_ENTRY = DAY;
const assertNotLongAgo = (startAt: Date, now: Date) => { if (startAt.getTime() < now.getTime() - LATEST_ENTRY) throw new HttpError(400, 'That was more than a day ago.'); };
/** Dates of one series that ran into each other would only clash with themselves,
 * which nobody else took: say so instead. */
function assertApart(slots: Interval[]) {
  const ordered = [...slots].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  if (ordered.some((slot, index) => index > 0 && ordered[index - 1]!.endAt > slot.startAt)) throw new HttpError(400, 'That is too long to repeat: one date would run into the next. Make it shorter, or book the dates one by one.');
}
/** A session's table costs its coach nothing, so it gets one. */
const assertOneTable = (tableIds: string[]) => { if (new Set(tableIds).size > 1) throw new HttpError(403, 'A 1-1 uses one table. Ask the booking desk if you need more.'); };

/** Check the input and work out what to lock. Booking does it a second time under
 * the locks, because a coach can leave the team in between. */
async function prepare(db: Db, actor: Actor, input: StaffBookingInput, now: Date) {
  const { club, member } = actor;
  const desk = can(member, 'BOOKINGS');
  if (!desk && !(input.kind === 'COACHING' && member.isCoach && input.memberId === member.id)) throw new HttpError(403, 'Coaches can only book their own 1-1 sessions. Ask the booking desk for anything else.');
  // A coach books with what the player already has: credits, or prepaid hours (owner decision, 2026-12-08).
  if (!desk && input.kind === 'COACHING' && input.method !== 'CREDITS' && input.method !== 'BUNDLE') throw new HttpError(403, 'Coaches can only book with the player’s credits or prepaid hours. Ask the booking desk to take another payment.');
  if (!desk) assertOneTable(input.tableIds);
  const first = new Date(input.startAt);
  if (!isOnGrid(club, first)) throw new HttpError(400, `Start times are every ${SLOT_MINUTES} minutes.`);
  assertNotLongAgo(first, now);
  if (!input.tableIds.length && input.kind !== 'COACHING') throw new HttpError(400, 'Please choose at least one table.');
  if (input.kind === 'TABLE' && input.method === 'PASS' && new Set(input.tableIds).size > 1) throw new HttpError(400, 'A membership covers one table at a time. Book the other tables separately.');
  const plan = await planFor(db, club, input);
  if (!desk && plan.minutes > club.maxBookingMinutes) assertBookableLength(club, plan.minutes);
  const player = 'for' in input ? await whoFor(club, input.for, input.method) : null;
  if (plan.coach && player?.userId === plan.coach.userId) throw new HttpError(400, 'A coach can’t have a session with themselves.');
  const leftOut = new Set(input.leaveOut?.map(startAt => Date.parse(startAt)));
  const slots: Interval[] = Array.from({ length: input.weeks }, (_, week) => { const startAt = weeksLater(club, first, week); return { startAt, endAt: plus(startAt, plan.minutes) }; })
    .filter(slot => !leftOut.has(slot.startAt.getTime()));
  if (!slots.length) throw new HttpError(400, 'Every date is left out, so there is nothing to book.');
  assertApart(slots);
  return { plan, player, slots, window: { startAt: slots[0]!.startAt, endAt: slots.at(-1)!.endAt } };
}
type Prepared = Awaited<ReturnType<typeof prepare>>;

/** Tables, prices and clashes for every date. Read it under the locks to book.
 * `bundleIds` are the player's packages for the coach's tier that would pay each
 * date in full, whichever way staff chose to pay. */
async function workOut(db: Db, club: Business, input: StaffBookingInput, { plan, player, slots, window }: Prepared, now: Date) {
  const times = await loadOutletTimes(db, club, input.outletId, window, { now });
  if (!times) throw new HttpError(404, 'Outlet not found');
  const tables = chosenTables(times, [...new Set(input.tableIds)]);
  const commitments = plan.coach ? await loadCommitments(db, plan.coach.userId, window, { now, google: false }) : [];
  const { clashes, tablesAt } = findClashes(club, slots, { times, tables, pickFrom: plan.tierId, coachAt: () => plan.coach && { name: plan.coach.name, commitments } });
  const prices = slots.map((slot, index) => {
    if (!('method' in input) || input.method === 'FREE' || input.method === 'PASS' || input.method === 'BUNDLE') return 0;
    if (input.method === 'COUNTER' && input.price !== undefined) return input.price;
    return input.kind === 'TABLE' ? listPrice(club, tablesAt[index]!, slot.startAt, plan.minutes) : plan.price;
  });
  // Their membership that ends soonest, for each date. Dates it does not cover
  // are named with the clashes, so a weekly booking can leave them out.
  const passIds: Array<string | null> = [];
  if ('method' in input && input.method === 'PASS') for (const [index, slot] of slots.entries()) {
    const [pass] = await usablePasses(db as Tx, club, player!.userId!, { tierId: tables[0]!.tierId, startAt: slot.startAt, minutes: plan.minutes });
    passIds[index] = pass?.id ?? null;
    if (!pass && !clashes.some(clash => clash.startAt.getTime() === slot.startAt.getTime())) clashes.push({ startAt: slot.startAt, text: `${clubWhen(club, slot.startAt)} (no membership of theirs covers this)` });
  }
  const total = prices.reduce((sum, price) => sum + price, 0);
  // Only ever "enough" or "not enough": coaches may not know the balance.
  const enough = 'method' in input && input.method === 'CREDITS' ? await creditBalance(db as Tx, { businessId: club.id, userId: player!.userId! }, now) >= total : null;
  // Prepaid hours pay a whole session or nothing. Coaches may see what is left in them.
  const holder = input.kind === 'COACHING' && player?.userId ? { businessId: club.id, userId: player.userId } : null;
  const bundleIds = holder ? await allotBundles(db as Tx, holder, plan.coachTierId, plan.coachingTypeId, plan.minutes, slots.length) : null;
  const prepaidHours = bundleIds ? bundleIds.every(Boolean) : null;
  const prepaidStatus = holder ? await bundleStatus(db as Tx, holder, plan.coachTierId, plan.coachingTypeId, plan.minutes, slots.length) : null;
  const closed = slots.flatMap(slot => { const closure = times.closureDuring(slot); return closure ? [{ startAt: slot.startAt, text: `${clubWhen(club, slot.startAt)}${closure.reason ? ` (${closure.reason})` : ''}` }] : []; });
  return { clashes, closed, tablesAt, prices, passIds, total, enough, bundleIds, prepaidHours, prepaidStatus };
}

export async function previewByStaff(actor: Actor, input: StaffBookingInput): Promise<StaffBookingPreview> {
  const now = new Date();
  const prepared = await prepare(prisma, actor, input, now);
  const { clashes, closed, prices, total, enough, prepaidHours, prepaidStatus } = await workOut(prisma, actor.club, input, prepared, now);
  return { total, enough, prepaidHours, prepaidStatus, clashes: clashes.map(clashJson), closed: closed.map(clashJson), each: prepared.slots.map((slot, index) => ({ startAt: slot.startAt.toISOString(), endAt: slot.endAt.toISOString(), price: prices[index]! })) };
}

/** Book several dates at once, or none: every date that clashes is named, and
 * staff can leave those out and try again. */
export async function createByStaff(actor: Actor, input: StaffBookingInput): Promise<string[]> {
  const { club, user } = actor;
  const now = new Date();
  const { plan: { coach }, player, window } = await prepare(prisma, actor, input, now);
  await releaseExpiredHolds({ outletId: input.outletId, coachUserId: coach?.userId, window }, now);
  return retryingTransaction(async tx => {
    if (input.kind === 'COACHING' || input.kind === 'CLASS') await lockCoachingCatalogue(tx, club.id);
    await lockOutlets(tx, input.outletId);
    if (coach) await lockCoaches(tx, coach.userId);
    if (player?.userId) await lockWallet(tx, club.id, player.userId);
    const prepared = await prepare(tx, actor, input, now);
    const { plan, slots } = prepared;
    const { clashes, tablesAt, prices, passIds, enough, bundleIds, prepaidHours, prepaidStatus } = await workOut(tx, club, input, prepared, now);
    if (clashes.length) throw clashError(clashes, 'Nothing was booked.');
    if (enough === false) throw notEnough();
    const byBundle = 'method' in input && input.method === 'BUNDLE';
    if (byBundle && !prepaidHours) throw notEnoughHours(prepaidStatus ? shortOfHours(prepaidStatus) : undefined);

    const seriesId = slots.length > 1 ? randomUUID() : null;
    const ids: string[] = [];
    for (const [index, slot] of slots.entries()) {
      const booking = await tx.booking.create({ data: {
        businessId: club.id, outletId: input.outletId, kind: input.kind, ...slot, title: input.kind === 'BLOCK' ? input.title : '', notes: input.notes,
        classTypeId: input.kind === 'CLASS' ? input.classTypeId : null, capacity: plan.capacity, coachingTypeId: input.kind === 'COACHING' ? input.coachingTypeId ?? null : null,
        coachMemberId: plan.coach?.memberId ?? null, coachUserId: plan.coach?.userId ?? null, coachPay: plan.coachPay, coachHourlyPay: plan.coachHourlyPay, seriesId, createdById: user.id, reminderSentAt: reminderFor(slot.startAt, now),
        tables: { create: tablesAt[index]!.map(table => ({ tableId: table.id, ...slot })) },
      } });
      ids.push(booking.id);
      if (player && 'method' in input) await addConfirmedPlace(tx, actor, booking.id, player, input.method, prices[index]!, now, passIds[index], byBundle ? { purchaseId: bundleIds![index]!, tierId: plan.coachTierId!, coachingTypeId: plan.coachingTypeId, minutes: plan.minutes } : undefined);
      await enqueueCalendarSync(tx, booking.id);
    }
    const firstBooking = await reload(tx, ids[0]!);
    if (player && player.userId !== user.id) await tellConfirmed(tx, firstBooking, firstBooking.places[0]!, ids.length - 1);
    await tellCoachAssigned(tx, firstBooking, ids.length, user.id, now);
    await audit(tx, actor, firstBooking, 'BOOKING_CREATED', `Booked ${bookingName(firstBooking)}${player ? ` for ${playerName(firstBooking.places[0]!)}` : ''}, ${bookingWhen(firstBooking)}${ids.length > 1 ? `, and ${ids.length - 1} more weekly` : ''}${byBundle ? ', paid with their prepaid hours' : ''}`);
    return ids;
  });
}

/** `tierId` is the kind of table; `coachTierId` the coach's tier, whose prepaid hours pay a 1-1. */
type Plan = { minutes: number; price: number; coachPay: number; coachHourlyPay: number | null; capacity: number | null; tierId: string | null; coachTierId: string | null; coachingTypeId: string | null; coach: { memberId: string; userId: string; name: string } | null };
async function planFor(db: Db, club: Business, input: StaffBookingInput): Promise<Plan> {
  const plain = { price: 0, coachPay: 0, coachHourlyPay: null, capacity: null, tierId: null, coachTierId: null, coachingTypeId: null, coach: null };
  if (input.kind === 'TABLE' || input.kind === 'BLOCK') return { ...plain, minutes: input.minutes };
  if (input.kind === 'COACHING') {
    const { price, coachPay, coachHourlyPay, minutes, tierId, coach, type } = await coachingPlan(db, club, input);
    return { ...plain, price, coachPay, coachHourlyPay, minutes, tierId, coach, coachTierId: coach.tier?.id ?? null, coachingTypeId: type?.id ?? null };
  }
  const type = await db.classType.findFirst({ where: { id: input.classTypeId, businessId: club.id, active: true }, include: { coachRates: true } });
  if (!type) throw new HttpError(404, 'That kind of class is no longer offered.');
  const coach = input.memberId ? await coachById(db, club, input.memberId) : null;
  const coachHourlyPay = coach?.groupHourlyPay ?? null;
  const coachPay = coachHourlyPay === null ? coachedTerms(type, coach?.memberId ?? null).coachPay : hourlyAmount(coachHourlyPay, type.minutes);
  return { ...plain, minutes: type.minutes, capacity: type.capacity, coachPay, coachHourlyPay, coach };
}

type Player = { userId: string | null; guestName: string; guestAge: number | null };
/** Only people this club already knows; anyone else is typed as a walk-in. */
async function whoFor(club: Business, who: BookFor, method: Method): Promise<Player> {
  if ('walkIn' in who) {
    if (method === 'CREDITS' || method === 'PASS' || method === 'BUNDLE') throw new HttpError(400, `A walk-in has no ${method === 'PASS' ? 'membership' : method === 'BUNDLE' ? 'prepaid hours' : 'credits'}. Choose a player, or another way to pay.`);
    return { userId: null, guestName: who.walkIn, guestAge: null };
  }
  if (!await prisma.clubPlayer.findUnique({ where: { businessId_userId: { businessId: club.id, userId: who.userId } } })) throw new HttpError(404, 'Player not found');
  return { userId: who.userId, guestName: who.guest?.name ?? '', guestAge: who.guest?.age ?? null };
}
const notEnough = () => new HttpError(409, 'This player does not have enough credits for this.', { code: 'NOT_ENOUGH_CREDITS' });

type BundleUse = { purchaseId: string; tierId: string; coachingTypeId: string | null; minutes: number };
async function addConfirmedPlace(tx: Tx, actor: Actor, bookingId: string, player: Player, method: Method, price: number, now: Date, passId: string | null = null, bundle?: BundleUse) {
  const { kind } = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, select: { kind: true } });
  // The conditional decrement is the last word on what the package still holds.
  const bundleFields = method === 'BUNDLE' && bundle
    ? await redeemBundle(tx, { businessId: actor.club.id, userId: player.userId! }, bundle.purchaseId, bundle.tierId, bundle.coachingTypeId, bundle.minutes).catch(() => { throw notEnoughHours(); })
    : {};
  const place = await tx.place.create({ data: {
    businessId: actor.club.id, bookingId, ...player, status: 'CONFIRMED', method, price: method === 'BUNDLE' ? 0 : price, passId, ...bundleFields, cancelHours: kind === 'BLOCK' ? null : cancelHoursNow(actor.club, kind),
  } });
  if (player.userId) await rememberPlayer(tx, actor.club.id, player.userId);
  const booking = await reload(tx, bookingId);
  if (method === 'CREDITS') await spendCredits(tx, { businessId: actor.club.id, userId: player.userId! }, price, place.id, actor.user.id, now);
  if (method === 'COUNTER') await recordCounterPlaceOrder(tx, place, named(actor.club, bookingName(booking), booking.startAt), actor.user.id);
  return place;
}

/* Clashes ----------------------------------------------------------------- */

type Clash = { startAt: Date; text: string };
function chosenTables(times: OutletTimes, tableIds: string[]) {
  const tables = times.tables.filter(table => tableIds.includes(table.id));
  if (tables.length !== tableIds.length) throw new HttpError(404, 'One of those tables is no longer at this outlet.');
  return tables;
}
function findClashes(club: Business, slots: Interval[], check: { times: OutletTimes; tables: PricedTable[]; /** When no table was chosen: pick one of this tier, or any. */ pickFrom: string | null; coachAt: (index: number) => { name: string; commitments: Commitment[] } | null | undefined }) {
  const clashes: Clash[] = [];
  const tablesAt = slots.map((slot, index) => {
    const problems: string[] = [];
    let tables = check.tables;
    if (tables.length) {
      const taken = tables.filter(table => !check.times.isTableFree(table.id, slot));
      if (taken.length) problems.push(`${tablesName(taken)} ${taken.length > 1 ? 'are' : 'is'} taken`);
    } else {
      tables = check.times.freeTables(slot, check.pickFrom).sort((a, b) => a.tier.hourlyPrice - b.tier.hourlyPrice).slice(0, 1);
      if (!tables.length) problems.push('no suitable table is free');
    }
    const coach = check.coachAt(index);
    const busy = coach?.commitments.find(commitment => overlaps(commitment, slot));
    if (busy) problems.push(clashText(club, coach!.name, busy));
    if (problems.length) clashes.push({ startAt: slot.startAt, text: `${clubWhen(club, slot.startAt)} (${problems.join('; ')})` });
    return tables;
  });
  return { clashes, tablesAt };
}
const clashJson = (clash: Clash) => ({ startAt: clash.startAt.toISOString(), reason: clash.text });
const clashError = (clashes: Clash[], outcome: string) => new HttpError(409, `${outcome} ${clashes.length > 1 ? 'These times clash' : 'This time clashes'}: ${clashes.map(clash => clash.text).join('. ')}.`, {
  code: 'SLOT_TAKEN', clashes: clashes.map(clashJson),
});

/* Existing bookings ------------------------------------------------------- */

/** This booking, and the later dates of its series when asked. Soonest first. */
async function withLaterDates(club: Business, bookingId: string, series: boolean) {
  const booking = await prisma.booking.findFirst({ where: { id: bookingId, businessId: club.id } });
  if (!booking) throw new HttpError(404, 'Booking not found');
  const later = series && booking.seriesId
    ? await prisma.booking.findMany({ where: { businessId: club.id, seriesId: booking.seriesId, status: 'ACTIVE', startAt: { gt: booking.startAt } }, orderBy: { startAt: 'asc' }, select: { id: true } })
    : [];
  return { booking, ids: [booking.id, ...later.map(row => row.id)] };
}
/** Coaches run their own 1-1s; everything else belongs to the booking desk. A
 * later date can have been given to another coach, so all of them are checked. */
const mayChange = (actor: Actor, bookings: FullBooking[]) => can(actor.member, 'BOOKINGS') || bookings.every(booking => booking.kind === 'COACHING' && booking.coachMemberId === actor.member.id);
function assertMayChange(actor: Actor, bookings: FullBooking[]) {
  if (!mayChange(actor, bookings)) throw new HttpError(403, 'Coaches can only change their own 1-1 sessions. Ask the booking desk for anything else.');
}

/** Moving never changes what anyone paid, also when the length changes, except a
 * 1-1 paid with prepaid hours by the minute: its package pays the new length. */
export async function moveByStaff(actor: Actor, bookingId: string, input: StaffMoveInput) {
  const { club } = actor;
  const to = new Date(input.startAt);
  if (!isOnGrid(club, to)) throw new HttpError(400, `Start times are every ${SLOT_MINUTES} minutes.`);
  const tableIds = [...new Set(input.tableIds)];
  if (!tableIds.length) throw new HttpError(400, 'Please choose at least one table.');
  const { booking: found, ids } = await withLaterDates(club, bookingId, input.series);
  const newCoach = input.memberId && input.memberId !== found.coachMemberId ? await coachById(prisma, club, input.memberId) : null;
  if (input.memberId === null && found.kind === 'COACHING') throw new HttpError(400, 'A 1-1 needs a coach.');
  if (newCoach && !['CLASS', 'COACHING'].includes(found.kind)) throw new HttpError(400, 'Only classes and 1-1 sessions have a coach.');
  if (!can(actor.member, 'BOOKINGS')) {
    if (newCoach) throw new HttpError(403, 'Ask the booking desk to change the coach.');
    // A coach may also make their own 1-1 longer or shorter (owner decision,
    // 2026-12-08); assertMayChange() below keeps it to their own.
    // Up to the club's longest booking, as players may book; anything longer is the desk's.
    if (input.minutes && (found.kind !== 'COACHING' || input.minutes > club.maxBookingMinutes)) throw new HttpError(403, 'Ask the booking desk to change how long this is.');
    assertOneTable(tableIds);
  }
  if (to.getTime() !== found.startAt.getTime()) assertNotLongAgo(to, new Date());
  // What is free is judged at the moment of this sweep, as PostgreSQL judges it.
  // Every date's own coach counts: a later date can have a stand-in, whose time
  // at another club PostgreSQL holds until an unanswered request there is let go.
  const swept = new Date();
  const theirCoaches = await prisma.booking.findMany({ where: { id: { in: ids }, coachUserId: { not: null } }, select: { coachUserId: true }, distinct: ['coachUserId'] });
  await releaseExpiredHolds({ outletId: found.outletId, coachUserIds: [...theirCoaches.map(row => row.coachUserId!), ...(newCoach ? [newCoach.userId] : [])] }, swept);

  await retryingTransaction(async tx => {
    const now = new Date();
    if (found.kind === 'CLASS' || found.kind === 'COACHING') await lockCoachingCatalogue(tx, club.id);
    const bookings = await lockBookings(tx, ids, { coachUserIds: newCoach ? [newCoach.userId] : [] });
    // Still on the team, now that they cannot leave until this is done.
    const replacement = newCoach ? await coachById(tx, club, newCoach.memberId) : null;
    const first = bookings[0]!;
    assertMayChange(actor, bookings);
    if (first.status === 'CANCELLED') throw new HttpError(409, 'This booking was cancelled.');
    if (input.was && changedSince(first, input.was)) throw new HttpError(409, 'Someone else changed this booking while you had it open. Nothing was moved. Go back to see how it is now.');
    const moving = bookings.filter(booking => booking.status === 'ACTIVE');
    if (moving.some(booking => booking.coachPayoutId)) throw paidOut();
    const requestedMinutes = input.minutes;
    // An older per-session bundle paid for one length.
    if (requestedMinutes && moving.some(booking => booking.endAt.getTime() - booking.startAt.getTime() !== requestedMinutes * MINUTE
      && booking.places.some(place => place.status !== 'CANCELLED' && place.method === 'BUNDLE' && place.bundleMinutesUsed === null))) {
      throw new HttpError(409, 'Keep the length of a session paid for with a coaching bundle.');
    }
    const shift = shiftBetween(club, first.startAt, to);
    const slots = moving.map(booking => {
      const startAt = booking.id === first.id ? to : shift(booking.startAt);
      return { startAt, endAt: input.minutes ? plus(startAt, input.minutes) : new Date(startAt.getTime() + booking.endAt.getTime() - booking.startAt.getTime()) };
    });
    assertApart(slots);
    const window = { startAt: new Date(Math.min(...slots.map(slot => slot.startAt.getTime()))), endAt: new Date(Math.max(...slots.map(slot => slot.endAt.getTime()))) };
    // Without another choice every date keeps its own coach, also a stand-in.
    const changesCoach = newCoach !== null || (input.memberId === null && first.coachMemberId !== null);
    const coachOf = (booking: FullBooking) => changesCoach ? replacement : booking.coachMember && { memberId: booking.coachMember.id, userId: booking.coachMember.userId, name: booking.coachMember.user.name };

    const times = await loadOutletTimes(tx, club, first.outletId, window, { now: swept, ignoreBookingIds: moving.map(booking => booking.id) });
    if (!times) throw new HttpError(409, 'This outlet is closed. Open it again before moving bookings there.');
    const tables = chosenTables(times, tableIds);
    const coaches = new Map<string, { name: string; commitments: Commitment[] }>();
    for (const coach of moving.map(coachOf)) if (coach && !coaches.has(coach.userId)) {
      coaches.set(coach.userId, { name: coach.name, commitments: await loadCommitments(tx, coach.userId, window, { now: swept, ignoreBookingIds: moving.map(booking => booking.id), google: false }) });
    }
    const { clashes } = findClashes(club, slots, { times, tables, pickFrom: null, coachAt: index => coaches.get(coachOf(moving[index]!)?.userId ?? '') });
    if (clashes.length) throw clashError(clashes, 'Nothing was moved.');

    // Later dates first when moving later, so none lands on one still to move.
    const changed = new Set<string>();
    /** Prepaid minutes each place took (below 0: gave back) for its new length. */
    const hoursTaken = new Map<string, number>();
    const order = moving.map((booking, index) => ({ booking, slot: slots[index]! }));
    if (to > first.startAt) order.reverse();
    for (const { booking, slot } of order) {
      const duration = (slot.endAt.getTime() - slot.startAt.getTime()) / MINUTE;
      const reassigned = (coachOf(booking)?.memberId ?? null) !== booking.coachMemberId;
      const changesLength = duration !== (booking.endAt.getTime() - booking.startAt.getTime()) / MINUTE;
      const coach = reassigned ? {
        memberId: replacement?.memberId ?? null, userId: replacement?.userId ?? null,
        ...await replacementPay(tx, booking, replacement, duration),
      } : changesLength && booking.coachHourlyPay !== null ? {
        memberId: booking.coachMemberId, userId: booking.coachUserId,
        coachHourlyPay: booking.coachHourlyPay, coachPay: hourlyAmount(booking.coachHourlyPay, duration),
      } : undefined;
      await moveBooking(tx, booking, { ...slot, tableIds, coach }, now);
      for (const place of booking.places) {
        if (place.status === 'CANCELLED') continue;
        if (place.method === 'BUNDLE') {
          const coachTierId = changesCoach ? replacement?.tier?.id : booking.coachMember?.coachTierId;
          await assertBundleMoveTier(tx, club.id, place.bundlePurchaseId, coachTierId ?? null);
          hoursTaken.set(place.id, await resizeBundlePlace(tx, place, duration));
        }
        // Staff settled it, so an open question about moving is answered. A hold
        // must still end before the session starts.
        const holdExpiresAt = place.holdExpiresAt && place.holdExpiresAt > slot.startAt ? slot.startAt : place.holdExpiresAt;
        if (place.moveToStartAt || holdExpiresAt !== place.holdExpiresAt) await tx.place.update({ where: { id: place.id }, data: { moveToStartAt: null, moveRequestedAt: null, holdExpiresAt } });
      }
      if (slot.startAt.getTime() !== booking.startAt.getTime() || slot.endAt.getTime() !== booking.endAt.getTime() || changesTables(booking, tableIds)) changed.add(booking.id);
    }
    for (const { booking, place, more, placeIds } of oncePerPerson(moving.filter(candidate => changed.has(candidate.id)), actor.user.id)) {
      const moved = await reload(tx, booking.id);
      await tellMoved(tx, moved, placeIn(moved, place.id), booking.startAt, now, more, placeIds.reduce((sum, id) => sum + (hoursTaken.get(id) ?? 0), 0));
    }
    const after = await reload(tx, first.id);
    for (const [coachUserId, theirs] of byCoach(moving)) {
      const moved = theirs.filter(booking => changed.has(booking.id));
      if (!changesCoach) { if (moved[0]) await tellCoachMoved(tx, await reload(tx, moved[0].id), moved[0].startAt, moved.length, actor.user.id, now); }
      else if (coachUserId !== newCoach?.userId && coachUserId !== actor.user.id) await tellCoachCancelled(tx, theirs[0]!, theirs.length, coachUserId, '', now);
    }
    if (changesCoach) await tellCoachAssigned(tx, after, moving.length, actor.user.id, now);
    const hours = [...hoursTaken.values()].reduce((sum, minutes) => sum + minutes, 0);
    if (changed.size || changesCoach) await audit(tx, actor, after, 'BOOKING_MOVED', `Moved ${bookingName(first)} from ${bookingWhen(first)} to ${bookingWhen(after)}${moving.length > 1 ? `, and ${moving.length - 1} later dates` : ''}${hours ? `, ${hours > 0 ? 'taking' : 'giving back'} ${formatDuration(Math.abs(hours))} of prepaid hours` : ''}`);
  });
  return bookingId;
}
/** The dates of each coach, because one date of a series can have a stand-in. */
function byCoach(bookings: FullBooking[]) {
  const coaches = new Map<string, FullBooking[]>();
  for (const booking of bookings) if (booking.coachUserId) coaches.set(booking.coachUserId, [...coaches.get(booking.coachUserId) ?? [], booking]);
  return coaches;
}
/** One message for each person, about their first date, however many there are. */
function oncePerPerson(bookings: FullBooking[], exceptId: string | null) {
  const people = new Map<string, { booking: FullBooking; place: FullPlace; more: number; placeIds: string[] }>();
  for (const booking of bookings) for (const place of booking.places) {
    if (place.status === 'CANCELLED' || !place.userId || place.userId === exceptId) continue;
    const key = `${place.userId}:${place.guestName}`;
    const seen = people.get(key);
    if (seen) { seen.more += 1; seen.placeIds.push(place.id); } else people.set(key, { booking, place, more: 0, placeIds: [place.id] });
  }
  return [...people.values()];
}
const changedSince = (booking: FullBooking, was: NonNullable<StaffMoveInput['was']>) => booking.startAt.getTime() !== Date.parse(was.startAt)
  || booking.endAt.getTime() !== Date.parse(was.endAt) || booking.coachMemberId !== was.memberId || changesTables(booking, was.tableIds);
const changesTables = (booking: FullBooking, tableIds: string[]) => booking.tables.length !== tableIds.length || booking.tables.some(row => !tableIds.includes(row.tableId));

/** The same change in days and clock time, so a weekly class stays at 7 pm
 * across a clock change. */
function shiftBetween(club: Business, from: Date, to: Date) {
  const days = Math.round((Date.parse(clubDate(club, to)) - Date.parse(clubDate(club, from))) / DAY);
  const minutes = minuteOfDay(localTime(club, to)) - minuteOfDay(localTime(club, from));
  return (at: Date) => {
    const total = minuteOfDay(localTime(club, at)) + minutes;
    const extraDays = Math.floor(total / 1440);
    const date = new Date(Date.parse(clubDate(club, at)) + (days + extraDays) * DAY).toISOString().slice(0, 10);
    return atClubMinute(club, date, total - extraDays * 1440);
  };
}
async function replacementPay(tx: Tx, booking: FullBooking, coach: Awaited<ReturnType<typeof coachById>> | null, minutes: number) {
  if (!coach) return { coachPay: 0, coachHourlyPay: null };
  const coachHourlyPay = booking.kind === 'CLASS' ? coach.groupHourlyPay : coach.oneToOneHourlyPay;
  if (coachHourlyPay !== null) return { coachPay: hourlyAmount(coachHourlyPay, minutes), coachHourlyPay };
  // An hourly 1-1 for a coach without a rate yet: paid once the rate is set.
  if (booking.kind === 'COACHING' && !booking.coachingTypeId) return { coachPay: 0, coachHourlyPay: null };
  const type = booking.classTypeId ? await tx.classType.findUniqueOrThrow({ where: { id: booking.classTypeId }, include: { coachRates: true } })
    : await tx.coachingType.findUniqueOrThrow({ where: { id: booking.coachingTypeId! }, include: { coachRates: true } });
  return { coachPay: coachedTerms(type, coach.memberId).coachPay, coachHourlyPay: null };
}

/** Who cancelling would affect, before anyone presses it. Counted the way
 * cancelByStaff() tells people. */
export async function previewCancelByStaff(actor: Actor, bookingId: string): Promise<StaffCancelPreview> {
  const { ids } = await withLaterDates(actor.club, bookingId, true);
  const bookings = await prisma.booking.findMany({ where: { id: { in: ids } }, include: bookingInclude, orderBy: { startAt: 'asc' } });
  const first = bookings.find(booking => booking.id === bookingId)!;
  assertMayChange(actor, [first]);
  return { one: cancelEffect([first]), series: bookings.length > 1 && mayChange(actor, bookings) ? cancelEffect(bookings) : null };
}
function cancelEffect(bookings: FullBooking[]): CancelEffect {
  const booked = bookings.map(booking => ({ booking, places: booking.places.filter(place => place.status !== 'CANCELLED') })).filter(row => row.places.length);
  const paid = booked.flatMap(row => row.places).filter(place => place.userId && place.price > 0 && (place.status === 'CONFIRMED' || (place.status === 'REQUESTED' && place.method === 'CREDITS')));
  return {
    dates: bookings.length, bookedDates: booked.length, players: oncePerPerson(bookings, null).map(({ place }) => playerName(place)),
    givesBack: paid.length > 0 || booked.some(row => row.places.some(place => place.method === 'BUNDLE' && place.status !== 'CANCELLED' && !place.bundleReturned)), moneyBecomesCredits: paid.some(place => place.method !== 'CREDITS'),
    walkIns: booked.flatMap(({ booking, places }) => places.filter(place => !place.userId).map(place => ({ name: place.guestName, startAt: booking.startAt.toISOString(), price: place.price }))),
  };
}

/** The club or the coach calls it off, so everyone gets everything back. */
export async function cancelByStaff(actor: Actor, bookingId: string, input: StaffCancelInput) {
  const { ids } = await withLaterDates(actor.club, bookingId, input.series);
  await retryingTransaction(async tx => {
    const now = new Date();
    const bookings = await lockBookings(tx, ids);
    const first = bookings[0]!;
    assertMayChange(actor, bookings);
    if (first.status === 'CANCELLED') throw new HttpError(409, 'This booking was already cancelled.');
    const ending = bookings.filter(booking => booking.status === 'ACTIVE');
    if (ending.some(booking => booking.coachPayoutId)) throw paidOut();
    const affected = oncePerPerson(ending, actor.user.id);
    const returned = new Map<string, number>();
    for (const booking of ending) {
      for (const place of booking.places) returned.set(place.id, await endPlace(tx, booking, place, { by: 'CLUB', reason: input.reason, everythingBack: true, actorId: actor.user.id, now }));
      await endBooking(tx, booking, { reason: input.reason, actorId: actor.user.id, now });
    }
    for (const { booking, place, more, placeIds } of affected) await tellCancelledByClub(tx, booking, place, input.reason, placeIds.reduce((sum, id) => sum + returned.get(id)!, 0), more);
    for (const [coachUserId, theirs] of byCoach(ending)) if (coachUserId !== actor.user.id) await tellCoachCancelled(tx, theirs[0]!, theirs.length, coachUserId, input.reason, now);
    await audit(tx, actor, first, 'BOOKING_CANCELLED', `Cancelled ${bookingName(first)}, ${bookingWhen(first)}${ending.length > 1 ? `, and ${ending.length - 1} later dates` : ''}${input.reason ? `. Reason: ${input.reason}` : ''}`);
  });
  return bookingId;
}

/** Put someone in a class. */
export async function addPlace(actor: Actor, bookingId: string, input: AddPlaceInput) {
  const player = await whoFor(actor.club, input.for, input.method);
  if (!await prisma.booking.findFirst({ where: { id: bookingId, businessId: actor.club.id, kind: 'CLASS' } })) throw new HttpError(404, 'Class not found');
  await releaseExpiredHolds({ bookingId });
  await retryingTransaction(async tx => {
    const now = new Date();
    const booking = await lockBooking(tx, bookingId, { walletUserIds: player.userId ? [player.userId] : [] });
    const receipt = await claimStaffWrite(tx, actor.club.id, input.idempotencyKey,
      ['ADD_CLASS_PLACE', actor.user.id, bookingId, player.userId, player.guestName, player.guestAge, input.method, input.price ?? null], bookingId);
    if (receipt.replay) return;
    if (booking.status === 'CANCELLED') throw new HttpError(409, 'This class was cancelled.');
    const places = booking.places.filter(place => place.status !== 'CANCELLED');
    if (places.length >= booking.capacity!) throw new HttpError(409, 'This class is full.');
    if (player.userId && places.some(place => place.userId === player.userId && place.guestName === player.guestName)) throw new HttpError(409, 'They already have a place in this class.');
    const price = input.method === 'FREE' ? 0 : input.method === 'COUNTER' ? input.price ?? booking.classType!.price : booking.classType!.price;
    if (input.method === 'CREDITS' && await creditBalance(tx, { businessId: actor.club.id, userId: player.userId! }, now) < price) throw notEnough();
    const place = await addConfirmedPlace(tx, actor, bookingId, player, input.method, price, now);
    await enqueueCalendarSync(tx, bookingId);
    const after = await reload(tx, bookingId);
    const added = placeIn(after, place.id);
    if (player.userId !== actor.user.id) await tellConfirmed(tx, after, added);
    await audit(tx, actor, after, 'PLACE_ADDED', `Added ${playerName(added)} to ${bookingName(after)}, ${bookingWhen(after)}`);
  });
  return bookingId;
}

export async function updateBooking(actor: Actor, bookingId: string, { notesWere, ...input }: { notes?: string; notesWere?: string; coachPayDue?: boolean }) {
  await retryingTransaction(async tx => {
    const found = await tx.booking.findFirst({ where: { id: bookingId, businessId: actor.club.id }, select: { id: true } });
    if (!found) throw new HttpError(404, 'Booking not found');
    const booking = await lockBooking(tx, bookingId);
    if (input.notes !== undefined) {
      assertRunsSession(actor.member, booking);
      if (notesWere !== undefined && notesWere !== booking.notes && input.notes !== booking.notes) throw new HttpError(409, 'Someone else changed these notes while you had them open, so yours are not saved yet.');
    }
    if (input.coachPayDue !== undefined) {
      if (!can(actor.member, 'MONEY')) throw new HttpError(403, 'Only someone who looks after the club’s money can change coach pay.');
      if (!booking.coachMemberId) throw new HttpError(400, 'This booking has no coach.');
      if (booking.coachPayoutId) throw paidOut();
      if (input.coachPayDue !== booking.coachPayDue) await recordAudit(tx, actor.user, {
        businessId: actor.club.id, action: COACH_PAY_CHANGED, resourceType: 'CoachPay', resourceId: booking.id,
        summary: `${input.coachPayDue ? 'Will pay' : 'Will not pay'} ${booking.coachMember!.user.name} for ${bookingName(booking)}, ${bookingWhen(booking)}`,
      });
    }
    // Saving what is already there must not look like a change: a player who is
    // confirming a cancellation or a move would be sent back to review it.
    const data = { ...(input.notes !== undefined && input.notes !== booking.notes ? { notes: input.notes } : {}), ...(input.coachPayDue !== undefined && input.coachPayDue !== booking.coachPayDue ? { coachPayDue: input.coachPayDue } : {}) };
    if (Object.keys(data).length) await tx.booking.update({ where: { id: bookingId }, data });
  });
  return bookingId;
}
