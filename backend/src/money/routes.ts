import { Router, type Request, type RequestHandler } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { can, emailSearch, requireLiveClub, requireOwner, requirePermission, type ClubRequest, type TeamRequest } from '../access.js';
import { date, id } from '../bookings/input.js';
import { atClubMinute, clubDate } from '../club-time.js';
import { cents } from '../clubs/input.js';
import { config } from '../config.js';
import type { CheckoutSession, CoachHourlyRates, EditInput, ManageOrders, OrderDetail, Page, RefundOrderInput } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError, requireRecentAuth, type AuthRequest } from '../http.js';
import { emptyPage, pageFrom, pageOf, pageQuery } from '../paging.js';
import { checkoutReview, refreshCheckout, startCheckout } from '../payments/checkout.js';
import { checkoutAcceptanceSchema, publicReview } from '../payments/compliance.js';
import { onlinePaymentAvailable, setOnlinePayments, startConnectOnboarding, stripeStatusJson, syncConnectedAccount } from '../payments/connect.js';
import { receiptJson } from '../payments/receipts.js';
import { refundOrder } from '../payments/refunds.js';
import { paymentRuntime, providerHttpError } from '../payments/runtime.js';
import { personRateLimit } from '../rate-limit.js';
import { coachPayDetail, coachPaySummary, recordPayout, reversePayout, setCoachHourlyRates } from './coach-pay.js';
import { manageOrderJson, orderInclude, orderJson, ordersCsv, type OrderRow } from './order-json.js';
import { moneyTaken, openOrder, recordCounterSale, sellable } from './orders.js';
import { startPassToday } from './passes.js';
import { addPlayer, adjustCredits, listPlayers, playerDetail, setLotExpiry, setPlayerNotes } from './players.js';
import { creditHistory, walletClubSelect, walletJson, walletsFor } from './wallet.js';

/** Credits, purchases, players and coach pay. Mounted by app.ts. */

/** Under /api/public. No sign-in; use optionalAuth where a signed-in person sees more. */
export const moneyPublicRouter = Router();
/** Under /api. Always signed in. Use requireLiveClub on player routes with :slug. */
export const moneyAccountRouter = Router();
/** Under /api/clubs/:slug/manage, after requireTeam. Add requirePermission per route. */
export const moneyTeamRouter = Router({ mergeParams: true });

const orderItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('PACKAGE'), packageId: id }).strict(), z.object({ kind: z.literal('PASS'), passPlanId: id }).strict(),
]);
/** Typos of a few extra zeros should not become a million credits. */
const MOST_CENTS = 5_000_000;
const idempotencyKey = z.string().min(8).max(100).optional();
const futureDate = z.string().datetime({ offset: true }).refine(value => new Date(value) > new Date(), 'Choose a date in the future').nullable();

/* ---- The player's own wallet, orders and receipts ------------------------ */

const myId = (req: AuthRequest) => req.auth.user.id;
/** Credits stay visible to their owner even while a club is hidden. */
async function walletClub(req: Request) {
  const userId = myId(req as AuthRequest);
  const club = await prisma.business.findFirst({
    where: { slug: String(req.params.slug), OR: [{ status: 'LIVE' }, { players: { some: { userId } } }, { creditLots: { some: { userId } } }] }, select: walletClubSelect,
  });
  if (!club) throw new HttpError(404, 'Club not found');
  return club;
}
moneyAccountRouter.get('/me/wallets', asyncRoute(async (req, res) => { res.json(await walletsFor(prisma, myId(req))); }));
moneyAccountRouter.get('/clubs/:slug/wallet', asyncRoute(async (req, res) => { res.json(await walletJson(prisma, await walletClub(req), myId(req))); }));
moneyAccountRouter.get('/clubs/:slug/wallet/history', asyncRoute(async (req, res) => {
  res.json(await creditHistory(prisma, await walletClub(req), myId(req), pageQuery.parse(req.query)));
}));

// A membership bought ahead, started today by its holder. Only at a club that
// is open for bookings: at a hidden one it would only use up days.
moneyAccountRouter.post('/clubs/:slug/passes/:passId/start', requireLiveClub, asyncRoute<ClubRequest>(async (req, res) => {
  const { bringLater } = z.object({ bringLater: z.boolean().optional() }).strict().parse(req.body ?? {});
  await startPassToday(req.club, myId(req), req.params.passId!, bringLater);
  res.json(await walletJson(prisma, await walletClub(req), myId(req)));
}));

