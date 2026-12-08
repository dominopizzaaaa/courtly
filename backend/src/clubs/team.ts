import { Router, type RequestHandler } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ALL_PERMISSIONS, can, effectivePermissions, requirePermission, type TeamRequest } from '../access.js';
import { recordAudit } from '../audit.js';
import type { ClubMember as ClubMemberJson, CoachRate, MyCoachPage, MyCoachPageInput } from '../contract.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError, requireRecentAuth } from '../http.js';
import { releaseExpiredHolds } from '../bookings/ending.js';
import { clubImageUrl } from '../images.js';
import { keepBundleCoach, lockCoachingCatalogue } from '../money/coaching-bundles.js';
import { lockCoaches } from '../locks.js';
import { notify } from '../notify.js';
import { personRateLimit } from '../rate-limit.js';
import { changesTo, wasInput } from './changes.js';
import { cancelInvitesBeyond } from './invites.js';
import { cents, id, plural, text } from './input.js';
import { byOrder } from './json.js';
import { assertMayChangeAccess, assertSomeRole, lockTeam, permissionList, roleWords, teamManager } from './team-rules.js';

type Tx = Prisma.TransactionClient;
const memberInclude = { user: { select: { name: true, email: true } }, coachRates: { orderBy: { id: 'asc' } }, coachTier: { select: { name: true } } } satisfies Prisma.ClubMemberInclude;

const ratesJson = (rates: CoachRate[]): CoachRate[] => rates.map(({ classTypeId, coachingTypeId, coachPay, price }) => ({ classTypeId, coachingTypeId, coachPay, price }));

async function membersJson(req: TeamRequest, where: Prisma.ClubMemberWhereInput = {}): Promise<ClubMemberJson[]> {
  const businessId = req.club.id;
  const [members, photos] = await Promise.all([
    prisma.clubMember.findMany({ where: { ...where, businessId }, include: memberInclude, orderBy: [{ active: 'desc' }, { isOwner: 'desc' }, ...byOrder] }),
    prisma.clubImage.findMany({ where: { businessId, kind: 'COACH' }, select: { id: true, memberId: true } }),
  ]);
  const team = can(req.member, 'TEAM');
  const seesRates = team || can(req.member, 'MONEY');
  return members.map(member => ({
    id: member.id, name: member.user.name,
    // An email is personal. Only people who manage the team need it.
    email: team ? member.user.email : '',
    isOwner: member.isOwner, isCoach: member.isCoach, permissions: member.active ? effectivePermissions(member) : member.permissions, active: member.active,
    coachTitle: member.coachTitle, coachBio: member.coachBio, photoUrl: clubImageUrl(photos.find(photo => photo.memberId === member.id)?.id ?? null),
    rates: seesRates ? ratesJson(member.coachRates) : [],
    coachTierName: member.coachTier?.name ?? null,
    hourlyPay: seesRates ? { oneToOne: member.oneToOneHourlyPay, group: member.groupHourlyPay } : null,
  }));
}

/** Sessions need a coach, so someone with any ahead cannot stop coaching yet. */
async function assertNoSessionsAhead(tx: Tx, member: { id: string; userId: string; user: { name: string } }) {
  // Sessions are given to a coach under this lock, so none can slip in.
  await lockCoaches(tx, member.userId);
  const count = await tx.booking.count({ where: { coachMemberId: member.id, status: 'ACTIVE', endAt: { gt: new Date() } } });
  if (count) throw new HttpError(409, `${member.user.name} still has ${plural(count, 'session')} to come. Open the calendar and give ${count === 1 ? 'it' : 'them'} to another coach or cancel ${count === 1 ? 'it' : 'them'}, then try again.`);
}

const updateInput = z.object({
  isCoach: z.boolean(), permissions: z.array(z.enum(ALL_PERMISSIONS)).max(20).transform(permissionList), coachTitle: text(80), coachBio: text(1500), active: z.boolean(),
}).strict().partial();

/** Changing what someone may do needs the password again; their bio does not. */
const recentAuthForAccess: RequestHandler = (req, res, next) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  return ['isCoach', 'permissions', 'active'].some(key => key in body) ? requireRecentAuth(req, res, next) : next();
};

