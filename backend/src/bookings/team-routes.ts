import { Router, type Request } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { can, emailSearch, requirePermission, type TeamRequest } from '../access.js';
import type { AddPlaceInput, BookFor, CalendarBooking, CalendarRange, LiveTables, PlayerMatch, StaffBookingInput, StaffCancelInput, StaffCancelPlaceInput, StaffCancelPreview, StaffMoveInput } from '../contract.js';
import { clubDate } from '../club-time.js';
import { closureJson } from '../clubs/json.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { creditBalance } from '../money/credits.js';
import { coachedTerms, hourlyAmount, SLOT_MINUTES } from '../pricing.js';
import { addDays, DAY, dayWindow, during, holdsItsTime, MINUTE } from './availability.js';
import { bookingCents, cents, coachingLength, date, guest, id, instant, longMinutes, minutes, nothing, oneCoachingLength, reason } from './input.js';
import { calendarBookingJson, calendarInclude, seesDetails } from './json.js';
import { acceptPlace, cancelPlaceByStaff, declinePlace, markAttendance, type Actor } from './places.js';
import { addPlace, cancelByStaff, createByStaff, moveByStaff, previewByStaff, previewCancelByStaff, updateBooking } from './staff.js';
import { bookingOptions } from './options.js';
import { clubToday } from './today.js';

/** The staff calendar and everything pressed on it. After requireTeam. */
export const bookingsTeamRouter = Router({ mergeParams: true });
const desk = requirePermission('BOOKINGS');
const actorOf = (req: TeamRequest): Actor => ({ club: req.club, member: req.member, user: req.auth.user });
const param = (req: Request, name: string) => String(req.params[name]);

async function bookingsJson(req: TeamRequest, ids: string[]): Promise<CalendarBooking[]> {
  const rows = await prisma.booking.findMany({ where: { id: { in: ids }, businessId: req.club.id }, include: calendarInclude, orderBy: { startAt: 'asc' } });
  return rows.map(row => calendarBookingJson(row, req.member, { cancelledPlaces: true }));
}
async function bookingJson(req: TeamRequest, bookingId: string) {
  const [booking] = await bookingsJson(req, [bookingId]);
  if (!booking) throw new HttpError(404, 'Booking not found');
  return booking;
}

/* Looking ----------------------------------------------------------------- */

bookingsTeamRouter.get('/calendar', asyncRoute<TeamRequest>(async (req, res) => {
  const query = z.object({ from: date, to: date, outletId: id.optional(), memberId: id.optional() }).parse(req.query);
  // A large club has thousands of bookings in a month, with everyone in them.
  if (query.to < query.from || query.to > addDays(query.from, 13)) throw new HttpError(400, 'Please ask for at most two weeks at a time.');
  const window = { startAt: dayWindow(req.club, query.from).startAt, endAt: dayWindow(req.club, query.to).endAt };
  const load = (which: Prisma.BookingWhereInput) => prisma.booking.findMany({
    where: { AND: [which, { businessId: req.club.id, ...during(window), ...(query.outletId ? { outletId: query.outletId } : {}), ...(query.memberId ? { coachMemberId: query.memberId } : {}) }] },
    include: calendarInclude, orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
  });
  const [bookings, cancelled, closures] = await Promise.all([
    load(holdsItsTime(new Date())),
    // Not the requests and holds that simply ran out.
    load({ status: 'CANCELLED', kind: { not: 'BLOCK' }, OR: [{ kind: 'CLASS' }, { places: { some: { cancelledBy: { not: 'SYSTEM' } } } }] }),
    prisma.closure.findMany({ where: { outlet: { businessId: req.club.id }, ...(query.outletId ? { outletId: query.outletId } : {}), startAt: { lt: window.endAt }, endAt: { gt: window.startAt } }, orderBy: { startAt: 'asc' } }),
  ]);
  res.json({
    bookings: bookings.map(row => calendarBookingJson(row, req.member)),
    cancelled: cancelled.filter(row => seesDetails(req.member, row)).map(row => calendarBookingJson(row, req.member, { cancelledPlaces: true })),
    closures: closures.map(closureJson),
  } satisfies CalendarRange);
}));
bookingsTeamRouter.get('/bookings/:id', asyncRoute<TeamRequest>(async (req, res) => { res.json(await bookingJson(req, param(req, 'id'))); }));
bookingsTeamRouter.get('/today', asyncRoute<TeamRequest>(async (req, res) => { res.json(await clubToday(req.club, req.member)); }));

bookingsTeamRouter.get('/booking-options', asyncRoute<TeamRequest>(async (req, res) => { res.json(await bookingOptions(req.club)); }));