const myOrder = async (userId: string, orderId: string): Promise<OrderDetail> => {
  const order = await prisma.order.findFirst({ where: { id: orderId, userId }, include: orderInclude });
  if (!order) throw new HttpError(404, 'Order not found');
  return orderJson(prisma, order);
};
// Each of these can end in a call to Stripe, which limits Courtly as a whole.
const payLimit = personRateLimit({ name: 'checkout-start', windowMs: 15 * 60_000, limit: 40, message: { error: 'Too many payments were started. Please wait a few minutes.' } });
/** The payment page asks every few seconds while it waits. */
const payCheckLimit = personRateLimit({ name: 'checkout-check', windowMs: 5 * 60_000, limit: 100, message: { error: 'Please wait a minute before checking again.' } });
moneyAccountRouter.post('/clubs/:slug/orders', payLimit, requireLiveClub, asyncRoute<ClubRequest>(async (req, res) => {
  const { item } = z.object({ item: orderItem }).strict().parse(req.body);
  const paymentAccount = await prisma.businessPaymentAccount.findUnique({ where: { businessId: req.club.id } });
  if (!onlinePaymentAvailable({ ...req.club, paymentAccount })) {
    throw new HttpError(409, 'This club isn’t taking online payments right now. Please ask the club.', { code: 'ONLINE_PAYMENT_UNAVAILABLE' });
  }
  const order = await openOrder(req.club, myId(req), item);
  res.status(201).json(await myOrder(myId(req), order.id));
}));
moneyAccountRouter.get('/me/orders', asyncRoute(async (req, res) => {
  const { cursor, take } = pageQuery.parse(req.query);
  // Purchases that were started and dropped would only confuse people.
  const where: Prisma.OrderWhereInput = { userId: myId(req), NOT: { status: 'CANCELLED' } };
  const from = await pageFrom(cursor, id => prisma.order.findFirst({ where: { id, userId: myId(req) }, select: { id: true } }));
  if (!from) { res.json(emptyPage); return; }
  const rows = await prisma.order.findMany({ where, include: orderInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: take + 1, ...from });
  const page = pageOf(rows, take, row => row);
  res.json({ items: await Promise.all(page.items.map(row => orderJson(prisma, row))), nextCursor: page.nextCursor } satisfies Page<OrderDetail>);
}));
moneyAccountRouter.get('/me/orders/:orderId', asyncRoute(async (req, res) => { res.json(await myOrder(myId(req), req.params.orderId!)); }));
moneyAccountRouter.get('/me/orders/:orderId/checkout', asyncRoute(async (req, res) => {
  res.json(publicReview(await checkoutReview(myId(req), req.params.orderId!)));
}));
moneyAccountRouter.post('/me/orders/:orderId/checkout', payLimit, requireRecentAuth, asyncRoute(async (req, res) => {
  const input = z.object({ acceptance: checkoutAcceptanceSchema, idempotencyKey: z.string().trim().min(8).max(100) }).strict().parse(req.body);
  if (!paymentRuntime.provider.enabled) throw new HttpError(503, 'Online payment is not switched on.', { code: 'ONLINE_PAYMENT_UNAVAILABLE' });
  try {
    const { intent, clientSecret, replay } = await startCheckout(paymentRuntime.provider, {
      ...input, userId: myId(req), orderId: req.params.orderId!, sessionId: req.auth.session.id, ip: req.ip, userAgent: req.get('user-agent'),
    });
    res.status(replay ? 200 : 201).json({
      intentId: intent.id, status: intent.status, clientSecret, publishableKey: paymentRuntime.publishableKey,
      // Direct charges belong to the club's own Stripe account, which the
      // browser names when it confirms the payment.
      stripeAccountId: intent.providerAccountReference,
    } satisfies CheckoutSession);
  } catch (error) { throw providerHttpError(error, 'this payment'); }
}));
moneyAccountRouter.post('/me/orders/:orderId/checkout/refresh', payCheckLimit, asyncRoute(async (req, res) => {
  const orderId = req.params.orderId!;
  await myOrder(myId(req), orderId);
  try { await refreshCheckout(paymentRuntime.provider, myId(req), orderId); } catch (error) { throw providerHttpError(error); }
  res.json(await myOrder(myId(req), orderId));
}));
moneyAccountRouter.get('/me/receipts/:id', asyncRoute(async (req, res) => {
  const receipt = await receiptJson(prisma, { id: req.params.id!, userId: myId(req) });
  if (!receipt) throw new HttpError(404, 'Receipt not found');
  res.json(receipt);
}));

