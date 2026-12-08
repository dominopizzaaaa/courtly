import { Router } from 'express';
import { z } from 'zod';
import { requireLiveClub, type ClubRequest } from '../access.js';
import { optionalAuth } from '../auth.js';
import { clubDate } from '../club-time.js';
import type { ClassSession, CoachingSlots, OpenDates, TableSlots } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { addDays, coachingStarts, dayWindow, hasTableStart, isBookableDate, livePlace, loadCommitments, loadOutletTimes, plus, tableStarts } from './availability.js';
import { classSessionInclude, classSessionJson } from './json.js';
import { coachingLength, date, days, id, minutes, oneCoachingLength, optionalId } from './input.js';
import { assertBookableLength, coachingPlan, movedCoachingTerms, movingPlace } from './target.js';

/** Live times on a club's page. Nothing here needs a sign-in. */
export const bookingsPublicRouter = Router();
const noOutlet = () => new HttpError(404, 'Outlet not found');
/** optionalAuth leaves this empty for a visitor. */
const viewerOf = (req: ClubRequest) => (req as Partial<ClubRequest>).auth?.user.id;
/** Someone moving their own booking may keep part of the time it has now. */
const timesFor = async (req: ClubRequest, moving: string | null, now: Date, minutes: number) => {
  const own = await movingPlace(prisma, req.club, viewerOf(req), moving);
  assertBookableLength(req.club, minutes, own?.minutes);
  // A booking the club made free is only offered its own kind of table, so the
  // lists never offer what the move would refuse.
  return { now, ignoreBookingIds: own ? [own.bookingId] : [], tierId: (asked: string | null) => own?.keepTier?.id ?? asked };
};

bookingsPublicRouter.get('/clubs/:slug/outlets/:outletId/table-slots', requireLiveClub, optionalAuth, asyncRoute<ClubRequest>(async (req, res) => {
  const { club } = req;
  const query = z.object({ date, minutes, tierId: optionalId, moving: optionalId }).parse(req.query);
  const now = new Date();
  const day = dayWindow(club, query.date);
  const own = await timesFor(req, query.moving, now, query.minutes);
  const times = await loadOutletTimes(prisma, club, String(req.params.outletId), { startAt: day.startAt, endAt: plus(day.endAt, query.minutes) }, own);
  if (!times) throw noOutlet();
  res.json({
    date: query.date, minutes: query.minutes,
    slots: tableStarts(club, times, query.date, query.minutes, own.tierId(query.tierId), now).map(slot => ({ startAt: slot.startAt.toISOString(), freeTableIds: slot.free.map(table => table.id) })),
  } satisfies TableSlots);
}));

bookingsPublicRouter.get('/clubs/:slug/open-dates', requireLiveClub, optionalAuth, asyncRoute<ClubRequest>(async (req, res) => {
  const { club } = req;
  const query = z.object({ outletId: id, minutes, tierId: optionalId, from: date.optional(), days, moving: optionalId }).parse(req.query);
  const now = new Date();
  const from = query.from ?? clubDate(club, now);
  const dates = Array.from({ length: query.days }, (_, index) => addDays(from, index));
  // Only bookings on days someone could still choose are worth reading.
  const bookable = dates.filter(day => isBookableDate(club, day, now));
  const window = dayWindow(club, bookable[0] ?? from, bookable.length);
  const own = await timesFor(req, query.moving, now, query.minutes);
  const times = await loadOutletTimes(prisma, club, query.outletId, { startAt: window.startAt, endAt: plus(window.endAt, query.minutes) }, own);
  if (!times) throw noOutlet();
  res.json({ dates: dates.map(day => ({ date: day, open: hasTableStart(club, times, day, query.minutes, own.tierId(query.tierId), now) })) } satisfies OpenDates);
}));

bookingsPublicRouter.get('/clubs/:slug/classes', requireLiveClub, optionalAuth, asyncRoute<ClubRequest>(async (req, res) => {
  const { club } = req;
  const query = z.object({ from: date.optional(), days }).parse(req.query);
  const now = new Date();
  const window = dayWindow(club, query.from ?? clubDate(club, now), query.days);
  const sessions = await prisma.booking.findMany({
    where: { businessId: club.id, kind: 'CLASS', status: 'ACTIVE', outlet: { active: true }, startAt: { gte: window.startAt > now ? window.startAt : now, lt: window.endAt } },
    include: { ...classSessionInclude, places: { ...classSessionInclude.places, where: livePlace(now) } }, orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
  });
  res.json(sessions.map(session => classSessionJson(session, viewerOf(req))) satisfies ClassSession[]);
}));

bookingsPublicRouter.get('/clubs/:slug/coaching-slots', requireLiveClub, optionalAuth, asyncRoute<ClubRequest>(async (req, res) => {
  const { club } = req;
  const query = z.object({ ...coachingLength, memberId: id, outletId: id, date, moving: optionalId })
    .refine(oneCoachingLength, 'Choose one coaching length.').parse(req.query);
  const now = new Date();
  const own = await movingPlace(prisma, club, viewerOf(req), query.moving);
  // The session being moved keeps its coach and kind; its price is the one the move would take.
  const booked = own?.coaching && own.coaching.memberId === query.memberId && own.coaching.outletId === query.outletId ? own.coaching : undefined;
  if (!booked && query.minutes !== undefined && query.minutes > club.maxBookingMinutes) throw new HttpError(400, 'Choose a shorter coaching session.');
  const plan = booked
    ? { ...await movedCoachingTerms(prisma, club, booked, query.minutes ?? booked.minutes), tierId: booked.tierId, coach: { userId: booked.userId } }
    : await coachingPlan(prisma, club, query);
  const options = { now, ignoreBookingIds: own ? [own.bookingId] : [] };
  /** Free starts for each date, from one load of the whole stretch. */
  const startsOn = async (dates: string[]) => {
    const window = { startAt: dayWindow(club, dates[0]!).startAt, endAt: plus(dayWindow(club, dates.at(-1)!).endAt, plan.minutes) };
    const [times, commitments] = await Promise.all([
      loadOutletTimes(prisma, club, query.outletId, window, options), loadCommitments(prisma, plan.coach.userId, window, { ...options, google: true }),
    ]);
    if (!times) throw noOutlet();
    return (day: string) => coachingStarts(club, times, commitments, day, plan, now);
  };
  const slots = (await startsOn([query.date]))(query.date);
  const today = clubDate(club, now);
  const after = Array.from({ length: 28 }, (_, index) => addDays(query.date < today ? today : query.date, index + (query.date < today ? 0 : 1))).filter(day => isBookableDate(club, day, now));
  const laterStarts = !slots.length && after.length ? await startsOn(after) : null;
  res.json({
    date: query.date, minutes: plan.minutes, price: plan.price, slots: slots.map(startAt => ({ startAt: startAt.toISOString() })),
    nextDate: laterStarts ? after.find(day => laterStarts(day).length) ?? null : null,
  } satisfies CoachingSlots);
}));