bookingsTeamRouter.get('/live', desk, asyncRoute<TeamRequest>(async (req, res) => {
  const { outletId } = z.object({ outletId: id }).parse(req.query);
  const outlet = await prisma.outlet.findFirst({ where: { id: outletId, businessId: req.club.id }, include: { tables: { where: { active: true }, orderBy: { number: 'asc' }, select: { id: true } } } });
  if (!outlet) throw new HttpError(404, 'Outlet not found');
  const now = new Date();
  const rows = await prisma.booking.findMany({
    where: {
      businessId: req.club.id, outletId, ...holdsItsTime(now), ...during({ startAt: now, endAt: dayWindow(req.club, clubDate(req.club, now)).endAt }),
    }, include: calendarInclude, orderBy: { startAt: 'asc' },
  });
  res.json({ now: now.toISOString(), tables: outlet.tables.map(table => {
    const its = rows.filter(row => row.tables.some(held => held.tableId === table.id));
    const current = its.find(row => row.startAt <= now); const next = its.find(row => row.startAt > now);
    return { tableId: table.id, current: current ? calendarBookingJson(current, req.member) : null, next: next ? calendarBookingJson(next, req.member) : null };
  }) } satisfies LiveTables);
}));

bookingsTeamRouter.get('/player-search', asyncRoute<TeamRequest>(async (req, res) => {
  const { club, member } = req;
  if (!can(member, 'BOOKINGS') && !member.isCoach) throw new HttpError(403, 'Your role at this club does not include this.');
  const query = z.object({ q: z.string().trim().max(80), price: z.coerce.number().int().min(0).optional(), use: z.enum(['TABLE', 'CLASS', 'COACHING']).optional() }).parse(req.query);
  if (query.q.length < 2) { res.json([]); return; }
  // A coach may look people up by name, not test which emails exist.
  // The desk may find someone by their whole address: emailSearch() says how much of one counts.
  const byName = { name: { contains: query.q, mode: 'insensitive' as const } };
  const digits = query.q.replace(/\D/g, '');
  const players = await prisma.clubPlayer.findMany({
    where: { businessId: club.id, user: can(member, 'BOOKINGS') ? { OR: [byName, { email: emailSearch(member, query.q) }, ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : [])] } : byName },
    include: { user: { select: { id: true, name: true, phone: true } } }, orderBy: { user: { name: 'asc' } }, take: 12,
  });
  const mayAsk = query.price !== undefined && query.use && (can(member, 'BOOKINGS') || (query.use === 'COACHING' && await isOwnPrice(club, member.id, query.price)));
  res.json(await Promise.all(players.map(async ({ user }) => ({
    userId: user.id, name: user.name, enoughFor: mayAsk ? await creditBalance(prisma, { businessId: club.id, userId: user.id }) >= query.price! : null,
    ...(user.phone.replace(/\D/g, '').length >= 4 ? { hint: `ends ${user.phone.replace(/\D/g, '').slice(-4)}` } : {}),
  }))) satisfies PlayerMatch[]);
}));
/** Coaches may learn only "enough" or "not enough" for a real session. Any other
 * amount could be used to work out someone's balance. */
async function isOwnPrice({ id: businessId, maxBookingMinutes }: { id: string; maxBookingMinutes: number }, memberId: string, price: number) {
  const types = await prisma.coachingType.findMany({ where: { businessId, active: true }, include: { coachRates: { where: { memberId } } } });
  const member = await prisma.clubMember.findFirst({ where: { id: memberId, businessId }, include: { coachTier: true } });
  const hourlyPrice = member?.coachTier?.hourlyPrice ?? null;
  if (hourlyPrice !== null) {
    // Only lengths a player could book: the staff preview already answers for those.
    const lengths = Array.from({ length: Math.min(DAY / MINUTE, maxBookingMinutes) / SLOT_MINUTES }, (_, index) => (index + 1) * SLOT_MINUTES);
    return lengths.some(length => hourlyAmount(hourlyPrice, length) === price);
  }
  return types.some(type => coachedTerms(type, memberId, member?.coachTier?.price).price === price);
}

/* Booking ----------------------------------------------------------------- */

