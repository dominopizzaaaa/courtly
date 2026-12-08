import type { Prisma } from '@prisma/client';
import type { BuyCoachingBundleInput, Quote } from '../contract.js';
import { retryingTransaction } from '../db.js';
import { HttpError } from '../http.js';
import { lockWallet } from '../locks.js';
import { buyBundleWithCredits, type Holder } from './credits.js';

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
