import type { CreditReason, CreditSource, CreditUse, Prisma } from '@prisma/client';
import { HttpError } from '../http.js';

type Tx = Prisma.TransactionClient;
export type Holder = { businessId: string; userId: string };

/**
 * The only writer of CreditLot and CreditEntry. Every function expects the
 * caller to hold lockWallet() for this holder, and every change to a lot writes
 * its history row in the same transaction; PostgreSQL rejects a commit where
 * the two disagree.
 */
const DAY_MS = 86_400_000;
/** Credits coming back to a lot that has since expired get this long. */
export const RETURNED_CREDIT_DAYS = 30;

const NEVER = Number.MAX_SAFE_INTEGER;
const expiryOrder = (a: { expiresAt: Date | null }, b: { expiresAt: Date | null }) => (a.expiresAt?.getTime() ?? NEVER) - (b.expiresAt?.getTime() ?? NEVER);
/** How many kinds a lot works for. Empty means all of them. */
const breadth = (lot: { usableFor: CreditUse[] }) => lot.usableFor.length || 4;

/** `use` null counts every credit, whatever it is limited to. */
const usable = (holder: Holder, use: CreditUse | null, now: Date): Prisma.CreditLotWhereInput => ({
  ...holder, remaining: { gt: 0 }, AND: [
    { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    ...(use ? [{ OR: [{ usableFor: { isEmpty: true } }, { usableFor: { has: use } }] }] : []),
  ],
});

/** What this person can spend on `use`, or everything they hold when null. */
export async function creditBalance(tx: Tx, holder: Holder, use: CreditUse | null, now = new Date()) {
  const total = await tx.creditLot.aggregate({ where: usable(holder, use, now), _sum: { remaining: true } });
  return total._sum.remaining ?? 0;
}

export async function grantCredits(tx: Tx, holder: Holder, grant: {
  amount: number; source: CreditSource; label: string; usableFor: CreditUse[]; expiresAt: Date | null; orderId?: string | null; placeId?: string | null; actorId?: string | null; note?: string;
}) {
  const lot = await tx.creditLot.create({ data: {
    ...holder, source: grant.source, label: grant.label, usableFor: grant.usableFor, granted: grant.amount, remaining: grant.amount,
    expiresAt: grant.expiresAt, orderId: grant.orderId ?? null,
  } });
  await tx.creditEntry.create({ data: {
    ...holder, lotId: lot.id, delta: grant.amount, reason: 'GRANT', placeId: grant.placeId ?? null, actorId: grant.actorId ?? null, note: grant.note ?? '',
  } });
  return lot;
}

/** Take `amount` from credits that work for `use`: soonest expiry first, then
 * limited credits before ones that work for everything. */
export async function spendCredits(tx: Tx, holder: Holder, use: CreditUse, amount: number, placeId: string, actorId: string | null = null, now = new Date()) {
  await take(tx, holder, use, amount, { reason: 'SPEND', placeId, actorId }, now);
}

/** An admin takes credits away by hand. */
export async function removeCredits(tx: Tx, holder: Holder, amount: number, actorId: string, note: string, now = new Date()) {
  await take(tx, holder, null, amount, { reason: 'ADJUST', actorId, note }, now);
}

async function take(tx: Tx, holder: Holder, use: CreditUse | null, amount: number, entry: { reason: CreditReason; placeId?: string; actorId: string | null; note?: string }, now: Date) {
  let left = amount;
  if (left <= 0) return;
  const lots = await tx.creditLot.findMany({
    where: usable(holder, use, now), orderBy: { createdAt: 'asc' },
  });
  lots.sort((a, b) => expiryOrder(a, b) || breadth(a) - breadth(b));
  if (lots.reduce((sum, lot) => sum + lot.remaining, 0) < left) {
    throw new HttpError(409, 'There are not enough credits for this.', { code: 'NOT_ENOUGH_CREDITS' });
  }
  for (const lot of lots) {
    const part = Math.min(left, lot.remaining);
    await tx.creditLot.update({ where: { id: lot.id }, data: { remaining: { decrement: part } } });
    await tx.creditEntry.create({ data: { ...holder, lotId: lot.id, delta: -part, ...entry } });
    left -= part;
    if (!left) return;
  }
}

/** Credits whose money has all gone back to the buyer, whether they came from a
 * purchase or from a cancelled card booking. Nothing returns to these. */
const refundedLot: Prisma.CreditLotWhereInput = { OR: [
  { order: { status: 'REFUNDED' } },
  { source: 'REFUND', entries: { some: { reason: 'GRANT', place: { orders: { some: { status: 'REFUNDED' } } } } } },
] };

/** What returnCredits() would give back for a place now. */
export async function creditsHeldByPlace(tx: Tx, placeId: string) {
  const total = await tx.creditEntry.aggregate({ where: { placeId, reason: { in: ['SPEND', 'RETURN'] }, lot: { NOT: refundedLot } }, _sum: { delta: true } });
  return -(total._sum.delta ?? 0);
}

/** Money paid for a place that already came back as credits, after a cheaper move. */
export async function creditsGrantedForPlace(tx: Tx, placeId: string) {
  const total = await tx.creditEntry.aggregate({ where: { placeId, reason: 'GRANT' }, _sum: { delta: true } });
  return total._sum.delta ?? 0;
}

/** Credits that came back in all because of this place: to the lots they were
 * spent from, and as new lots made of its money, less what a refund took again. */
export async function creditsReturnedForPlace(tx: Tx, placeId: string) {
  const back = await tx.creditEntry.aggregate({ where: { placeId, reason: { in: ['RETURN', 'REVOKE'] } }, _sum: { delta: true } });
  const made = await tx.creditEntry.aggregate({
    where: { lot: { entries: { some: { placeId, reason: 'GRANT' } } }, OR: [{ reason: { in: ['GRANT', 'REVOKE'] } }, { reason: 'ADJUST', note: REFUND_UNDONE_NOTE }] }, _sum: { delta: true },
  });
  return (back._sum.delta ?? 0) + (made._sum.delta ?? 0);
}
export async function creditsSpentOnPlace(tx: Tx, placeId: string) {
  const spent = await tx.creditEntry.aggregate({ where: { placeId, reason: 'SPEND' }, _sum: { delta: true } });
  return -(spent._sum.delta ?? 0);
}

/**
 * Give back credits a place used, to the lots they came from. Defaults to all
 * of them; pass `amount` when a move made the booking cheaper. Safe to repeat:
 * a place can never get back more than it used. Answers how much can be spent
 * again: credits whose purchase was refunded are only written off.
 */
export async function returnCredits(tx: Tx, holder: Holder, placeId: string, options: { amount?: number; actorId?: string | null; now?: Date } = {}) {
  const now = options.now ?? new Date();
  const entries = await tx.creditEntry.findMany({
    where: { placeId, reason: { in: ['SPEND', 'RETURN'] } }, include: { lot: true }, orderBy: { createdAt: 'asc' },
  });
  const heldByLot = new Map<string, { held: number; lot: (typeof entries)[number]['lot'] }>();
  for (const entry of entries) {
    const row = heldByLot.get(entry.lotId) ?? { held: 0, lot: entry.lot };
    row.held -= entry.delta;
    heldByLot.set(entry.lotId, row);
  }
  let left = Math.min(options.amount ?? Number.MAX_SAFE_INTEGER, [...heldByLot.values()].reduce((sum, row) => sum + row.held, 0));
  let returned = 0;
  const refunded = new Set((await tx.creditLot.findMany({ where: { id: { in: [...heldByLot.keys()] }, ...refundedLot }, select: { id: true } })).map(lot => lot.id));
  // Latest expiry first, so a partial return keeps the most useful credits.
  const rows = [...heldByLot.values()].filter(row => row.held > 0)
    .sort((a, b) => expiryOrder(b.lot, a.lot));
  for (const { held, lot } of rows) {
    if (!left) break;
    const part = Math.min(left, held);
    left -= part;
    const entry = { ...holder, lotId: lot.id, placeId, actorId: options.actorId ?? null };
    if (refunded.has(lot.id)) {
      await tx.creditEntry.create({ data: { ...entry, delta: part, reason: 'RETURN' } });
      await tx.creditEntry.create({ data: { ...entry, delta: -part, reason: 'REVOKE' } });
      continue;
    }
    const expired = lot.expiresAt !== null && lot.expiresAt <= now;
    // What was left in an expired lot stays expired, even when the job that
    // empties lots has not reached this one: only the returned part gets more days.
    if (expired) await closeCreditLot(tx, lot.id, 'EXPIRE');
    await tx.creditLot.update({ where: { id: lot.id }, data: {
      remaining: { increment: part },
      ...(expired ? { expiresAt: new Date(now.getTime() + RETURNED_CREDIT_DAYS * DAY_MS), expiryWarnedAt: null } : {}),
    } });
    await tx.creditEntry.create({ data: { ...entry, delta: part, reason: 'RETURN' } });
    returned += part;
  }
  return returned;
}

/** Empty a lot: its order was refunded, or it expired. Returns what was left. */
export async function closeCreditLot(tx: Tx, lotId: string, reason: 'REVOKE' | 'EXPIRE', actorId: string | null = null, note = '') {
  const lot = await tx.creditLot.findUniqueOrThrow({ where: { id: lotId } });
  if (!lot.remaining) return 0;
  await tx.creditLot.update({ where: { id: lot.id }, data: { remaining: 0 } });
  await tx.creditEntry.create({ data: { businessId: lot.businessId, userId: lot.userId, lotId: lot.id, delta: -lot.remaining, reason, actorId, note } });
  return lot.remaining;
}

/** Written on what one refund took back, so that refund failing returns exactly
 * that. Credit history never shows the note of a REVOKE. */
export const refundMark = (refundId: string) => `refund:${refundId}`;

/** The refund that emptied this lot did not go through, so its credits come
 * back: what `mark` names took, or, without one, everything still taken back. */
export async function reopenCreditLot(tx: Tx, lotId: string, mark: string | null = null, now = new Date()) {
  const undone = await tx.creditEntry.aggregate({
    where: { lotId, OR: mark ? [{ reason: 'REVOKE', note: mark }] : [{ reason: 'REVOKE' }, { reason: 'ADJUST', note: REFUND_UNDONE_NOTE }] }, _sum: { delta: true },
  });
  const amount = -(undone._sum.delta ?? 0);
  if (amount <= 0) return 0;
  // Stripe can give up on a refund days later. Credits that ran out meanwhile
  // come back like returned credits do, with 30 more days.
  const before = await tx.creditLot.findUniqueOrThrow({ where: { id: lotId } });
  const expired = before.expiresAt !== null && before.expiresAt <= now;
  if (expired) await closeCreditLot(tx, lotId, 'EXPIRE');
  const lot = await tx.creditLot.update({ where: { id: lotId }, data: {
    remaining: { increment: amount },
    ...(expired ? { expiresAt: new Date(now.getTime() + RETURNED_CREDIT_DAYS * DAY_MS), expiryWarnedAt: null } : {}),
  } });
  await tx.creditEntry.create({ data: { businessId: lot.businessId, userId: lot.userId, lotId, delta: amount, reason: 'ADJUST', note: REFUND_UNDONE_NOTE } });
  return amount;
}
const REFUND_UNDONE_NOTE = 'Put back because the refund did not go through';

/** Give a lot a later end date, or none. An expired lot is already empty. */
export async function changeCreditExpiry(tx: Tx, lotId: string, expiresAt: Date | null, now = new Date()) {
  const lot = await tx.creditLot.findUniqueOrThrow({ where: { id: lotId } });
  if (!lot.remaining || (lot.expiresAt && lot.expiresAt <= now)) {
    throw new HttpError(409, 'These credits are used up or have already expired. Add new credits instead.');
  }
  return tx.creditLot.update({ where: { id: lotId }, data: { expiresAt, expiryWarnedAt: null } });
}