const bookFor = z.union([
  z.object({ userId: id, guest: guest.optional() }).strict(), z.object({ walkIn: z.string().trim().min(1, 'Enter the walk-in’s name.').max(120) }).strict(),
]) satisfies z.ZodType<BookFor, unknown>;
const staffMethod = z.enum(['FREE', 'CREDITS', 'COUNTER']);
const tableIds = z.array(id).max(60);
const common = { outletId: id, startAt: instant, tableIds, weeks: z.number().int().min(1).max(52), notes: z.string().trim().max(2000), leaveOut: z.array(instant).max(51).optional() };
const create = z.discriminatedUnion('kind', [
  z.object({ ...common, kind: z.literal('TABLE'), minutes, for: bookFor, method: z.enum([...staffMethod.options, 'PASS']), price: cents.optional() }).strict(),
  z.object({ ...common, kind: z.literal('BLOCK'), minutes: longMinutes, title: z.string().trim().max(120) }).strict(),
  z.object({ ...common, kind: z.literal('CLASS'), classTypeId: id, memberId: id.nullable() }).strict(),
  z.object({ ...common, kind: z.literal('COACHING'), ...coachingLength, memberId: id, for: bookFor, method: z.enum([...staffMethod.options, 'BUNDLE']), price: bookingCents.optional() }).strict(),
]).refine(value => value.kind !== 'COACHING' || oneCoachingLength(value), 'Choose one coaching length.') satisfies z.ZodType<StaffBookingInput, unknown>;
const move = z.object({ startAt: instant, minutes: longMinutes.optional(), tableIds, memberId: id.nullable().optional(), series: z.boolean(), was: z.object({ startAt: instant, endAt: instant, tableIds, memberId: id.nullable() }).strict().optional() }).strict() satisfies z.ZodType<StaffMoveInput, unknown>;
const cancel = z.object({ reason, series: z.boolean() }).strict() satisfies z.ZodType<StaffCancelInput, unknown>;
const placeInput = z.object({ idempotencyKey: z.string().min(8).max(100), for: bookFor, method: staffMethod, price: cents.optional() }).strict() satisfies z.ZodType<AddPlaceInput, unknown>;
const cancelPlace = z.object({ reason, giveBack: z.boolean(), byClub: z.boolean().optional() }).strict() satisfies z.ZodType<StaffCancelPlaceInput, unknown>;

// The engine decides what a coach without BOOKINGS may do with their own 1-1s.
bookingsTeamRouter.post('/bookings', asyncRoute<TeamRequest>(async (req, res) => {
  const ids = await createByStaff(actorOf(req), create.parse(req.body));
  res.status(201).json({ bookings: await bookingsJson(req, ids) });
}));
bookingsTeamRouter.post('/bookings/preview', asyncRoute<TeamRequest>(async (req, res) => { res.json(await previewByStaff(actorOf(req), create.parse(req.body))); }));
bookingsTeamRouter.patch('/bookings/:id', asyncRoute<TeamRequest>(async (req, res) => {
  const input = z.object({ notes: z.string().trim().max(2000).optional(), notesWere: z.string().max(2000).optional(), coachPayDue: z.boolean().optional() }).strict().parse(req.body);
  res.json(await bookingJson(req, await updateBooking(actorOf(req), param(req, 'id'), input)));
}));
bookingsTeamRouter.post('/bookings/:id/move', asyncRoute<TeamRequest>(async (req, res) => {
  res.json(await bookingJson(req, await moveByStaff(actorOf(req), param(req, 'id'), move.parse(req.body))));
}));
bookingsTeamRouter.get('/bookings/:id/cancel', asyncRoute<TeamRequest>(async (req, res) => { res.json(await previewCancelByStaff(actorOf(req), param(req, 'id')) satisfies StaffCancelPreview); }));
bookingsTeamRouter.post('/bookings/:id/cancel', asyncRoute<TeamRequest>(async (req, res) => {
  res.json(await bookingJson(req, await cancelByStaff(actorOf(req), param(req, 'id'), cancel.parse(req.body))));
}));
bookingsTeamRouter.post('/bookings/:id/places', desk, asyncRoute<TeamRequest>(async (req, res) => {
  res.status(201).json(await bookingJson(req, await addPlace(actorOf(req), param(req, 'id'), placeInput.parse(req.body))));
}));
bookingsTeamRouter.post('/places/:id/accept', asyncRoute<TeamRequest>(async (req, res) => {
  nothing.parse(req.body ?? {});
  res.json(await bookingJson(req, await acceptPlace(actorOf(req), param(req, 'id'))));
}));
bookingsTeamRouter.post('/places/:id/decline', asyncRoute<TeamRequest>(async (req, res) => {
  const input = z.object({ reason }).strict().parse(req.body ?? {});
  res.json(await bookingJson(req, await declinePlace(actorOf(req), param(req, 'id'), input.reason)));
}));
bookingsTeamRouter.post('/places/:id/cancel', desk, asyncRoute<TeamRequest>(async (req, res) => {
  res.json(await bookingJson(req, await cancelPlaceByStaff(actorOf(req), param(req, 'id'), cancelPlace.parse(req.body))));
}));
bookingsTeamRouter.post('/places/:id/attendance', asyncRoute<TeamRequest>(async (req, res) => {
  const { attendance } = z.object({ attendance: z.enum(['UNMARKED', 'PRESENT', 'ABSENT']) }).strict().parse(req.body);
  res.json(await bookingJson(req, await markAttendance(actorOf(req), param(req, 'id'), attendance)));
}));
