import { Prisma, type Business, type User } from '@prisma/client';
import { recordAudit } from '../audit.js';
import { clubWhen } from '../club-time.js';
import type { AdjustCreditsInput, CalendarBooking, ClubPlayer, Page, PlayerDetail } from '../contract.js';
import { prisma, retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockWallet } from '../locks.js';
import { notify } from '../notify.js';
import { pageOf } from '../paging.js';
import { changeCreditExpiry, grantCredits, removeCredits } from './credits.js';
import { formatCredits, formatCreditUse } from './format.js';
import { orderInclude, orderJson } from './order-json.js';
import { assertPlayer } from './orders.js';
import { creditHistory, walletClubSelect, walletJson } from './wallet.js';

/** The club's own players: who they are, what they hold, and changes by staff. */

const playerUser = { user: { select: { id: true, name: true, email: true, phone: true } } } satisfies Prisma.ClubPlayerInclude;
type PlayerRow = Prisma.ClubPlayerGetPayload<{ include: typeof playerUser }>;

/** Balances, passes and last visits for one page of players, in one go each. */
async function describe(businessId: string, rows: PlayerRow[], now = new Date()): Promise<Map<string, ClubPlayer>> {
  const userIds = rows.map(row => row.userId);
  const [balances, passes, visits] = await Promise.all([
    prisma.creditLot.groupBy({ by: ['userId'], where: { businessId, userId: { in: userIds }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }, _sum: { remaining: true } }),
    prisma.pass.findMany({ where: { businessId, userId: { in: userIds }, cancelledAt: null, startsAt: { lte: now }, endsAt: { gt: now } }, orderBy: { endsAt: 'desc' }, select: { userId: true, name: true } }),
    userIds.length ? prisma.$queryRaw<Array<{ userId: string; at: Date }>>`
      SELECT p."userId", max(b."startAt") AS at FROM "Place" p JOIN "Booking" b ON b."id" = p."bookingId"
      WHERE p."businessId" = ${businessId} AND p."status" = 'CONFIRMED' AND b."startAt" <= ${now} AND p."userId" IN (${Prisma.join(userIds)}) GROUP BY p."userId"` : [],
  ]);
  const balance = new Map(balances.map(row => [row.userId, row._sum.remaining ?? 0]));
  const pass = new Map(passes.map(row => [row.userId, row.name]));
  const visit = new Map(visits.map(row => [row.userId, row.at]));
  return new Map(rows.map(({ user }) => [user.id, {
    userId: user.id, name: user.name, email: user.email, phone: user.phone,
    balance: balance.get(user.id) ?? 0, activePass: pass.get(user.id) ?? null, lastBookingAt: visit.get(user.id)?.toISOString() ?? null,
  }]));
}

export async function listPlayers(club: Business, input: { search?: string; cursor?: string; take: number }): Promise<Page<ClubPlayer>> {
  const contains = { contains: input.search, mode: 'insensitive' as const };
  const rows = await prisma.clubPlayer.findMany({
    where: { businessId: club.id, ...(input.search ? { user: { OR: [{ name: contains }, { email: contains }, { phone: contains }] } } : {}) },
    include: playerUser, orderBy: [{ user: { name: 'asc' } }, { id: 'asc' }], take: input.take + 1, ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
  });
  const described = await describe(club.id, rows);
  return pageOf(rows, input.take, row => described.get(row.userId)!);
}

