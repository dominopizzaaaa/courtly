import type { Prisma } from '@prisma/client';

/** Fixture for a bundle sold before retirement, including its original debit. */
export async function seedHistoricalBundle(tx: Prisma.TransactionClient, lotId: string, data: Prisma.CoachingBundlePurchaseUncheckedCreateInput) {
  const purchase = await tx.coachingBundlePurchase.create({ data });
  await tx.creditLot.update({ where: { id: lotId }, data: { remaining: { decrement: purchase.credits } } });
  await tx.creditEntry.create({ data: {
    businessId: purchase.businessId, userId: purchase.userId, lotId, bundlePurchaseId: purchase.id,
    delta: -purchase.credits, reason: 'BUNDLE_PURCHASE', note: 'Historical coaching bundle',
  } });
  return purchase.id;
}
