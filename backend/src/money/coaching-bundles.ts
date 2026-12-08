import type { Prisma } from '@prisma/client';
import type { BuyCoachingBundleInput, Quote, StaffBookingPreview } from '../contract.js';
import { retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockWallet } from '../locks.js';
import { buyBundleWithCredits, type Holder } from './credits.js';
import { formatDuration } from './format.js';

type Tx = Prisma.TransactionClient;

// Catalogue edits take this same row lock. Read the offer after locking so a
// price, session count or coach assignment cannot change during purchase.
export const lockCoachingCatalogue = (tx: Tx, businessId: string) =>
  tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${businessId} FOR NO KEY UPDATE`;

export const currentBundleOffer = (tier: { hourlyPrice: number | null; hourBundleMinutes: number | null; hourBundleCredits: number | null; bundleTypeId: string | null; bundleSessions: number | null; bundleCredits: number | null }, typeId: string | null) => {
  if (typeId === null && tier.hourlyPrice !== null && tier.hourBundleMinutes !== null && tier.hourBundleCredits !== null) {
    return { sessions: 0, minutes: tier.hourBundleMinutes, credits: tier.hourBundleCredits };
  }
  return typeId !== null && tier.hourlyPrice === null && tier.bundleTypeId === typeId && tier.bundleSessions !== null && tier.bundleCredits !== null
    ? { sessions: tier.bundleSessions, credits: tier.bundleCredits }
    : null;
};

export async function purchaseBundle(holder: Holder, input: BuyCoachingBundleInput) {
  return retryingTransaction(async tx => {
    await lockCoachingCatalogue(tx, holder.businessId);
    await lockWallet(tx, holder.businessId, holder.userId);
    const key = { ...holder, idempotencyKey: input.idempotencyKey };
    const coachingTypeId = input.coachingTypeId ?? null;
    const previous = await tx.coachingBundlePurchase.findUnique({ where: { businessId_userId_idempotencyKey: key } });
    if (previous) {
      if (previous.tierId !== input.tierId || previous.coachingTypeId !== coachingTypeId || previous.sessions !== (input.expectedSessions ?? 0)
        || previous.minutes !== (input.expectedMinutes ?? null) || previous.credits !== input.expectedCredits) {
        throw new HttpError(409, 'This purchase was already used for a different bundle.');
      }
      return { id: previous.id };
    }
    const tier = await tx.coachTier.findFirst({ where: {
      id: input.tierId, businessId: holder.businessId, business: { status: 'LIVE' },
      ...(coachingTypeId && { bundleType: { active: true } }),
      members: { some: { active: true, isCoach: true, userId: { not: holder.userId } } },
    } });
    const offer = tier && currentBundleOffer(tier, coachingTypeId);
    if (!tier || !offer || offer.sessions !== (input.expectedSessions ?? 0) || offer.minutes !== input.expectedMinutes || offer.credits !== input.expectedCredits) {
      throw new HttpError(409, 'This bundle offer changed. Check the current offer before buying.', { code: 'QUOTE_CHANGED' });
    }
    const purchase = await tx.coachingBundlePurchase.create({ data: {
      ...key, tierId: tier.id, coachingTypeId, ...offer, remaining: offer.sessions, remainingMinutes: offer.minutes,
    } });
    await buyBundleWithCredits(tx, holder, offer.credits, purchase.id, `${tier.name} coaching bundle`);
    return { id: purchase.id };
  });
}

const usableBundle = (holder: Holder, tierId: string, coachingTypeId: string | null, minutes: number): Prisma.CoachingBundlePurchaseWhereInput => ({
  ...holder, tierId, coachingTypeId,
  ...(coachingTypeId ? { remaining: { gt: 0 } } : { remainingMinutes: { gte: minutes } }),
});

export async function availableBundles(tx: Tx, holder: Holder, tierId: string, coachingTypeId: string | null, minutes: number) {
  const purchases = await tx.coachingBundlePurchase.findMany({
    where: usableBundle(holder, tierId, coachingTypeId, minutes), orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, remaining: true, remainingMinutes: true, tier: { select: { name: true } } },
  });
  return purchases.map(({ id, remaining, remainingMinutes, tier }): Quote['methods'][number] => ({
    method: 'BUNDLE', purchaseId: id, tierName: tier.name, remaining, ...(remainingMinutes !== null && { remainingMinutes }),
  }));
}

export async function redeemBundle(tx: Tx, holder: Holder, id: string | undefined, tierId: string | undefined, coachingTypeId: string | null, minutes: number) {
  if (id && tierId) {
    const result = await tx.coachingBundlePurchase.updateMany({
      where: { id, ...usableBundle(holder, tierId, coachingTypeId, minutes) },
      data: coachingTypeId ? { remaining: { decrement: 1 } } : { remainingMinutes: { decrement: minutes } },
    });
    if (result.count) return { bundlePurchaseId: id, bundleMinutesUsed: coachingTypeId ? null : minutes };
  }
  throw new HttpError(409, 'That bundle doesn’t cover this booking. Check how much you have left or choose another way to pay.', { code: 'QUOTE_CHANGED' });
}

/** The player's packages for one tier, oldest first, allotted to each date in turn: a
 * date takes the first package with time left for the whole session, and what one date
 * took is not offered to the next. Never split. `null` for a date nothing covers. Staff
 * and coaches book with it; redeemBundle() is still the last word. */
export async function allotBundles(db: Tx, holder: Holder, tierId: string | null, coachingTypeId: string | null, minutes: number, dates: number) {
  const none = Array.from({ length: dates }, () => null as string | null);
  if (!tierId) return none;
  const purchases = await db.coachingBundlePurchase.findMany({
    where: usableBundle(holder, tierId, coachingTypeId, minutes), orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, remaining: true, remainingMinutes: true },
  });
  const left = new Map(purchases.map(purchase => [purchase.id, coachingTypeId ? purchase.remaining : purchase.remainingMinutes ?? 0]));
  const need = coachingTypeId ? 1 : minutes;
  return none.map(() => {
    const found = purchases.find(purchase => left.get(purchase.id)! >= need);
    if (!found) return null;
    left.set(found.id, left.get(found.id)! - need);
    return found.id;
  });
}
/** What a player's packages for one tier hold, for the coach and desk booking a 1-1
 * for them. Coaches see this, never the player's credits (owner decision, 2026-12-08). */
export async function bundleStatus(db: Tx, holder: Holder, tierId: string | null, coachingTypeId: string | null, minutes: number, dates: number): Promise<StaffBookingPreview['prepaidStatus']> {
  if (!tierId) return null;
  const tier = await db.coachTier.findFirst({ where: { id: tierId, businessId: holder.businessId }, select: { name: true } });
  if (!tier) return null;
  const purchases = await db.coachingBundlePurchase.findMany({
    where: { ...holder, tierId, coachingTypeId, ...(coachingTypeId ? { remaining: { gt: 0 } } : { remainingMinutes: { gt: 0 } }) },
    select: { remaining: true, remainingMinutes: true },
  });
  const amounts = purchases.map(purchase => coachingTypeId ? purchase.remaining : purchase.remainingMinutes ?? 0);
  return {
    tierName: tier.name, unit: coachingTypeId ? 'SESSIONS' : 'MINUTES', need: coachingTypeId ? 1 : minutes, dates, packages: amounts.length,
    left: amounts.reduce((sum, amount) => sum + amount, 0), largest: Math.max(0, ...amounts),
  };
}
/** The sentence for a booking its prepaid time doesn't cover, naming what is there. */
export function shortOfHours(status: NonNullable<StaffBookingPreview['prepaidStatus']>) {
  const amount = (value: number) => status.unit === 'SESSIONS' ? `${value} session${value === 1 ? '' : 's'}` : formatDuration(value);
  const needs = status.dates > 1 ? `${amount(status.need)} on each of ${status.dates} dates` : amount(status.need);
  const has = status.left === 0 ? `no ${status.tierName} prepaid time left` : `${amount(status.left)} of ${status.tierName} prepaid time left${status.packages > 1 ? `, at most ${amount(status.largest)} in one package` : ''}`;
  return `The player has ${has}, and this needs ${needs}. Nothing was booked. Use their credits instead${status.dates > 1 ? ', or book fewer dates' : ''}.`;
}
export const notEnoughHours = (message = 'The player’s prepaid hours for this coach don’t cover the whole session. Use their credits instead.') =>
  new HttpError(409, message, { code: 'NOT_ENOUGH_HOURS' });

/** A place paid with prepaid time by the minute that becomes `minutes` long takes the
 * extra from its own package or gives the difference back to it (owner decision,
 * 2026-12-08). The caller holds the holder's wallet lock. An older per-session bundle
 * keeps its length, and so does nothing else here. Answers the minutes taken (below 0: given back). */
export async function resizeBundlePlace(tx: Tx, place: { id: string; bundlePurchaseId: string | null; bundleMinutesUsed: number | null }, minutes: number) {
  if (!place.bundlePurchaseId || place.bundleMinutesUsed === null || minutes === place.bundleMinutesUsed) return 0;
  if (minutes > 24 * 60) throw new HttpError(400, 'A 1-1 paid with prepaid hours can be at most 24 hours long.');
  const extra = minutes - place.bundleMinutesUsed;
  const changed = await tx.coachingBundlePurchase.updateMany({
    where: { id: place.bundlePurchaseId, ...(extra > 0 && { remainingMinutes: { gte: extra } }) },
    data: extra > 0 ? { remainingMinutes: { decrement: extra } } : { remainingMinutes: { increment: -extra } },
  });
  if (!changed.count) throw notEnoughHours('There aren’t enough prepaid hours left in this package for the longer session. Keep its length, or cancel it and book again with credits.');
  await tx.place.update({ where: { id: place.id }, data: { bundleMinutesUsed: minutes } });
  place.bundleMinutesUsed = minutes;
  return extra;
}

// A future cancellation or a late cancellation the desk can reverse may
// put a session back in a bundle that currently has zero available.
const canStillUse = (): Prisma.CoachingBundlePurchaseWhereInput => ({ OR: [
  { remaining: { gt: 0 } }, { remainingMinutes: { gt: 0 } },
  { places: { some: { OR: [{ lateCancel: true }, { status: { not: 'CANCELLED' }, booking: { endAt: { gt: new Date() } } }] } } },
] });

export async function keepBundleSessionType(tx: Tx, businessId: string, coachingTypeId: string) {
  if (await tx.coachingBundlePurchase.findFirst({ where: { businessId, coachingTypeId, ...canStillUse() }, select: { id: true } })) {
    throw new HttpError(409, 'Players still have bundles for this session. Keep it available at its current length and table type.');
  }
}

export async function keepBundleCoach(tx: Tx, businessId: string, tierId: string) {
  if (await tx.coachingBundlePurchase.findFirst({ where: { businessId, tierId, ...canStillUse() }, select: { id: true } })) {
    throw new HttpError(409, 'Players still have bundles for this tier. Add another coach to it first.');
  }
}
