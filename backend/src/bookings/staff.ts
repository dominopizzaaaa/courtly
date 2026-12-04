import { randomUUID } from 'node:crypto';
import type { Business, Prisma } from '@prisma/client';
import { can } from '../access.js';
import type { AddPlaceInput, BookFor, CreditUse, StaffBookingInput, StaffCancelInput, StaffMoveInput } from '../contract.js';
import { atClubMinute, clubDate, clubWhen, localTime, minuteOfDay, weeksLater } from '../club-time.js';
import { enqueueCalendarSync } from '../calendar-sync.js';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockCoaches, lockOutlets, lockWallet } from '../locks.js';
import { creditBalance, spendCredits } from '../money/credits.js';
import { recordCounterPlaceOrder } from '../money/orders.js';
import { coachedTerms, SLOT_MINUTES } from '../pricing.js';
import { clashText, DAY, isOnGrid, loadCommitments, loadOutletTimes, overlaps, plus, type Commitment, type Interval, type OutletTimes, type PricedTable } from './availability.js';
import { endBooking, endPlace, lockBooking, lockBookings, releaseExpiredHolds, reload } from './ending.js';
import { announceMove, moveBooking, reminderFor, rememberPlayer } from './engine.js';
import type { FullBooking } from './json.js';
import { bookingName, bookingWhen, playerName, tellCancelledByClub, tellCoachAssigned, tellCoachCancelled, tellCoachMoved, tellConfirmed } from './news.js';
import { assertRunsSession, audit, paidOut, type Actor } from './places.js';
import { coachedType, listPrice, named } from './target.js';

type Tx = Prisma.TransactionClient;

/**
 * What the booking desk and coaches do. They may ignore opening hours, notice,
 * length and advance limits, but never double-book a table or a coach.
 */

/** Walk-ins are often typed in after they started. */
const LATEST_ENTRY = DAY;

/** Book several dates at once, or none: every date that clashes is named. */
export async function createByStaff(actor: Actor, input: StaffBookingInput): Promise<string[]> {
  const { club, member, user } = actor;
  const desk = can(member, 'BOOKINGS');
  if (!desk && !(input.kind === 'COACHING' && member.isCoach && input.memberId === member.id)) throw new HttpError(403, 'Coaches can only book their own 1-1 sessions. Ask the booking desk for anything else.');
  if (!desk && input.kind === 'COACHING' && input.method !== 'CREDITS') throw new HttpError(403, 'Coaches can only book with the player’s credits. Ask the booking desk to take another payment.');
  const now = new Date();
  const first = new Date(input.startAt);
  if (!isOnGrid(club, first)) throw new HttpError(400, `Start times are every ${SLOT_MINUTES} minutes.`);
  if (first.getTime() < now.getTime() - LATEST_ENTRY) throw new HttpError(400, 'That was more than a day ago.');
  const tableIds = [...new Set(input.tableIds)];
  if (!tableIds.length && input.kind !== 'COACHING') throw new HttpError(400, 'Please choose at least one table.');

  const plan = await planFor(club, input);
  const player = 'for' in input ? await whoFor(club, input.for, input.method) : null;
  if (plan.coach && player?.userId === plan.coach.userId) throw new HttpError(400, 'A coach can’t have a session with themselves.');
  const slots: Interval[] = Array.from({ length: input.weeks }, (_, week) => { const startAt = weeksLater(club, first, week); return { startAt, endAt: plus(startAt, plan.minutes) }; });
  const window = { startAt: first, endAt: slots.at(-1)!.endAt };
  await releaseExpiredHolds({ outletId: input.outletId, coachUserId: plan.coach?.userId, window }, now);

  return retryingTransaction(async tx => {
    await lockOutlets(tx, input.outletId);
    if (plan.coach) await lockCoaches(tx, plan.coach.userId);
    if (player?.userId) await lockWallet(tx, club.id, player.userId);
    const times = await loadOutletTimes(tx, club, input.outletId, window, { now });
    if (!times) throw new HttpError(404, 'Outlet not found');
    const tables = chosenTables(times, tableIds);
    const commitments = plan.coach ? await loadCommitments(tx, plan.coach.userId, window, { now, google: false }) : [];
    const { clashes, tablesAt } = findClashes(club, slots, { times, tables, pickFrom: tableIds.length ? null : plan.tierId, commitments, coachName: plan.coach?.name ?? '' });
    if (clashes.length) throw clashError(clashes, 'Nothing was booked.');

    const prices = slots.map((slot, index) => 'method' in input
      ? input.method === 'FREE' ? 0 : input.method === 'COUNTER' && input.price !== undefined ? input.price
        : input.kind === 'TABLE' ? listPrice(club, tablesAt[index]!, slot.startAt, plan.minutes) : plan.price
      : 0);
    if (player?.userId && 'method' in input && input.method === 'CREDITS') await assertEnoughCredits(tx, club.id, player.userId, input.kind, prices.reduce((sum, price) => sum + price, 0), now);

    const seriesId = slots.length > 1 ? randomUUID() : null;
    const ids: string[] = [];
    for (const [index, slot] of slots.entries()) {
      const booking = await tx.booking.create({ data: {
        businessId: club.id, outletId: input.outletId, kind: input.kind, ...slot, title: input.kind === 'BLOCK' ? input.title : '', notes: input.notes,
        classTypeId: input.kind === 'CLASS' ? input.classTypeId : null, capacity: plan.capacity, coachingTypeId: input.kind === 'COACHING' ? input.coachingTypeId : null,
        coachMemberId: plan.coach?.memberId ?? null, coachUserId: plan.coach?.userId ?? null, coachPay: plan.coachPay, seriesId, createdById: user.id, reminderSentAt: reminderFor(slot.startAt, now),
        tables: { create: tablesAt[index]!.map(table => ({ tableId: table.id, ...slot })) },
      } });
      ids.push(booking.id);
      if (player && 'method' in input) await addConfirmedPlace(tx, actor, booking.id, player, input.method, prices[index]!, now);
      await enqueueCalendarSync(tx, booking.id);
    }
    const firstBooking = await reload(tx, ids[0]!);
    await tellCoachAssigned(tx, firstBooking, ids.length, user.id, now);
    await audit(tx, actor, firstBooking, 'BOOKING_CREATED', `Booked ${bookingName(firstBooking)}${player ? ` for ${playerName(firstBooking.places[0]!)}` : ''}, ${bookingWhen(firstBooking)}${ids.length > 1 ? `, weekly for ${ids.length} weeks` : ''}`);
    return ids;
  });
}

