import { Router } from 'express';
import { z } from 'zod';
import { requireLiveClub, type ClubRequest } from '../access.js';
import { optionalAuth } from '../auth.js';
import { clubDate } from '../club-time.js';
import type { ClassSession, CoachingSlots, OpenDates, TableSlots } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { coachedTerms } from '../pricing.js';
import { addDays, coachingStarts, dayWindow, hasTableStart, isBookableDate, livePlace, loadCommitments, loadOutletTimes, plus, tableStarts } from './availability.js';
import { classSessionInclude, classSessionJson } from './json.js';
import { date, days, id, minutes, optionalId } from './input.js';
import { assertBookableLength, coachedType, movingPlace } from './target.js';

/** Live times on a club's page. Nothing here needs a sign-in. */
export const bookingsPublicRouter = Router();
const noOutlet = () => new HttpError(404, 'Outlet not found');
/** optionalAuth leaves this empty for a visitor. */
const viewerOf = (req: ClubRequest) => (req as Partial<ClubRequest>).auth?.user.id;
/** Someone moving their own booking may keep part of the time it has now. */
const timesFor = async (req: ClubRequest, moving: string | null, now: Date) => {
  const own = await movingPlace(prisma, req.club, viewerOf(req), moving);
  return { now, ignoreBookingIds: own ? [own.bookingId] : [] };
};

bookingsPublicRouter.get('/clubs/:slug/outlets/:outletId/table-slots', requireLiveClub, optionalAuth, asyncRoute<ClubRequest>(async (req, res) => {
  const { club } = req;
  const query = z.object({ date, minutes, tierId: optionalId, moving: optionalId }).parse(req.query);
  assertBookableLength(club, query.minutes);
  const now = new Date();
  const day = dayWindow(club, query.date);
  const times = await loadOutletTimes(prisma, club, String(req.params.outletId), { startAt: day.startAt, endAt: plus(day.endAt, query.minutes) }, await timesFor(req, query.moving, now));
  if (!times) throw noOutlet();
  res.json({
    date: query.date, minutes: query.minutes,
    slots: tableStarts(club, times, query.date, query.minutes, query.tierId, now).map(slot => ({ startAt: slot.startAt.toISOString(), freeTableIds: slot.free.map(table => table.id) })),
  } satisfies TableSlots);
}));

bookingsPublicRouter.get('/clubs/:slug/open-dates', requireLiveClub, optionalAuth, asyncRoute<ClubRequest>(async (req, res) => {
  const { club } = req;
  const query = z.object({ outletId: id, minutes, tierId: optionalId, from: date.optional(), days, moving: optionalId }).parse(req.query);
  assertBookableLength(club, query.minutes);
  const now = new Date();
  const from = query.from ?? clubDate(club, now);
  const dates = Array.from({ length: query.days }, (_, index) => addDays(from, index));
  // Only bookings on days someone could still choose are worth reading.
  const bookable = dates.filter(day => isBookableDate(club, day, now));
  const window = dayWindow(club, bookable[0] ?? from, bookable.length);
  const times = await loadOutletTimes(prisma, club, query.outletId, { startAt: window.startAt, endAt: plus(window.endAt, query.minutes) }, await timesFor(req, query.moving, now));
  if (!times) throw noOutlet();
  res.json({ dates: dates.map(day => ({ date: day, open: hasTableStart(club, times, day, query.minutes, query.tierId, now) })) } satisfies OpenDates);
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
  const query = z.object({ coachingTypeId: id, memberId: id, outletId: id, date, moving: optionalId }).parse(req.query);
  const now = new Date();
  const { type, coach } = await coachedType(prisma, club, query.coachingTypeId, query.memberId);
  const day = dayWindow(club, query.date);
  const window = { startAt: day.startAt, endAt: plus(day.endAt, type.minutes) };
  const options = await timesFor(req, query.moving, now);
  const [times, commitments] = await Promise.all([
    loadOutletTimes(prisma, club, query.outletId, window, options), loadCommitments(prisma, coach.userId, window, { ...options, google: true }),
  ]);
  if (!times) throw noOutlet();
  res.json({
    date: query.date, minutes: type.minutes, price: coachedTerms(type, coach.memberId).price,
    slots: coachingStarts(club, times, commitments, query.date, type, now).map(startAt => ({ startAt: startAt.toISOString() })),
  } satisfies CoachingSlots);
}));
