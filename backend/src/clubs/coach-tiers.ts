import type { Prisma } from '@prisma/client';
import { Router } from 'express';
import { z } from 'zod';
import { requirePermission, type TeamRequest } from '../access.js';
import { recordAudit } from '../audit.js';
import type { CoachTier, CoachTierEditInput, CoachTierInput } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError } from '../http.js';
import { keepBundleCoach, lockCoachingCatalogue } from '../money/coaching-bundles.js';
import { changesTo } from './changes.js';
import { cents, id, name } from './input.js';

const fields = z.object({
  name: name('this coach tier'),
  price: cents,
  hourlyPrice: cents.optional(),
  memberIds: z.array(id).transform(ids => [...new Set(ids)]),
}).strict() satisfies z.ZodType<CoachTierInput, unknown>;
// Old editors sent empty offer fields and included the old offer in the edit snapshot.
const retiredFields = { offer: z.null().optional(), hourBundle: z.null().optional() };
const create = fields.extend(retiredFields);
const edit = fields.partial().extend({
  ...retiredFields,
  was: fields.extend({
    // Older editors omitted the hourly price when the tier had none.
    hourlyPrice: cents.nullable().default(null),
    offer: z.unknown().optional(), hourBundle: z.unknown().optional(),
  }),
}) satisfies z.ZodType<CoachTierEditInput, unknown>;
const include = { members: { where: { active: true, isCoach: true }, select: { id: true }, orderBy: { id: 'asc' } } } satisfies Prisma.CoachTierInclude;

function tierJson(tier: Prisma.CoachTierGetPayload<{ include: typeof include }>): CoachTier {
  return {
    id: tier.id, name: tier.name, price: tier.price, memberIds: tier.members.map(member => member.id),
    ...(tier.hourlyPrice !== null && { hourlyPrice: tier.hourlyPrice }),
  };
}

const guard = requirePermission('CATALOGUE');
export const coachTiersRouter = Router({ mergeParams: true });
coachTiersRouter.get('/coach-tiers', guard, asyncRoute<TeamRequest>(async (req, res) => {
  const tiers = await prisma.coachTier.findMany({ where: { businessId: req.club.id }, include,
    // Dearest first, as staff think of their tiers; older per-session tiers after the hourly ones.
    orderBy: [{ hourlyPrice: { sort: 'desc', nulls: 'last' } }, { price: 'desc' }, { name: 'asc' }] });
  res.json(tiers.map(tierJson));
}));

async function save(req: TeamRequest, tierId?: string) {
  const businessId = req.club.id;
  const input = tierId ? edit.parse(req.body) : { ...create.parse(req.body), was: undefined };
  const { was, offer: _offer, hourBundle: _hours, ...changes } = input;
  return prisma.$transaction(async tx => {
    await lockCoachingCatalogue(tx, businessId);
    const row = tierId ? await tx.coachTier.findFirst({ where: { id: tierId, businessId }, include }) : null;
    if (tierId && !row) throw new HttpError(404, 'Coach tier not found');
    const before = row ? tierJson(row) : null;
    const patch = before ? changesTo('This coach tier', before, changes, was) : changes;
    if (before && !Object.keys(patch).length) return before;
    const { name, price, memberIds, hourlyPrice } = { ...before, ...patch } as CoachTierInput;
    if (patch.memberIds) {
      const members = await tx.clubMember.findMany({ where: { id: { in: memberIds }, businessId, active: true, isCoach: true }, select: { coachTierId: true } });
      if (members.length !== memberIds.length) throw new HttpError(404, 'One of those coaches is no longer available.');
      if (members.some(member => member.coachTierId && member.coachTierId !== tierId)) throw new HttpError(409, 'Remove a coach from their current tier before assigning them here.');
      if (tierId && !memberIds.length) await keepBundleCoach(tx, businessId, tierId);
    }
    const data = {
      name, price: row && hourlyPrice !== undefined ? row.price : price, hourlyPrice: hourlyPrice ?? null,
    };
    const saved = row ? await tx.coachTier.update({
      where: { id: row.id },
      // Retired offer prices must no longer constrain tier edits.
      data: { ...data, hourBundleMinutes: null, hourBundleCredits: null, bundleTypeId: null, bundleSessions: null, bundleCredits: null },
    }) : await tx.coachTier.create({ data: { ...data, businessId } });
    if (patch.memberIds) {
      await tx.clubMember.updateMany({ where: { businessId, coachTierId: saved.id, id: { notIn: memberIds } }, data: { coachTierId: null } });
      await tx.clubMember.updateMany({ where: { businessId, id: { in: memberIds } }, data: { coachTierId: saved.id } });
    }
    await recordAudit(tx, req.auth.user, { businessId, action: row ? 'coach-tiers.updated' : 'coach-tiers.created', resourceType: 'coach-tiers', resourceId: saved.id, summary: `${row ? 'Updated' : 'Added'} coach tier ${name}` });
    return tierJson(await tx.coachTier.findUniqueOrThrow({ where: { id: saved.id }, include }));
  });
}

coachTiersRouter.post('/coach-tiers', guard, asyncRoute<TeamRequest>(async (req, res) => { res.status(201).json(await save(req)); }));
coachTiersRouter.put('/coach-tiers/:id', guard, asyncRoute<TeamRequest>(async (req, res) => { res.json(await save(req, String(req.params.id))); }));