async function updateMember(req: TeamRequest, memberId: string, input: z.infer<typeof updateInput>, was?: Record<string, unknown>) {
  const businessId = req.club.id; const actor = req.auth.user;
  if (input.isCoach === false || input.active === false) {
    // A request nobody answered in time is no session to come, though it stays
    // in the calendar until it is let go of. That takes locks, so it goes first.
    const coach = await prisma.clubMember.findFirst({ where: { id: memberId, businessId, isCoach: true }, select: { userId: true } });
    if (coach) await releaseExpiredHolds({ coachUserId: coach.userId });
  }
  await prisma.$transaction(async tx => {
    await lockTeam(tx, businessId);
    if (input.isCoach === false || input.active === false) await lockCoachingCatalogue(tx, businessId);
    // Read again under the lock: the actor's own access may just have changed.
    const me = await teamManager(tx, req.member.id);
    const member = await tx.clubMember.findFirst({ where: { id: memberId, businessId }, include: memberInclude });
    if (!member) throw new HttpError(404, 'That person is not on this club’s team');
    const after = { isCoach: input.isCoach ?? member.isCoach, permissions: input.permissions ?? member.permissions, active: input.active ?? member.active };
    const accessChanged = after.isCoach !== member.isCoach || after.active !== member.active || permissionList(after.permissions).join() !== permissionList(member.permissions).join();

    // Someone who left has no access to edit. Without this, "may remove" below
    // would be the only rule for writing onto them, and the owner would bring
    // back whatever was written. Coming back is the one change, checked in full.
    if (!member.active && !after.active && accessChanged) throw new HttpError(409, `${member.user.name} is no longer on the team. Bring them back first, then change what they do.`);
    if (member.isOwner) {
      if (me.id !== member.id) throw new HttpError(403, 'Only the owner can change their own details.');
      if (input.permissions || input.active === false) throw new HttpError(409, 'The owner always has full access and can’t be removed.');
    } else if (accessChanged || (member.permissions.includes('TEAM') && me.id !== member.id)) {
      // Coming back gives everything at once; leaving takes it all away.
      const before = member.active ? member : { isCoach: false, permissions: [] };
      // Removing someone is taking them off the team, not editing their access
      // one by one, so it only has to respect TEAM.
      if (!after.active) assertMayChangeAccess(me, { isCoach: false, permissions: member.permissions.filter(permission => permission === 'TEAM') }, { isCoach: false, permissions: [] });
      else {
        assertMayChangeAccess(me, before, after);
        assertSomeRole(after);
      }
    }
    const { coachTitle, coachBio, active, isCoach } = member;
    // As their card shows it, which is what `was` came from.
    const permissions = active ? effectivePermissions(member) : member.permissions;
    const changes = changesTo(`What is saved for ${member.user.name}`, { isCoach, permissions, coachTitle, coachBio, active }, input, was, [['isCoach', 'permissions']]);
    if (!Object.keys(changes).length) return;
    const leavesCoaching = member.active && member.isCoach && (!after.isCoach || !after.active);
    if (leavesCoaching) {
      const tierId = member.coachTierId;
      if (tierId && !await tx.clubMember.findFirst({ where: { businessId, coachTierId: tierId, active: true, isCoach: true, id: { not: member.id } }, select: { id: true } })) {
        await keepBundleCoach(tx, businessId, tierId);
      }
      await assertNoSessionsAhead(tx, member);
    }

    const updated = await tx.clubMember.update({ where: { id: member.id }, data: {
      ...after, ...(leavesCoaching && { coachTierId: null }), ...(input.coachTitle === undefined ? {} : { coachTitle: input.coachTitle }), ...(input.coachBio === undefined ? {} : { coachBio: input.coachBio }),
    } });
    if (accessChanged) await cancelInvitesBeyond(tx, updated, actor);
    const who = member.user.name;
    const summary = !accessChanged ? `Changed ${who}’s coach page` : !after.active ? `Removed ${who} from the team`
      : !member.active ? `Brought ${who} back as ${roleWords(after)}` : member.isOwner ? `${after.isCoach ? 'Added' : 'Removed'} ${who} as a coach` : `Changed ${who} to ${roleWords(after)}`;
    await recordAudit(tx, actor, { businessId, action: 'team.updated', resourceType: 'member', resourceId: member.id, summary });
    if (accessChanged && member.userId !== actor.id) {
      await notify(tx, [member.userId], {
        type: 'CLUB_STATUS', businessId, title: after.active ? `Your role at ${req.club.name} changed` : `You are no longer on ${req.club.name}’s team`,
        body: after.active ? `You are now ${roleWords(after)}.` : 'You can still book and play there like anyone else.',
        href: after.active ? `/manage/${req.club.slug}` : '/bookings',
        email: { key: `team:${member.id}:${Date.now()}`, actionLabel: after.active ? 'Open the club' : undefined },
      });
    }
  });
  return (await membersJson(req, { id: memberId }))[0];
}

export const teamRouter = Router({ mergeParams: true });
/** Staff who book or plan need to know who coaches, and nothing more. */
teamRouter.get('/members', requirePermission('TEAM', 'CATALOGUE', 'BOOKINGS', 'MONEY'), asyncRoute<TeamRequest>(async (req, res) => {
  res.json(await membersJson(req, can(req.member, 'TEAM') ? {} : { isCoach: true, active: true }));
}));
/** A change of access emails the person it is about. */
const memberChangeLimit = personRateLimit({ name: 'club-member-change', windowMs: 60 * 60_000, limit: 60, message: { error: 'You have changed the team many times this hour. Please try again later.' } });
teamRouter.patch('/members/:id', requirePermission('TEAM'), recentAuthForAccess, memberChangeLimit, asyncRoute<TeamRequest>(async (req, res) => {
  const { was, ...input } = updateInput.extend({ was: wasInput }).parse(req.body);
  res.json(await updateMember(req, String(req.params.id), input, was));
}));
/** Past sessions, payouts and history keep naming them. */
teamRouter.delete('/members/:id', requirePermission('TEAM'), requireRecentAuth, memberChangeLimit, asyncRoute<TeamRequest>(async (req, res) => {
  res.json(await updateMember(req, String(req.params.id), { active: false }));
}));

