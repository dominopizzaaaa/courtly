import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

/**
 * Transaction-scoped advisory locks (the pooled connection cannot hold session
 * ones). Anything that reads a schedule or a balance and then writes it takes
 * these first, then reads. Always in this order, or two requests can deadlock:
 * outlets, coaches, then player credits. Each helper sorts its own keys.
 */
async function lock(tx: Tx, scope: string, ids: readonly string[]) {
  for (const id of [...new Set(ids)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`courtly:${scope}:${id}`}, 0))`;
  }
}
/** Tables and opening times at an outlet. */
export const lockOutlets = (tx: Tx, ...outletIds: string[]) => lock(tx, 'outlet', outletIds);
/** A coach's time, keyed by person because it spans clubs. */
export const lockCoaches = (tx: Tx, ...coachUserIds: string[]) => lock(tx, 'coach', coachUserIds);
/** One player's credits and passes at one club. */
export const lockWallet = (tx: Tx, businessId: string, ...userIds: string[]) => lock(tx, `wallet:${businessId}`, userIds);
/** One order's payment state. Take it before lockWallet. */
export const lockOrder = (tx: Tx, orderId: string) => lock(tx, 'order', [orderId]);