/* ---- Players, by staff (PLAYERS) ----------------------------------------- */

const players = requirePermission('PLAYERS');
const note = z.string().trim().max(300);
// Each wrong guess says whether an address has an account, so guessing is slow.
const addPlayerLimit = personRateLimit({ name: 'club-add-player', windowMs: 15 * 60_000, limit: 40, message: { error: 'Too many tries. Please wait a few minutes.' } });
moneyTeamRouter.get('/players', players, asyncRoute<TeamRequest>(async (req, res) => {
  res.json(await listPlayers(req.club, pageQuery.extend({ search: z.string().trim().max(100).optional() }).parse(req.query)));
}));
moneyTeamRouter.post('/players', players, addPlayerLimit, asyncRoute<TeamRequest>(async (req, res) => {
  const { email } = z.object({ email: z.string().trim().toLowerCase().max(254).email('Enter an email address') }).strict().parse(req.body);
  res.status(201).json(await addPlayer(req.club, email, req.auth.user));
}));
moneyTeamRouter.get('/players/:userId', players, asyncRoute<TeamRequest>(async (req, res) => { res.json(await playerDetail(req.club, req.params.userId!)); }));
moneyTeamRouter.patch('/players/:userId', players, asyncRoute<TeamRequest>(async (req, res) => {
  const { notes } = z.object({ notes: z.string().trim().max(2000) }).strict().parse(req.body);
  await setPlayerNotes(req.club, req.params.userId!, notes);
  res.json(await playerDetail(req.club, req.params.userId!));
}));
/** Credit changes and counter sales tell the player, most by email too. */
const playerNoticeLimit = personRateLimit({ name: 'player-notice', windowMs: 60 * 60_000, limit: 120, message: { error: 'That is a lot of changes for one hour. Please wait a while before the next.' } });
moneyTeamRouter.post('/players/:userId/credits', players, playerNoticeLimit, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const input = z.object({
    idempotencyKey, amount: z.number().int().min(-MOST_CENTS).max(MOST_CENTS).refine(value => value !== 0, 'Enter how many credits'),
    note: note.min(1, 'Say why, so the player understands'), expiresAt: futureDate.optional(),
    usableFor: z.array(z.enum(['TABLE', 'CLASS', 'COACHING'])).max(0, 'Credits work for all bookings at this club').optional(),
  }).strict().parse(req.body);
  await adjustCredits(req.club, req.params.userId!, input, req.auth.user);
  res.json(await playerDetail(req.club, req.params.userId!));
}));
moneyTeamRouter.patch('/credit-lots/:id', players, playerNoticeLimit, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const { expiresAt } = z.object({ expiresAt: futureDate }).strict().parse(req.body);
  res.json(await playerDetail(req.club, await setLotExpiry(req.club, req.params.id!, expiresAt ? new Date(expiresAt) : null, req.auth.user)));
}));
moneyTeamRouter.get('/sellable', players, asyncRoute<TeamRequest>(async (req, res) => { res.json(await sellable(prisma, req.club.id)); }));
moneyTeamRouter.post('/players/:userId/sales', players, playerNoticeLimit, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const input = z.object({ idempotencyKey, item: orderItem, amount: z.number().int().min(0).max(MOST_CENTS), note }).strict().parse(req.body);
  await recordCounterSale(req.club, req.params.userId!, input, req.auth.user);
  res.status(201).json(await playerDetail(req.club, req.params.userId!));
}));

/* ---- Sales, refunds, coach pay and Stripe (MONEY) ------------------------ */