export async function playerDetail(club: Business, userId: string): Promise<PlayerDetail> {
  const row = await prisma.clubPlayer.findUnique({ where: { businessId_userId: { businessId: club.id, userId } }, include: playerUser });
  if (!row) throw new HttpError(404, 'Player not found');
  const walletClub = await prisma.business.findUniqueOrThrow({ where: { id: club.id }, select: walletClubSelect });
  const [described, wallet, history, upcoming, orders] = await Promise.all([
    describe(club.id, [row]), walletJson(prisma, walletClub, userId), creditHistory(prisma, walletClub, userId, { take: 50 }), upcomingBookings(club.id, userId),
    prisma.order.findMany({ where: { businessId: club.id, userId, NOT: { status: 'CANCELLED' } }, include: orderInclude, orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);
  return { ...described.get(userId)!, notes: row.notes, wallet, history: history.items, upcoming, orders: await Promise.all(orders.map(order => orderJson(prisma, order))) };
}

/** This player's own bookings only: other people in the same class stay out. */
async function upcomingBookings(businessId: string, userId: string): Promise<CalendarBooking[]> {
  const mine = { userId, status: { not: 'CANCELLED' as const } };
  const rows = await prisma.booking.findMany({
    where: { businessId, status: 'ACTIVE', endAt: { gt: new Date() }, places: { some: mine } }, orderBy: { startAt: 'asc' }, take: 20,
    include: {
      tables: { include: { table: { select: { id: true, number: true } } } }, classType: { select: { name: true } }, coachingType: { select: { name: true } },
      coachMember: { include: { user: { select: { name: true } } } }, places: { where: mine, include: { user: { select: { name: true, phone: true } } } },
    },
  });
  return rows.map(row => ({
    id: row.id, kind: row.kind, startAt: row.startAt.toISOString(), endAt: row.endAt.toISOString(), outletId: row.outletId,
    tables: row.tables.map(({ table }) => ({ id: table.id, number: table.number })).sort((a, b) => a.number - b.number),
    title: row.title || (row.classType?.name ?? row.coachingType?.name ?? 'Table'), coach: row.coachMember ? { memberId: row.coachMember.id, name: row.coachMember.user.name } : null,
    classTypeId: row.classTypeId, coachingTypeId: row.coachingTypeId, capacity: row.capacity, seriesId: row.seriesId, notes: row.notes, detailsHidden: false,
    places: row.places.map(place => ({
      id: place.id, userId: place.userId, name: place.user?.name ?? place.guestName, guestName: place.guestName, guestAge: place.guestAge, phone: place.user?.phone ?? '',
      status: place.status, method: place.method, price: place.price, attendance: place.attendance,
      holdExpiresAt: place.holdExpiresAt?.toISOString() ?? null, moveToStartAt: place.moveToStartAt?.toISOString() ?? null,
    })),
  }));
}

/** Only an exact, verified address finds someone, so staff cannot browse or
 * guess their way through everyone who has an account. Anyone can make a club in
 * a minute, so one that Courtly has not approved learns nothing at all. */
export async function addPlayer(club: Business, email: string, actor: User) {
  if (club.status !== 'LIVE') throw new HttpError(409, 'You can add players once your club is live.', { code: 'CLUB_NOT_LIVE' });
  const person = await prisma.user.findUnique({ where: { email } });
  if (!person?.emailVerifiedAt) throw new HttpError(404, 'No one has a confirmed Courtly account with that email. Ask them to sign up and confirm their email first.');
  await prisma.$transaction(async tx => {
    const added = await tx.clubPlayer.createMany({ data: [{ businessId: club.id, userId: person.id }], skipDuplicates: true });
    if (added.count) await recordAudit(tx, actor, { businessId: club.id, action: 'PLAYER_ADDED', resourceType: 'ClubPlayer', resourceId: person.id, summary: `Added ${person.name} as a player` });
  });
  return playerDetail(club, person.id);
}

export async function setPlayerNotes(club: Business, userId: string, notes: string) {
  const changed = await prisma.clubPlayer.updateMany({ where: { businessId: club.id, userId }, data: { notes } });
  if (!changed.count) throw new HttpError(404, 'Player not found');
}

export function adjustCredits(club: Business, userId: string, input: AdjustCreditsInput, actor: User) {
  return retryingTransaction(async tx => {
    const holder = { businessId: club.id, userId };
    await lockWallet(tx, club.id, userId);
    await assertPlayer(tx, club.id, userId);
    const player = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    const amount = formatCredits(Math.abs(input.amount));
    const limit = input.amount > 0 ? formatCreditUse(input.usableFor ?? []) : '';
    let changeId: string;
    if (input.amount > 0) {
      const lot = await grantCredits(tx, holder, { amount: input.amount, source: 'ADMIN', label: input.note, usableFor: input.usableFor ?? [], expiresAt, actorId: actor.id, note: input.note });
      changeId = lot.id;
    } else {
      await removeCredits(tx, holder, -input.amount, actor.id, input.note);
      changeId = (await tx.creditEntry.findFirstOrThrow({ where: { ...holder, reason: 'ADJUST' }, orderBy: { createdAt: 'desc' }, select: { id: true } })).id;
    }
    await recordAudit(tx, actor, {
      businessId: club.id, action: 'CREDITS_ADJUSTED', resourceType: 'User', resourceId: userId, metadata: { amount: input.amount, note: input.note },
      summary: `${input.amount > 0 ? `Gave ${amount} to` : `Took ${amount} from`} ${player.name}: ${input.note}`,
    });
    if (userId !== actor.id) await notify(tx, [userId], {
      type: 'CREDITS_ADDED', businessId: club.id, title: input.amount > 0 ? `${amount} added` : `${amount} taken off`,
      body: `${club.name} ${input.amount > 0 ? 'added credits to' : 'took credits off'} your balance: ${input.note}.${limit && ` ${limit}.`}${input.amount > 0 && expiresAt ? ` Use them by ${clubWhen(club, expiresAt)}.` : ''}`,
      href: '/wallet', email: { key: `credits-adjusted:${changeId}`, actionLabel: 'See your credits', essential: true },
    });
  });
}

export async function setLotExpiry(club: Business, lotId: string, expiresAt: Date | null, actor: User) {
  const found = await prisma.creditLot.findFirst({ where: { id: lotId, businessId: club.id }, include: { user: { select: { name: true } } } });
  if (!found) throw new HttpError(404, 'Credits not found');
  await retryingTransaction(async tx => {
    await lockWallet(tx, club.id, found.userId);
    await changeCreditExpiry(tx, lotId, expiresAt);
    const until = expiresAt ? `until ${clubWhen(club, expiresAt)}` : 'with no end date';
    await recordAudit(tx, actor, { businessId: club.id, action: 'CREDITS_EXPIRY_CHANGED', resourceType: 'CreditLot', resourceId: lotId, summary: `Changed ${found.user.name}’s “${found.label}” credits to last ${until}` });
    if (found.userId !== actor.id) await notify(tx, [found.userId], {
      type: 'CREDITS_ADDED', businessId: club.id, title: 'Your credits’ end date changed', body: `Your “${found.label}” credits at ${club.name} now last ${until}.`, href: '/wallet', email: null,
    });
  });
  return found.userId;
}