/** A coach looks after their own card. What they may do at the club is not here. */
async function myCoachPage(req: TeamRequest): Promise<MyCoachPage> {
  const member = await prisma.clubMember.findUniqueOrThrow({ where: { id: req.member.id }, include: memberInclude });
  if (!member.isCoach) throw new HttpError(404, 'Only coaches have a page like this');
  const photo = await prisma.clubImage.findFirst({ where: { businessId: req.club.id, kind: 'COACH', memberId: member.id }, select: { id: true } });
  return { memberId: member.id, name: member.user.name, coachTitle: member.coachTitle, coachBio: member.coachBio, photoId: photo?.id ?? null, photoUrl: clubImageUrl(photo?.id ?? null) };
}
teamRouter.get('/my-coach-page', asyncRoute<TeamRequest>(async (req, res) => { res.json(await myCoachPage(req)); }));
teamRouter.patch('/my-coach-page', asyncRoute<TeamRequest>(async (req, res) => {
  const { was, ...input } = updateInput.pick({ coachTitle: true, coachBio: true }).extend({ was: wasInput }).strict().parse(req.body) satisfies MyCoachPageInput;
  await myCoachPage(req);
  await prisma.$transaction(async tx => {
    // Whoever runs the team can write on this page too.
    await lockTeam(tx, req.club.id);
    const stored = await tx.clubMember.findUniqueOrThrow({ where: { id: req.member.id }, select: { coachTitle: true, coachBio: true } });
    const changes = changesTo('Your coach page', stored, input, was);
    if (!Object.keys(changes).length) return;
    await tx.clubMember.update({ where: { id: req.member.id }, data: changes });
    await recordAudit(tx, req.auth.user, { businessId: req.club.id, action: 'team.updated', resourceType: 'member', resourceId: req.member.id, summary: 'Changed their own coach page' });
  });
  res.json(await myCoachPage(req));
}));

const ratesInput = z.object({ rates: z.array(z.object({
  classTypeId: id.nullable(), coachingTypeId: id.nullable(), coachPay: cents.nullable(), price: cents.nullable(),
}).strict().refine(rate => (rate.classTypeId === null) !== (rate.coachingTypeId === null), 'Each line is for one class or one 1-1 session')
  .refine(rate => rate.price === null || rate.coachingTypeId !== null, 'A class costs the same whoever teaches it')).max(200), was: wasInput }).strict();

teamRouter.put('/members/:id/rates', requirePermission('TEAM', 'MONEY'), asyncRoute<TeamRequest>(async (req, res) => {
  const { rates, was } = ratesInput.parse(req.body);
  const businessId = req.club.id; const memberId = String(req.params.id);
  const set = rates.filter(rate => rate.coachPay !== null || rate.price !== null);
  const targets = set.map(rate => rate.classTypeId ?? rate.coachingTypeId!);
  if (new Set(targets).size !== targets.length) throw new HttpError(400, 'The same class or session is listed twice');
  await prisma.$transaction(async tx => {
    await lockTeam(tx, businessId);
    const member = await tx.clubMember.findFirst({ where: { id: memberId, businessId }, include: memberInclude });
    if (!member) throw new HttpError(404, 'That person is not on this club’s team');
    if (!member.isCoach) throw new HttpError(409, `${member.user.name} is not a coach at this club`);
    const [classes, coaching] = await Promise.all([
      tx.classType.count({ where: { businessId, id: { in: set.flatMap(rate => rate.classTypeId ?? []) } } }),
      tx.coachingType.count({ where: { businessId, id: { in: set.flatMap(rate => rate.coachingTypeId ?? []) } } }),
    ]);
    if (classes + coaching !== set.length) throw new HttpError(404, 'One of those classes or sessions was not found. Reload the page.');
    if (!changesTo('These prices and pay', { rates: ratesJson(member.coachRates) }, { rates: set }, was).rates) return;
    await tx.coachRate.deleteMany({ where: { memberId, businessId } });
    if (set.length) await tx.coachRate.createMany({ data: set.map(rate => ({ ...rate, memberId, businessId })) });
    await recordAudit(tx, req.auth.user, { businessId, action: 'team.rates', resourceType: 'member', resourceId: memberId, summary: `Changed ${member.user.name}’s own prices and pay` });
  });
  res.json((await membersJson(req, { id: memberId }))[0]);
}));
