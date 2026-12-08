import { Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { can, requirePermission, type TeamRequest } from '../access.js';
import { recordAudit } from '../audit.js';
import type { ManageClassType, ManageCoachingType, ManagePackage, ManagePassPlan, ManageTier, OrderItem } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { keepBundleSessionType } from '../money/coaching-bundles.js';
import { dealOnSale, endedDeal } from '../money/orders.js';
import { changesTo, wasInput } from './changes.js';
import { cents, color, dollars, endsAfterStart, endsAfterStartMessage, halfHours, id, listed, name, plural, text, timeWindow } from './input.js';
import {
  byOrder, classTypeJson, coachingTypeInclude, coachingTypeJson, packageJson, passPlanInclude, passPlanJson, tierInclude, tierJson,
} from './json.js';

type Tx = Prisma.TransactionClient;
type Saved = { id: string; name: string };
type Listed = Saved & { active: boolean };

/**
 * Everything a club sells works the same way: list, add, edit and archive.
 * Archiving hides it from players and keeps the history that names it; `active`
 * in an edit brings it back. Edits never change what was already bought.
 */
type Catalogue<Input extends Record<string, unknown>, Item extends Listed> = {
  path: string;
  /** "class", for sentences in the history. */
  noun: string;
  input: z.ZodType<Input, unknown>;
  patch: z.ZodType<Partial<Input>, unknown>;
  /** Fields that only make sense as a set, so one person cannot change the price while another changes what it buys. */
  together: ReadonlyArray<keyof Input & string>;
  list: (db: Tx, where: { businessId: string; id?: string }) => Promise<Item[]>;
  create: (tx: Tx, businessId: string, input: Input, sortOrder: number) => Promise<Saved>;
  /** Gets only what differs from `before`. May answer a sentence for the history. */
  update: (tx: Tx, businessId: string, before: Item, changes: Partial<Input>) => Promise<string | void>;
  setActive: (tx: Tx, id: string, active: boolean) => Promise<unknown>;
  /** Throws when something still depends on it. */
  assertUnused?: (tx: Tx, businessId: string, current: Saved) => Promise<void>;
  /** Throws when what it needs was archived too. */
  assertRestorable?: (tx: Tx, businessId: string, current: Saved) => Promise<void>;
  nextOrder: (tx: Tx, businessId: string) => Promise<number>;
  /** What players buy this as. An edit or archiving that ends the deal it was on
   * sale at is recorded with its time, so money Stripe took before is honoured. */
  sells?: (id: string) => OrderItem;
};

export const catalogueRouter = Router({ mergeParams: true });

function register<Input extends Record<string, unknown>, Item extends Listed>(kind: Catalogue<Input, Item>) {
  const guard = requirePermission('CATALOGUE');
  const one = async (businessId: string, itemId: string) => (await kind.list(prisma, { businessId, id: itemId }))[0];
  // Prices, archiving and tables in use are checked and changed one at a time per club.
  const lock = (tx: Tx, businessId: string) => tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${businessId} FOR NO KEY UPDATE`;
  const current = async (tx: Tx, businessId: string, itemId: string) => {
    await lock(tx, businessId);
    const [found] = await kind.list(tx, { id: itemId, businessId });
    if (!found) throw new HttpError(404, `That ${kind.noun} was not found`);
    return found;
  };
  const audit = (tx: Tx, req: TeamRequest, action: string, item: Saved, summary: string) =>
    recordAudit(tx, req.auth.user, { businessId: req.club.id, action: `${kind.path}.${action}`, resourceType: kind.path, resourceId: item.id, summary });

  // Anyone on the team may read the catalogue: the calendar and the counter
  // need it. What coaches are paid is only for those who set or pay it.
  catalogueRouter.get(`/${kind.path}`, asyncRoute<TeamRequest>(async (req, res) => {
    const items = await kind.list(prisma, { businessId: req.club.id });
    const seesPay = can(req.member, 'CATALOGUE') || can(req.member, 'MONEY');
    res.json(seesPay ? items : items.map(item => ('coachPay' in item ? { ...item, coachPay: 0 } : item)));
  }));
  catalogueRouter.post(`/${kind.path}`, guard, asyncRoute<TeamRequest>(async (req, res) => {
    const input = kind.input.parse(req.body);
    const created = await prisma.$transaction(async tx => {
      // Adding "Premium" again brings the archived one back, and only for one of two people who do.
      await lock(tx, req.club.id);
      const saved = await kind.create(tx, req.club.id, input, await kind.nextOrder(tx, req.club.id));
      await audit(tx, req, 'created', saved, `Added the ${kind.noun} ${saved.name}`);
      return saved;
    });
    res.status(201).json(await one(req.club.id, created.id));
  }));
  catalogueRouter.patch(`/${kind.path}/:id`, guard, asyncRoute<TeamRequest>(async (req, res) => {
    const { active, was, ...body } = z.object({ active: z.literal(true).optional(), was: wasInput }).passthrough().parse(req.body);
    const input = kind.patch.parse(body);
    const itemId = String(req.params.id);
    await prisma.$transaction(async tx => {
      const before = await current(tx, req.club.id, itemId);
      const deal = kind.sells ? await dealOnSale(tx, req.club.id, kind.sells(itemId)) : null;
      const changes = changesTo(`This ${kind.noun}`, before, input, was, [kind.together]);
      // Saving a form as it was is not news for the history.
      if (Object.keys(changes).length) {
        const detail = await kind.update(tx, req.club.id, before, changes);
        await audit(tx, req, 'updated', before, detail ?? `Changed the ${kind.noun} ${before.name}`);
      }
      if (active && !before.active) {
        await kind.assertRestorable?.(tx, req.club.id, before);
        await kind.setActive(tx, itemId, true);
        await audit(tx, req, 'restored', before, `Brought back the ${kind.noun} ${before.name}`);
      }
      if (kind.sells) await endedDeal(tx, req.club.id, kind.sells(itemId), deal);
    });
    res.json(await one(req.club.id, itemId));
  }));
  catalogueRouter.delete(`/${kind.path}/:id`, guard, asyncRoute<TeamRequest>(async (req, res) => {
    const itemId = String(req.params.id);
    await prisma.$transaction(async tx => {
      const before = await current(tx, req.club.id, itemId);
      if (!before.active) return;
      await kind.assertUnused?.(tx, req.club.id, before);
      const deal = kind.sells ? await dealOnSale(tx, req.club.id, kind.sells(itemId)) : null;
      await kind.setActive(tx, itemId, false);
      if (kind.sells) await endedDeal(tx, req.club.id, kind.sells(itemId), deal);
      await audit(tx, req, 'archived', before, `Archived the ${kind.noun} ${before.name}`);
    });
    res.json(await one(req.club.id, itemId));
  }));
}

const next = (last: { _max: { sortOrder: number | null } }) => (last._max.sortOrder ?? -1) + 1;
const listOrder = [{ active: 'desc' as const }, ...byOrder];
const priceNote = (what: string, before: number, after: number | undefined) => (after !== undefined && after !== before ? `Changed the price of ${what} from ${dollars(before)} to ${dollars(after)}` : undefined);
const minTable = (maximum: number) => z.number().int().min(1, 'Enter at least 1').max(maximum, `Enter at most ${maximum}`);

/* Table prices */
const tierFields = z.object({
  name: name('this price', 40), description: text(300), color, hourlyPrice: cents,
  peakPrices: z.array(timeWindow.extend({ hourlyPrice: cents }).refine(endsAfterStart, endsAfterStartMessage)).max(20),
}).strict();
register({
  path: 'tiers', noun: 'table price', together: ['hourlyPrice', 'peakPrices'],
  input: tierFields, patch: tierFields.partial(),
  list: async (db, where): Promise<ManageTier[]> => (await db.tableTier.findMany({ where, orderBy: listOrder, include: { ...tierInclude, _count: { select: { tables: { where: { active: true } } } } } }))
    .map(tier => ({ ...tierJson(tier), active: tier.active, tableCount: tier._count.tables })),
  create: async (tx, businessId, { peakPrices, ...input }, sortOrder) => {
    // A tier name is unique for good, so "Premium" again means the old Premium.
    const old = await tx.tableTier.findFirst({ where: { businessId, name: input.name, active: false } });
    if (!old) return tx.tableTier.create({ data: { ...input, businessId, sortOrder, peakPrices: { create: peakPrices } } });
    return tx.tableTier.update({ where: { id: old.id }, data: { ...input, active: true, sortOrder, peakPrices: { deleteMany: {}, create: peakPrices } } });
  },
  update: async (tx, _businessId, before, { peakPrices, ...input }) => {
    await tx.tableTier.update({ where: { id: before.id }, data: { ...input, ...(peakPrices ? { peakPrices: { deleteMany: {}, create: peakPrices } } : {}) } });
    return priceNote(`${before.name} tables`, before.hourlyPrice, input.hourlyPrice);
  },
  setActive: (tx, itemId, active) => tx.tableTier.update({ where: { id: itemId }, data: { active } }),
  assertUnused: async (tx, businessId, tier) => {
    const [tables, coaching, plans] = await Promise.all([
      tx.playTable.count({ where: { tierId: tier.id, active: true } }),
      tx.coachingType.findMany({ where: { businessId, tierId: tier.id, active: true }, select: { name: true } }),
      tx.passPlan.findMany({ where: { businessId, active: true, tiers: { some: { tierId: tier.id } } }, select: { name: true } }),
    ]);
    if (tables) throw new HttpError(409, `${plural(tables, 'table uses', 'tables use')} ${tier.name}. Give ${tables === 1 ? 'it' : 'them'} another price on the map first.`);
    const users = [...coaching, ...plans].map(item => item.name);
    if (users.length) throw new HttpError(409, `${listed(users)} ${users.length === 1 ? 'uses' : 'use'} ${tier.name}. Change ${users.length === 1 ? 'it' : 'them'} first.`);
  },
  nextOrder: async (tx, businessId) => next(await tx.tableTier.aggregate({ where: { businessId }, _max: { sortOrder: true } })),
});

/* Classes */
const classFields = z.object({
  name: name('this class'), description: text(2000), level: text(60), ageGroup: text(60), minutes: halfHours('A class'),
  capacity: minTable(200), price: cents, coachPay: cents, requiresApproval: z.boolean(),
}).strict();
register({
  path: 'classes', noun: 'class', together: ['minutes', 'price', 'coachPay'],
  input: classFields, patch: classFields.partial(),
  list: async (db, where): Promise<ManageClassType[]> => (await db.classType.findMany({ where, orderBy: listOrder })).map(type => ({ ...classTypeJson(type), coachPay: type.coachPay, active: type.active })),
  create: (tx, businessId, input, sortOrder) => tx.classType.create({ data: { ...input, businessId, sortOrder } }),
  update: async (tx, _businessId, before, input) => {
    await tx.classType.update({ where: { id: before.id }, data: input });
    return priceNote(before.name, before.price, input.price);
  },
  setActive: (tx, itemId, active) => tx.classType.update({ where: { id: itemId }, data: { active } }),
  assertUnused: async (tx, businessId, type) => {
    const dates = await tx.booking.count({ where: { businessId, classTypeId: type.id, status: 'ACTIVE', endAt: { gt: new Date() } } });
    if (dates) throw new HttpError(409, `${type.name} still has ${plural(dates, 'date')} in the calendar. Cancel ${dates === 1 ? 'it' : 'them'} first, or wait until ${dates === 1 ? 'it is' : 'they are'} over.`);
  },
  nextOrder: async (tx, businessId) => next(await tx.classType.aggregate({ where: { businessId }, _max: { sortOrder: true } })),
});

/** Ids from the browser are only used once they are found inside this club. */
async function assertTiers(tx: Tx, businessId: string, tierIds: string[]) {
  if (tierIds.length && await tx.tableTier.count({ where: { businessId, active: true, id: { in: tierIds } } }) !== new Set(tierIds).size) {
    throw new HttpError(404, 'One of those table prices is no longer in use. Choose another one.');
  }
}

/* 1-1 coaching */
const coachingFields = z.object({ name: name('this session'), description: text(2000), minutes: halfHours('A session'), price: cents, coachPay: cents, tierId: id.nullable() }).strict();
register({
  path: 'coaching', noun: '1-1 session', together: ['minutes', 'price', 'coachPay', 'tierId'],
  input: coachingFields, patch: coachingFields.partial(),
  list: async (db, where): Promise<ManageCoachingType[]> => (await db.coachingType.findMany({ where, orderBy: listOrder, include: coachingTypeInclude }))
    .map(type => ({ ...coachingTypeJson(type), coachPay: type.coachPay, active: type.active })),
  create: async (tx, businessId, input, sortOrder) => {
    await assertTiers(tx, businessId, input.tierId ? [input.tierId] : []);
    return tx.coachingType.create({ data: { ...input, businessId, sortOrder } });
  },
  update: async (tx, businessId, before, input) => {
    await assertTiers(tx, businessId, input.tierId ? [input.tierId] : []);
    if (input.minutes !== undefined || input.tierId !== undefined) await keepBundleSessionType(tx, businessId, before.id);
    await tx.coachingType.update({ where: { id: before.id }, data: input });
    return priceNote(before.name, before.price, input.price);
  },
  setActive: async (tx, itemId, active) => {
    if (!active) await tx.coachTier.updateMany({ where: { bundleTypeId: itemId }, data: { bundleTypeId: null, bundleCredits: null, bundleSessions: null } });
    return tx.coachingType.update({ where: { id: itemId }, data: { active } });
  },
  assertUnused: (tx, businessId, type) => keepBundleSessionType(tx, businessId, type.id),
  assertRestorable: async (tx, businessId, type) => {
    const { tierId } = await tx.coachingType.findUniqueOrThrow({ where: { id: type.id }, select: { tierId: true } });
    await assertTiers(tx, businessId, tierId ? [tierId] : []);
  },
  nextOrder: async (tx, businessId) => next(await tx.coachingType.aggregate({ where: { businessId }, _max: { sortOrder: true } })),
});

/* Credit packages */
const validity = z.number().int().min(1, 'Enter at least 1 day').max(3650, 'Enter at most 3,650 days (10 years)');
// Older tabs may still send an empty list when saving a general top-up.
const usableFor = z.array(z.enum(['TABLE', 'CLASS', 'COACHING'])).max(0, 'Credits work for all bookings at this club').optional();
const packageFields = z.object({
  name: name('this credit top-up'), description: text(2000), category: text(60), price: cents, credits: cents.refine(value => value > 0, 'Enter how many credits people get'), validityDays: validity.nullable(), usableFor,
}).strict();
register({
  path: 'packages', noun: 'credit top-up', sells: packageId => ({ kind: 'PACKAGE', packageId }), together: ['price', 'credits', 'validityDays'],
  input: packageFields, patch: packageFields.partial(),
  list: async (db, where): Promise<ManagePackage[]> => (await db.package.findMany({ where: { ...where, usableFor: { isEmpty: true } }, orderBy: listOrder, include: { _count: { select: { orders: { where: { status: { in: ['PAID', 'REFUNDED'] } } } } } } }))
    .map(pack => ({ ...packageJson(pack), active: pack.active, soldCount: pack._count.orders })),
  create: (tx, businessId, input, sortOrder) => tx.package.create({ data: { ...input, businessId, sortOrder } }),
  update: async (tx, _businessId, before, input) => {
    await tx.package.update({ where: { id: before.id }, data: input });
    return priceNote(before.name, before.price, input.price);
  },
  setActive: (tx, itemId, active) => tx.package.update({ where: { id: itemId }, data: { active } }),
  nextOrder: async (tx, businessId) => next(await tx.package.aggregate({ where: { businessId }, _max: { sortOrder: true } })),
});

/* Memberships. "Pass" is the code's word; people only ever read "membership". */
const passFields = z.object({
  name: name('this membership'), description: text(2000), price: cents, durationDays: validity, maxBookingsPerDay: minTable(48).nullable(),
  windows: z.array(timeWindow.refine(endsAfterStart, endsAfterStartMessage)).max(20),
  tierIds: z.array(id).min(1, 'Choose which tables this membership covers').max(50).transform(ids => [...new Set(ids)]),
}).strict();
register({
  path: 'pass-plans', noun: 'membership', sells: passPlanId => ({ kind: 'PASS', passPlanId }), together: ['price', 'durationDays', 'maxBookingsPerDay', 'windows', 'tierIds'],
  input: passFields, patch: passFields.partial(),
  list: async (db, where): Promise<ManagePassPlan[]> => (await db.passPlan.findMany({ where, orderBy: listOrder, include: { ...passPlanInclude, _count: { select: { passes: true } } } }))
    .map(plan => ({ ...passPlanJson(plan), active: plan.active, soldCount: plan._count.passes })),
  create: async (tx, businessId, { tierIds, ...input }, sortOrder) => {
    await assertTiers(tx, businessId, tierIds);
    return tx.passPlan.create({ data: { ...input, businessId, sortOrder, tiers: { create: tierIds.map(tierId => ({ tierId })) } } });
  },
  update: async (tx, businessId, before, { tierIds, ...input }) => {
    if (tierIds) await assertTiers(tx, businessId, tierIds);
    await tx.passPlan.update({ where: { id: before.id }, data: { ...input, ...(tierIds ? { tiers: { deleteMany: {}, create: tierIds.map(tierId => ({ tierId })) } } : {}) } });
    return priceNote(before.name, before.price, input.price);
  },
  setActive: (tx, itemId, active) => tx.passPlan.update({ where: { id: itemId }, data: { active } }),
  assertRestorable: async (tx, businessId, plan) => {
    await assertTiers(tx, businessId, (await tx.passPlanTier.findMany({ where: { planId: plan.id }, select: { tierId: true } })).map(tier => tier.tierId));
  },
  nextOrder: async (tx, businessId) => next(await tx.passPlan.aggregate({ where: { businessId }, _max: { sortOrder: true } })),
});
