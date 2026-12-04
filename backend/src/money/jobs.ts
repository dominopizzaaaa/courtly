import { clubWhen } from '../club-time.js';
import { config } from '../config.js';
import { prisma, retryingTransaction } from '../db.js';
import type { Job } from '../jobs.js';
import { lockWallet } from '../locks.js';
import { notify } from '../notify.js';
import { sweepStripePayments } from '../payments/sweep.js';
import { closeCreditLot } from './credits.js';
import { formatCredits } from './format.js';

const DAY_MS = 86_400_000;
const CREDITS_WARNING_DAYS = 14;
const PASS_WARNING_DAYS = 3;
const BATCH = 100;
type Scope = { now?: Date; businessId?: string };

/** Empty lots whose time is up, so the history says where the credits went.
 * Balances ignore them from the moment they expire, with or without this. */
export async function expireCredits({ now = new Date(), businessId }: Scope = {}) {
  const lots = await prisma.creditLot.findMany({ where: { businessId, remaining: { gt: 0 }, expiresAt: { lte: now } }, orderBy: { expiresAt: 'asc' }, take: BATCH });
  for (const { id, userId, businessId: clubId } of lots) {
    await retryingTransaction(async tx => {
      await lockWallet(tx, clubId, userId);
      // Extended or returned credits may have moved the date meanwhile.
      const due = await tx.creditLot.findFirst({ where: { id, remaining: { gt: 0 }, expiresAt: { lte: now } }, select: { id: true } });
      if (due) await closeCreditLot(tx, id, 'EXPIRE');
    });
  }
  return lots.length;
}

/** Once per lot and end date. A lot sold for a few days is not warned about the
 * minute it is bought. */
export async function warnExpiringCredits({ now = new Date(), businessId }: Scope = {}) {
  const due = {
    businessId, remaining: { gt: 0 }, expiryWarnedAt: null, expiresAt: { gt: now, lte: new Date(now.getTime() + CREDITS_WARNING_DAYS * DAY_MS) },
    createdAt: { lte: new Date(now.getTime() - DAY_MS) },
  };
  const lots = await prisma.creditLot.findMany({ where: due, include: { business: true }, orderBy: { expiresAt: 'asc' }, take: BATCH });
  for (const lot of lots) {
    await prisma.$transaction(async tx => {
      const claimed = await tx.creditLot.updateMany({ where: { ...due, id: lot.id, expiresAt: lot.expiresAt }, data: { expiryWarnedAt: now } });
      if (!claimed.count) return;
      const { remaining } = await tx.creditLot.findUniqueOrThrow({ where: { id: lot.id }, select: { remaining: true } });
      await notify(tx, [lot.userId], {
        type: 'CREDITS_EXPIRING', businessId: lot.businessId, title: `${formatCredits(remaining)} expire soon`,
        body: `Your “${lot.label}” credits at ${lot.business.name} expire on ${clubWhen(lot.business, lot.expiresAt!)}. Book before then to use them.`,
        href: `/c/${lot.business.slug}`, email: { key: `credits-expiring:${lot.id}:${lot.expiresAt!.toISOString()}`, category: 'REMINDER', essential: true, actionLabel: 'Book now' },
      });
    });
  }
  return lots.length;
}

/** Memberships never renew by themselves, so say when one is about to end,
 * unless the next one is already bought. */
export async function warnEndingPasses({ now = new Date(), businessId }: Scope = {}) {
  const due = { businessId, cancelledAt: null, endWarnedAt: null, startsAt: { lte: new Date(now.getTime() - DAY_MS) }, endsAt: { gt: now, lte: new Date(now.getTime() + PASS_WARNING_DAYS * DAY_MS) } };
  const passes = await prisma.pass.findMany({ where: due, include: { business: true }, orderBy: { endsAt: 'asc' }, take: BATCH });
  for (const pass of passes) {
    await prisma.$transaction(async tx => {
      const claimed = await tx.pass.updateMany({ where: { ...due, id: pass.id }, data: { endWarnedAt: now } });
      if (!claimed.count || await tx.pass.count({ where: { userId: pass.userId, planId: pass.planId, cancelledAt: null, endsAt: { gt: pass.endsAt } } })) return;
      await notify(tx, [pass.userId], {
        type: 'CREDITS_EXPIRING', businessId: pass.businessId, title: `Your ${pass.name} ends soon`,
        body: `Your membership at ${pass.business.name} ends on ${clubWhen(pass.business, pass.endsAt)}. It doesn’t renew by itself, so buy it again if you want to keep it.`,
        href: `/c/${pass.business.slug}/pricing`, email: { key: `pass-ending:${pass.id}`, category: 'REMINDER', essential: true, actionLabel: 'See memberships' },
      });
    });
  }
  return passes.length;
}

/** Purchases nobody paid for. Places have their own, shorter, hold. */
export async function closeAbandonedOrders({ now = new Date(), businessId }: Scope = {}) {
  const closed = await prisma.order.updateMany({
    where: {
      businessId, status: 'PENDING', kind: { in: ['PACKAGE', 'PASS'] }, updatedAt: { lte: new Date(now.getTime() - DAY_MS) },
      paymentIntents: { none: { status: { in: ['REQUIRES_CONFIRMATION', 'FAILED'] } } },
    },
    data: { status: 'CANCELLED' },
  });
  return closed.count;
}

/** Repeated work of this slice. Each job is safe to run twice at once. */
export const moneyJobs: Job[] = [
  { name: 'stripe', run: until => sweepStripePayments(undefined, { until }), afterWrites: () => config.payments.mode === 'stripe' },
  { name: 'expire-credits', run: () => expireCredits() },
  { name: 'warn-expiring-credits', run: () => warnExpiringCredits() },
  { name: 'warn-ending-memberships', run: () => warnEndingPasses() },
  { name: 'close-abandoned-orders', run: () => closeAbandonedOrders() },
];
