import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { requireLiveClub, type ClubRequest } from '../access.js';
import type { CoachingBundleReceiptInput, BookingTarget, CancelBookingInput, CreateBookingInput, MoveBookingInput, MyBooking } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute } from '../http.js';
import { emptyPage, pageFrom, pageOf, pageQuery } from '../paging.js';
import { replayBundlePurchase } from '../money/coaching-bundles.js';
import { personRateLimit } from '../rate-limit.js';
import { placeReturned, placeValue } from './ending.js';
import { bookForPlayer, cancelMyPlace, moveMyPlace, myPlace } from './engine.js';
import { bookingCents, cents, coachingLength, guest, id, instant, minutes, oneCoachingLength } from './input.js';
import { bookingInclude, myBookingJson } from './json.js';
import { movingPlace, quote } from './target.js';

/** A signed-in player booking at a club, and their own bookings everywhere. */
export const bookingsAccountRouter = Router();

const target = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('TABLE'), outletId: id, startAt: instant, minutes, tableId: id.nullable(), tierId: id.nullable() }).strict(),
  z.object({ kind: z.literal('CLASS'), bookingId: id }).strict(),
  z.object({ kind: z.literal('COACHING'), ...coachingLength, memberId: id, outletId: id, startAt: instant }).strict(),
]).refine(value => value.kind !== 'COACHING' || oneCoachingLength(value), 'Choose one coaching length.') satisfies z.ZodType<BookingTarget, unknown>;

const create = z.object({
  target, method: z.enum(['CREDITS', 'CARD', 'PASS', 'BUNDLE']), passId: id.optional(), bundlePurchaseId: id.optional(), expectedPrice: bookingCents, guest: guest.optional(), idempotencyKey: z.string().min(8).max(100), agreed: z.boolean().optional(),
}).strict() satisfies z.ZodType<CreateBookingInput, unknown>;
const revision = z.string().min(1).max(128);
const cancel = z.object({ revision, expectedCreditsBack: cents, expectedLateCancel: z.boolean() }).strict() satisfies z.ZodType<CancelBookingInput, unknown>;
const move = z.object({ revision, startAt: instant, tableId: id.nullable().optional(), minutes: minutes.optional(), expectedPrice: bookingCents, agreed: z.boolean().optional() }).strict() satisfies z.ZodType<MoveBookingInput, unknown>;

const mine = async (userId: string, placeId: string): Promise<MyBooking> => {
  const { booking, place } = await myPlace(userId, placeId);
  return myBookingJson(booking, place, await placeValue(prisma, place), await placeReturned(prisma, place), new Date());
};

/** Unpaid holds and requests cost nothing and write to a coach or the desk, so
 * nobody may keep making them. Far more than a family books in an hour. */
const bookingLimit = personRateLimit({ name: 'booking-change', windowMs: 60 * 60_000, limit: 60, message: { error: 'You have made a lot of bookings in the last hour. Please wait a while, or contact the club.' } });

bookingsAccountRouter.post('/clubs/:slug/quote', requireLiveClub, asyncRoute<ClubRequest>(async (req, res) => {
  const input = z.object({ target, moving: id.optional() }).strict().parse(req.body);
  res.json(await quote(prisma, req.club, req.auth.user, input.target, new Date(), await movingPlace(prisma, req.club, req.auth.user.id, input.moving)));
}));
bookingsAccountRouter.post('/clubs/:slug/bookings', bookingLimit, requireLiveClub, asyncRoute<ClubRequest>(async (req, res) => {
  const placeId = await bookForPlayer(req.club, req.auth.user, create.parse(req.body));
  res.status(201).json(await mine(req.auth.user.id, placeId));
}));

// Old clients can still recover a committed purchase using its original key.
const bundleReceipt = z.object({
  tierId: id, coachingTypeId: id.optional(), expectedSessions: z.number().int().min(2).max(1000).optional(),
  expectedMinutes: z.number().int().min(30).max(60_000).multipleOf(30).optional(),
  expectedCredits: cents.min(1), idempotencyKey: z.string().min(8).max(100),
}).strict().refine(input => input.coachingTypeId === undefined
  ? input.expectedSessions === undefined && input.expectedMinutes !== undefined
  : input.expectedSessions !== undefined && input.expectedMinutes === undefined, 'Check the length of the coaching bundle.') satisfies z.ZodType<CoachingBundleReceiptInput, unknown>;
bookingsAccountRouter.post('/clubs/:slug/coaching-bundles', requireLiveClub, asyncRoute<ClubRequest>(async (req, res) => {
  res.status(201).json(await replayBundlePurchase({ businessId: req.club.id, userId: req.auth.user.id }, bundleReceipt.parse(req.body)));
}));

bookingsAccountRouter.get('/me/bookings', asyncRoute(async (req, res) => {
  const { when, cursor, take } = pageQuery.extend({ when: z.enum(['upcoming', 'past']).default('upcoming') }).parse(req.query);
  const now = new Date();
  const upcoming = when === 'upcoming';
  const where: Prisma.PlaceWhereInput = { userId: req.auth.user.id, ...(upcoming ? { status: { not: 'CANCELLED' }, booking: { endAt: { gt: now } } } : { OR: [{ status: 'CANCELLED' }, { booking: { endAt: { lte: now } } }] }) };
  const from = await pageFrom(cursor, id => prisma.place.findFirst({ where: { id, userId: req.auth.user.id }, select: { id: true } }));
  if (!from) { res.json(emptyPage); return; }
  const rows = await prisma.place.findMany({
    where, include: { booking: { include: bookingInclude } },
    orderBy: [{ booking: { startAt: upcoming ? 'asc' : 'desc' } }, { id: 'asc' }], take: take + 1, ...from,
  });
  // Nothing in the past can be cancelled, so only what is ahead is worth asking about.
  const money = new Map(await Promise.all(rows.slice(0, take).map(async row => [row.id, { worth: upcoming ? await placeValue(prisma, row) : 0, returned: await placeReturned(prisma, row) }] as const)));
  res.json(pageOf(rows, take, row => { const { worth, returned } = money.get(row.id)!; return myBookingJson(row.booking, row.booking.places.find(place => place.id === row.id)!, worth, returned, now); }));
}));
bookingsAccountRouter.get('/me/bookings/:placeId', asyncRoute(async (req, res) => { res.json(await mine(req.auth.user.id, String(req.params.placeId))); }));
bookingsAccountRouter.post('/me/bookings/:placeId/cancel', asyncRoute(async (req, res) => {
  const input = cancel.parse(req.body ?? {});
  const placeId = String(req.params.placeId);
  await cancelMyPlace(req.auth.user, placeId, input);
  res.json(await mine(req.auth.user.id, placeId));
}));
bookingsAccountRouter.post('/me/bookings/:placeId/move', bookingLimit, asyncRoute(async (req, res) => {
  const placeId = String(req.params.placeId);
  await moveMyPlace(req.auth.user, placeId, move.parse(req.body));
  res.json(await mine(req.auth.user.id, placeId));
}));