type Plan = { minutes: number; price: number; coachPay: number; capacity: number | null; tierId: string | null; coach: { memberId: string; userId: string; name: string } | null };
async function planFor(club: Business, input: StaffBookingInput): Promise<Plan> {
  const plain = { price: 0, coachPay: 0, capacity: null, tierId: null, coach: null };
  if (input.kind === 'TABLE' || input.kind === 'BLOCK') return { ...plain, minutes: input.minutes };
  if (input.kind === 'COACHING') {
    const { type, coach } = await coachedType(prisma, club, input.coachingTypeId, input.memberId);
    return { ...plain, ...coachedTerms(type, coach.memberId), minutes: type.minutes, tierId: type.tierId, coach };
  }
  const type = await prisma.classType.findFirst({ where: { id: input.classTypeId, businessId: club.id, active: true }, include: { coachRates: true } });
  if (!type) throw new HttpError(404, 'That kind of class is no longer offered.');
  const coach = input.memberId ? await coachById(club, input.memberId) : null;
  return { ...plain, minutes: type.minutes, capacity: type.capacity, coachPay: coachedTerms(type, coach?.memberId ?? null).coachPay, coach };
}
async function coachById(club: Business, memberId: string) {
  const member = await prisma.clubMember.findFirst({ where: { id: memberId, businessId: club.id, active: true, isCoach: true }, include: { user: { select: { name: true } } } });
  if (!member) throw new HttpError(404, 'Coach not found');
  return { memberId: member.id, userId: member.userId, name: member.user.name };
}

type Player = { userId: string | null; guestName: string; guestAge: number | null };
/** Only people this club already knows; anyone else is typed as a walk-in. */
async function whoFor(club: Business, who: BookFor, method: 'FREE' | 'CREDITS' | 'COUNTER'): Promise<Player> {
  if ('walkIn' in who) {
    if (method === 'CREDITS') throw new HttpError(400, 'A walk-in has no credits. Choose a player, or another way to pay.');
    return { userId: null, guestName: who.walkIn, guestAge: null };
  }
  if (!await prisma.clubPlayer.findUnique({ where: { businessId_userId: { businessId: club.id, userId: who.userId } } })) throw new HttpError(404, 'Player not found');
  return { userId: who.userId, guestName: who.guest?.name ?? '', guestAge: who.guest?.age ?? null };
}
/** Never says how many credits there are: coaches may only know "not enough". */
async function assertEnoughCredits(tx: Tx, businessId: string, userId: string, use: CreditUse, needed: number, now: Date) {
  if (await creditBalance(tx, { businessId, userId }, use, now) < needed) throw new HttpError(409, 'This player does not have enough credits for this.', { code: 'NOT_ENOUGH_CREDITS' });
}