const money = requirePermission('MONEY');
const ordersQuery = z.object({
  status: z.enum(['PENDING', 'PAID', 'CANCELLED', 'REFUNDED']).optional(), search: z.string().trim().max(100).optional(), from: date.optional(), to: date.optional(),
});
function ordersWhere({ club, member }: TeamRequest, query: z.infer<typeof ordersQuery>): Prisma.OrderWhereInput {
  const contains = { contains: query.search, mode: 'insensitive' as const };
  const email = emailSearch(member, query.search ?? '');
  const between = { gte: query.from ? atClubMinute(club, query.from, 0) : undefined, lt: query.to ? atClubMinute(club, query.to, 1440) : undefined };
  return {
    businessId: club.id, status: query.status,
    // The date the list shows: when the money came in, not when someone started paying.
    ...(query.from || query.to ? { AND: [{ OR: [{ paidAt: between }, { paidAt: null, createdAt: between }] }] } : {}),
    ...(query.search ? { OR: [{ description: contains }, { note: contains }, { user: { name: contains } }, { user: { email } }, { place: { guestName: contains } }, { receipt: { receiptNumber: contains } }] } : {}),
  };
}
moneyTeamRouter.get('/orders', money, asyncRoute<TeamRequest>(async (req, res) => {
  const { cursor, take, ...query } = ordersQuery.merge(pageQuery).parse(req.query);
  const where = ordersWhere(req, query);
  const from = await pageFrom(cursor, id => prisma.order.findFirst({ where: { id, businessId: req.club.id }, select: { id: true } }));
  const [rows, taken] = await Promise.all([
    from ? prisma.order.findMany({ where, include: orderInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: take + 1, ...from }) : [],
    moneyTaken(prisma, where),
  ]);
  const page = pageOf(rows, take, row => row);
  res.json({ items: await Promise.all(page.items.map(row => manageOrderJson(prisma, row))), nextCursor: page.nextCursor, taken } satisfies ManageOrders);
}));
moneyTeamRouter.get('/orders.csv', money, asyncRoute<TeamRequest>(async (req, res) => {
  const query = ordersQuery.parse(req.query);
  const MOST_ROWS = 10_000;
  const where = ordersWhere(req, query);
  if (await prisma.order.count({ where }) > MOST_ROWS) throw new HttpError(400, 'That is too many sales for one file. Choose shorter dates.');
  // In parts: PostgreSQL refuses the lookup of several thousand bookings at once.
  const rows: OrderRow[] = [];
  for (let part: OrderRow[] = []; part.length || !rows.length; rows.push(...part)) {
    part = await prisma.order.findMany({ where, include: orderInclude, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1000, ...(rows.length ? { cursor: { id: rows.at(-1)!.id }, skip: 1 } : {}) });
    if (!part.length) break;
  }
  res.attachment(`${req.club.slug}-sales-${clubDate(req.club, new Date())}.csv`).type('text/csv; charset=utf-8').send(ordersCsv(rows));
}));
/** Each card refund is a call to Stripe and an email to the buyer. */
const refundLimit = personRateLimit({ name: 'staff-refund', windowMs: 15 * 60_000, limit: 30, message: { error: 'That is a lot of refunds at once. Please wait a few minutes before the next.' } });
moneyTeamRouter.post('/orders/:id/refund', money, refundLimit, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const schema = z.object({ idempotencyKey: idempotencyKey.nonoptional(), amount: z.number().int().min(0).max(MOST_CENTS), reason: note.min(1, 'Say why you are refunding this') }).strict() satisfies z.ZodType<RefundOrderInput, unknown>;
  const input = schema.parse(req.body);
  await refundOrder(req.club.id, req.params.id!, input, req.auth.user);
  res.json(await manageOrderJson(prisma, await prisma.order.findFirstOrThrow({ where: { id: req.params.id!, businessId: req.club.id }, include: orderInclude })));
}));

moneyTeamRouter.get('/coach-pay', money, asyncRoute<TeamRequest>(async (req, res) => { res.json(await coachPaySummary(req.club)); }));
moneyTeamRouter.get('/coach-pay/:memberId', asyncRoute<TeamRequest>(async (req, res) => {
  if (req.member.id !== req.params.memberId && !can(req.member, 'MONEY')) throw new HttpError(403, 'You can only see your own pay.');
  res.json(await coachPayDetail(req.club, req.params.memberId!));
}));
const hourlyCents = cents.nullable();
const hourlyRates = z.object({ oneToOneHourlyPay: hourlyCents, groupHourlyPay: hourlyCents }).partial().strict();
const hourlyRatesEdit = hourlyRates.extend({ was: hourlyRates.optional() }) satisfies z.ZodType<EditInput<CoachHourlyRates>, unknown>;
moneyTeamRouter.patch('/coach-pay/:memberId/rates', money, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const memberId = id.parse(req.params.memberId);
  await setCoachHourlyRates(req.club, memberId, hourlyRatesEdit.parse(req.body), req.auth.user);
  res.json(await coachPayDetail(req.club, memberId));
}));
/** Recording or undoing a payment emails the coach. */
const payoutLimit = personRateLimit({ name: 'coach-payout', windowMs: 60 * 60_000, limit: 60, message: { error: 'That is a lot of coach payments for one hour. Please wait a while before the next.' } });
moneyTeamRouter.post('/coach-pay/:memberId/payouts', money, payoutLimit, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const input = z.object({ bookingIds: z.array(id).min(1, 'Choose at least one session').max(500), paidAt: z.string().datetime({ offset: true }), note }).strict().parse(req.body);
  await recordPayout(req.club, req.params.memberId!, { ...input, paidAt: new Date(input.paidAt) }, req.auth.user);
  res.status(201).json(await coachPayDetail(req.club, req.params.memberId!));
}));
moneyTeamRouter.post('/payouts/:id/reverse', money, payoutLimit, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  res.json(await coachPayDetail(req.club, await reversePayout(req.club, req.params.id!, req.auth.user)));
}));

const stripeStatus = async (club: TeamRequest['club']) => stripeStatusJson({ ...club, paymentAccount: await prisma.businessPaymentAccount.findUnique({ where: { businessId: club.id } }) });
const requireConnect: RequestHandler = (_req, _res, next) =>
  next(paymentRuntime.mode === 'stripe' && paymentRuntime.connect?.enabled ? undefined : new HttpError(503, 'Online payment is not switched on for Courtly yet.'));
// Asking Stripe again is one call to it each time; just reading the status is not.
const stripeCheckLimit = personRateLimit({
  name: 'stripe-check', windowMs: 15 * 60_000, limit: 20, skip: req => req.query.refresh !== 'true',
  message: { error: 'Stripe was checked many times just now. Please wait a few minutes before checking again.' },
});
moneyTeamRouter.get('/stripe', money, stripeCheckLimit, asyncRoute<TeamRequest>(async (req, res) => {
  const { refresh } = z.object({ refresh: z.enum(['true', 'false']).optional() }).parse(req.query);
  if (refresh === 'true' && paymentRuntime.connect?.enabled) {
    const account = await prisma.businessPaymentAccount.findUnique({ where: { businessId: req.club.id } });
    try { if (account && !account.deauthorizedAt) await syncConnectedAccount(paymentRuntime.connect, account.providerAccountId); } catch (error) { throw providerHttpError(error); }
  }
  res.json(await stripeStatus(req.club));
}));
// Stripe's page asks the club for identity and bank details. Courtly only
// hands over a single-use link and never sees the answers. The account is where
// the club's money goes, so only its owner starts, continues or restarts it.
const stripeOwner = requireOwner('Only the club’s owner can connect Stripe.');
const connectLimit = personRateLimit({ name: 'stripe-connect', windowMs: 60 * 60_000, limit: 20, message: { error: 'Too many tries. Please wait an hour, or continue on Stripe’s own page.' } });
moneyTeamRouter.post('/stripe/connect', money, stripeOwner, connectLimit, requireConnect, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const input = z.object({ startOver: z.boolean().optional(), email: z.string().trim().toLowerCase().max(254).email('Enter an email address').optional() }).strict().parse(req.body);
  try {
    res.status(201).json(await startConnectOnboarding({ ...input, provider: paymentRuntime.connect!, club: req.club, actor: req.auth.user, appOrigin: config.publicAppOrigin }));
  } catch (error) { throw providerHttpError(error); }
}));
moneyTeamRouter.post('/stripe/switch', money, requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const { on } = z.object({ on: z.boolean() }).strict().parse(req.body);
  await setOnlinePayments(req.club, req.auth.user, on);
  res.json(await stripeStatus(req.club));
}));