async function addConfirmedPlace(tx: Tx, actor: Actor, bookingId: string, player: Player, method: 'FREE' | 'CREDITS' | 'COUNTER', price: number, now: Date) {
  const place = await tx.place.create({ data: { businessId: actor.club.id, bookingId, ...player, status: 'CONFIRMED', method, price } });
  if (player.userId) await rememberPlayer(tx, actor.club.id, player.userId);
  const booking = await reload(tx, bookingId);
  if (method === 'CREDITS') await spendCredits(tx, { businessId: actor.club.id, userId: player.userId! }, booking.kind as CreditUse, price, place.id, actor.user.id, now);
  if (method === 'COUNTER') await recordCounterPlaceOrder(tx, place, named(actor.club, bookingName(booking), booking.startAt), actor.user.id);
  if (player.userId !== actor.user.id) await tellConfirmed(tx, booking, booking.places.find(row => row.id === place.id)!);
  return place;
}

/* Clashes ----------------------------------------------------------------- */

type Clash = { startAt: Date; text: string };
function chosenTables(times: OutletTimes, tableIds: string[]) {
  const tables = times.tables.filter(table => tableIds.includes(table.id));
  if (tables.length !== tableIds.length) throw new HttpError(404, 'One of those tables is no longer at this outlet.');
  return tables;
}
function findClashes(club: Business, slots: Interval[], check: { times: OutletTimes; tables: PricedTable[]; /** Set (or null for any) when no table was chosen. */ pickFrom: string | null; commitments: Commitment[]; coachName: string }) {
  const clashes: Clash[] = [];
  const tablesAt = slots.map(slot => {
    const problems: string[] = [];
    let tables = check.tables;
    if (tables.length) {
      const taken = tables.filter(table => !check.times.isTableFree(table.id, slot)).map(table => table.number);
      if (taken.length) problems.push(taken.length > 1 ? `Tables ${taken.join(', ')} are taken` : `Table ${taken[0]} is taken`);
    } else {
      tables = check.times.freeTables(slot, check.pickFrom).sort((a, b) => a.tier.hourlyPrice - b.tier.hourlyPrice).slice(0, 1);
      if (!tables.length) problems.push('no suitable table is free');
    }
    const busy = check.commitments.find(commitment => overlaps(commitment, slot));
    if (busy) problems.push(clashText(club, check.coachName, busy));
    if (problems.length) clashes.push({ startAt: slot.startAt, text: `${clubWhen(club, slot.startAt)} (${problems.join('; ')})` });
    return tables;
  });
  return { clashes, tablesAt };
}
const clashError = (clashes: Clash[], outcome: string) => new HttpError(409, `${outcome} ${clashes.length > 1 ? 'These times clash' : 'This time clashes'}: ${clashes.map(clash => clash.text).join('. ')}.`, {
  code: 'SLOT_TAKEN', clashes: clashes.map(clash => ({ startAt: clash.startAt.toISOString(), reason: clash.text })),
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
/** Coaches run their own 1-1s; everything else belongs to the booking desk. */
function assertMayChange(actor: Actor, booking: FullBooking) {
  if (can(actor.member, 'BOOKINGS')) return;
  if (booking.kind !== 'COACHING' || booking.coachMemberId !== actor.member.id) throw new HttpError(403, 'Coaches can only change their own 1-1 sessions. Ask the booking desk for anything else.');
}

/** Moving never changes what anyone paid. */
export async function moveByStaff(actor: Actor, bookingId: string, input: StaffMoveInput) {
  const { club } = actor;
  const to = new Date(input.startAt);
  if (!isOnGrid(club, to)) throw new HttpError(400, `Start times are every ${SLOT_MINUTES} minutes.`);
  const tableIds = [...new Set(input.tableIds)];
  if (!tableIds.length) throw new HttpError(400, 'Please choose at least one table.');
  const { booking: found, ids } = await withLaterDates(club, bookingId, input.series);
  const newCoach = input.memberId && input.memberId !== found.coachMemberId ? await coachById(club, input.memberId) : null;
  if (input.memberId === null && found.kind === 'COACHING') throw new HttpError(400, 'A 1-1 needs a coach.');
  if (newCoach && !['CLASS', 'COACHING'].includes(found.kind)) throw new HttpError(400, 'Only classes and 1-1 sessions have a coach.');
  if (newCoach && !can(actor.member, 'BOOKINGS')) throw new HttpError(403, 'Ask the booking desk to change the coach.');
  await releaseExpiredHolds({ outletId: found.outletId, coachUserId: newCoach?.userId ?? found.coachUserId ?? undefined });

  await retryingTransaction(async tx => {
    const now = new Date();
    const bookings = await lockBookings(tx, ids, { coachUserIds: newCoach ? [newCoach.userId] : [] });
    const first = bookings[0]!;
    assertMayChange(actor, first);
    if (first.status === 'CANCELLED') throw new HttpError(409, 'This booking was cancelled.');
    const moving = bookings.filter(booking => booking.status === 'ACTIVE');
    if (moving.some(booking => booking.coachPayoutId)) throw paidOut();
    const shift = shiftBetween(club, first.startAt, to);
    const slots = moving.map(booking => {
      const startAt = booking.id === first.id ? to : shift(booking.startAt);
      return { startAt, endAt: input.minutes ? plus(startAt, input.minutes) : new Date(startAt.getTime() + booking.endAt.getTime() - booking.startAt.getTime()) };
    });
    const window = { startAt: new Date(Math.min(...slots.map(slot => slot.startAt.getTime()))), endAt: new Date(Math.max(...slots.map(slot => slot.endAt.getTime()))) };
    const coach = input.memberId === null ? null : newCoach ?? (first.coachMember ? { memberId: first.coachMember.id, userId: first.coachMember.userId, name: first.coachMember.user.name } : null);

    const times = await loadOutletTimes(tx, club, first.outletId, window, { now, ignoreBookingIds: moving.map(booking => booking.id) });
    if (!times) throw new HttpError(409, 'This outlet is closed. Open it again before moving bookings there.');
    const tables = chosenTables(times, tableIds);
    const commitments = coach ? await loadCommitments(tx, coach.userId, window, { now, ignoreBookingIds: moving.map(booking => booking.id), google: false }) : [];
    const { clashes } = findClashes(club, slots, { times, tables, pickFrom: null, commitments, coachName: coach?.name ?? '' });
    if (clashes.length) throw clashError(clashes, 'Nothing was moved.');

    // Later dates first when moving later, so none lands on one still to move.
    const order = moving.map((booking, index) => ({ booking, slot: slots[index]! }));
    if (to > first.startAt) order.reverse();
    for (const { booking, slot } of order) {
      const changesCoach = coach?.memberId !== (booking.coachMemberId ?? undefined);
      await moveBooking(tx, booking, { ...slot, tableIds, ...(changesCoach ? { coach: { memberId: coach?.memberId ?? null, userId: coach?.userId ?? null, coachPay: await coachPayFor(tx, booking, coach?.memberId ?? null) } } : {}) }, now);
      for (const place of booking.places) {
        if (place.status === 'CANCELLED') continue;
        // Staff settled it, so an open question about moving is answered. A hold
        // must still end before the session starts.
        const holdExpiresAt = place.holdExpiresAt && place.holdExpiresAt > slot.startAt ? slot.startAt : place.holdExpiresAt;
        if (place.moveToStartAt || holdExpiresAt !== place.holdExpiresAt) await tx.place.update({ where: { id: place.id }, data: { moveToStartAt: null, moveRequestedAt: null, holdExpiresAt } });
      }
      if (slot.startAt.getTime() !== booking.startAt.getTime() || slot.endAt.getTime() !== booking.endAt.getTime() || changesTables(booking, tableIds)) await announceMove(tx, booking, now, actor.user.id);
    }
    const after = await reload(tx, first.id);
    if (coach?.userId !== (first.coachUserId ?? undefined)) {
      if (first.coachUserId && first.coachUserId !== actor.user.id) await tellCoachCancelled(tx, first, moving.length, first.coachUserId, '', now);
      await tellCoachAssigned(tx, after, moving.length, actor.user.id, now);
    } else await tellCoachMoved(tx, after, first.startAt, moving.length, actor.user.id, now);
    await audit(tx, actor, after, 'BOOKING_MOVED', `Moved ${bookingName(first)} from ${bookingWhen(first)} to ${bookingWhen(after)}${moving.length > 1 ? `, and ${moving.length - 1} later dates` : ''}`);
  });
  return bookingId;
}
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
async function coachPayFor(tx: Tx, booking: FullBooking, memberId: string | null) {
  const type = booking.classTypeId ? await tx.classType.findUniqueOrThrow({ where: { id: booking.classTypeId }, include: { coachRates: true } })
    : await tx.coachingType.findUniqueOrThrow({ where: { id: booking.coachingTypeId! }, include: { coachRates: true } });
  return coachedTerms(type, memberId).coachPay;
}

/** The club or the coach calls it off, so everyone gets everything back. */
export async function cancelByStaff(actor: Actor, bookingId: string, input: StaffCancelInput) {
  const { ids } = await withLaterDates(actor.club, bookingId, input.series);
  await retryingTransaction(async tx => {
    const now = new Date();
    const bookings = (await lockBookings(tx, ids));
    const first = bookings[0]!;
    assertMayChange(actor, first);
    if (first.status === 'CANCELLED') throw new HttpError(409, 'This booking was already cancelled.');
    const ending = bookings.filter(booking => booking.status === 'ACTIVE');
    if (ending.some(booking => booking.coachPayoutId)) throw paidOut();
    for (const booking of ending) {
      for (const place of booking.places.filter(candidate => candidate.status !== 'CANCELLED')) {
        const returned = await endPlace(tx, booking, place, { by: 'CLUB', reason: input.reason, everythingBack: true, actorId: actor.user.id, now });
        if (place.userId !== actor.user.id) await tellCancelledByClub(tx, booking, place, input.reason, returned);
      }
      await endBooking(tx, booking, { reason: input.reason, actorId: actor.user.id, now });
    }
    if (first.coachUserId && first.coachUserId !== actor.user.id) await tellCoachCancelled(tx, first, ending.length, first.coachUserId, input.reason, now);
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
    if (booking.status === 'CANCELLED') throw new HttpError(409, 'This class was cancelled.');
    const places = booking.places.filter(place => place.status !== 'CANCELLED');
    if (places.length >= booking.capacity!) throw new HttpError(409, 'This class is full.');
    if (player.userId && places.some(place => place.userId === player.userId && place.guestName === player.guestName)) throw new HttpError(409, 'They already have a place in this class.');
    const price = input.method === 'FREE' ? 0 : input.method === 'COUNTER' ? input.price ?? booking.classType!.price : booking.classType!.price;
    if (input.method === 'CREDITS') await assertEnoughCredits(tx, actor.club.id, player.userId!, 'CLASS', price, now);
    const place = await addConfirmedPlace(tx, actor, bookingId, player, input.method, price, now);
    await enqueueCalendarSync(tx, bookingId);
    const after = await reload(tx, bookingId);
    await audit(tx, actor, after, 'PLACE_ADDED', `Added ${playerName(after.places.find(row => row.id === place.id)!)} to ${bookingName(after)}, ${bookingWhen(after)}`);
  });
  return bookingId;
}

export async function updateBooking(actor: Actor, bookingId: string, input: { notes?: string; coachPayDue?: boolean }) {
  await retryingTransaction(async tx => {
    const found = await tx.booking.findFirst({ where: { id: bookingId, businessId: actor.club.id }, select: { id: true } });
    if (!found) throw new HttpError(404, 'Booking not found');
    const booking = await lockBooking(tx, bookingId);
    if (input.notes !== undefined) assertRunsSession(actor.member, booking);
    if (input.coachPayDue !== undefined) {
      if (!can(actor.member, 'MONEY')) throw new HttpError(403, 'Only someone who looks after the club’s money can change coach pay.');
      if (!booking.coachMemberId) throw new HttpError(400, 'This booking has no coach.');
      if (booking.coachPayoutId) throw paidOut();
      if (input.coachPayDue !== booking.coachPayDue) await audit(tx, actor, booking, 'COACH_PAY_CHANGED', `${input.coachPayDue ? 'Will pay' : 'Will not pay'} ${booking.coachMember!.user.name} for ${bookingName(booking)}, ${bookingWhen(booking)}`);
    }
    await tx.booking.update({ where: { id: bookingId }, data: input });
  });
  return bookingId;
}
