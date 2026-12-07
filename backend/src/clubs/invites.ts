import { Router, type RequestHandler } from 'express';
import type { ClubInvite, ClubMember, Prisma } from '@prisma/client';
import { z } from 'zod';
import { ALL_PERMISSIONS, requirePermission, type TeamRequest } from '../access.js';
import { recordAudit } from '../audit.js';
import { meJson, optionalAuth } from '../auth.js';
import type { Invite, InvitePreview } from '../contract.js';
import { prisma, retryingTransaction } from '../db.js';
import { asyncRoute, HttpError, requireRecentAuth, type AuthRequest } from '../http.js';
import { emailClubInvitation, invitationCreateLimit, invitationPersonLimit } from '../invitation-mail.js';
import { clubInvitationUrl, invitationTokenDigest, newClubInvitationToken } from '../invitation-token.js';
import { notify, teamWith } from '../notify.js';
import { assertMayChangeAccess, assertSomeRole, lockTeam, mayInvite, permissionList, roleWords, teamManager } from './team-rules.js';

const LIFETIME_MS = 14 * 24 * 60 * 60_000;
const inviteInput = z.object({
  email: z.string().trim().toLowerCase().max(254).email('Enter an email address such as name@example.com'),
  isCoach: z.boolean(), permissions: z.array(z.enum(ALL_PERMISSIONS)).max(20).transform(permissionList),
}).strict();
const inviteJson = (invite: ClubInvite): Invite => ({
  id: invite.id, email: invite.email, isCoach: invite.isCoach, permissions: permissionList(invite.permissions), expiresAt: invite.expiresAt.toISOString(),
});
const open = { acceptedAt: null, revokedAt: null } satisfies Prisma.ClubInviteWhereInput;

/**
 * An invitation gives what its sender could give when it was sent. When they can
 * no longer give it, because they left or their access shrank, it stops working.
 * The history row written with the invitation says who sent it.
 */
async function senderOf(tx: Prisma.TransactionClient, invite: Pick<ClubInvite, 'id' | 'businessId'>) {
  const sent = await tx.businessAuditEvent.findFirst({ where: { businessId: invite.businessId, action: 'team.invited', resourceType: 'invite', resourceId: invite.id }, select: { actorUserId: true } });
  return sent?.actorUserId ? tx.clubMember.findUnique({ where: { businessId_userId: { businessId: invite.businessId, userId: sent.actorUserId } } }) : null;
}

/** Call under the team lock after `member`'s access changed. Cancels what they
 * invited people to that they could not give now, so the list stays true. */
export async function cancelInvitesBeyond(tx: Prisma.TransactionClient, member: ClubMember, actor: { id: string; name: string }) {
  const sent = await tx.businessAuditEvent.findMany({ where: { businessId: member.businessId, action: 'team.invited', resourceType: 'invite', actorUserId: member.userId }, select: { resourceId: true } });
  const ids = sent.flatMap(row => row.resourceId ?? []);
  if (!ids.length) return;
  const invites = await tx.clubInvite.findMany({ where: { businessId: member.businessId, id: { in: ids }, ...open, expiresAt: { gt: new Date() } } });
  for (const invite of invites.filter(invite => !mayInvite(member, invite))) {
    await tx.clubInvite.update({ where: { id: invite.id }, data: { revokedAt: new Date() } });
    await recordAudit(tx, actor, { businessId: member.businessId, action: 'team.invite-cancelled', resourceType: 'invite', resourceId: invite.id, summary: `Cancelled the invitation for ${invite.email}: whoever sent it can no longer give that access` });
  }
}

/* The club's side */
export const teamInvitesRouter = Router({ mergeParams: true });
teamInvitesRouter.get('/invites', requirePermission('TEAM'), asyncRoute<TeamRequest>(async (req, res) => {
  res.json((await prisma.clubInvite.findMany({ where: { businessId: req.club.id, ...open, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 200 })).map(inviteJson));
}));

teamInvitesRouter.post('/invites', requirePermission('TEAM'), requireRecentAuth, invitationCreateLimit, invitationPersonLimit, asyncRoute<TeamRequest>(async (req, res) => {
  const input = inviteInput.parse(req.body);
  assertSomeRole(input);
  const businessId = req.club.id; const none = { isCoach: false, permissions: [] };
  const { id, token, tokenKeyId } = newClubInvitationToken();
  const { invite, emailed } = await prisma.$transaction(async tx => {
    await lockTeam(tx, businessId);
    const me = await teamManager(tx, req.member.id);
    assertMayChangeAccess(me, none, input);
    const person = await tx.user.findUnique({ where: { email: input.email }, include: { clubMemberships: { where: { businessId, active: true } } } });
    if (person?.clubMemberships.length) throw new HttpError(409, `${person.name} is already on the team. Change what they can do from the list.`);
    // A new invitation replaces the old one, so only the newest link works.
    for (const older of await tx.clubInvite.findMany({ where: { businessId, email: input.email, ...open } })) {
      if (older.expiresAt > new Date()) assertMayChangeAccess(me, older, none);
      await tx.clubInvite.update({ where: { id: older.id }, data: { revokedAt: new Date() } });
    }
    const now = new Date();
    const created = await tx.clubInvite.create({ data: {
      id, businessId, ...input, tokenHash: invitationTokenDigest(token), tokenKeyId, createdAt: now, expiresAt: new Date(now.getTime() + LIFETIME_MS),
    } });
    await recordAudit(tx, req.auth.user, { businessId, action: 'team.invited', resourceType: 'invite', resourceId: id, summary: `Invited ${input.email} as ${roleWords(input)}` });
    // The address only says who they are once their account has proved it.
    if (person?.emailVerifiedAt) {
      await notify(tx, [person.id], {
        type: 'CLUB_STATUS', businessId, title: `${req.club.name} invited you to join its team`, body: `As ${roleWords(input)}.`, href: `/invite/${id}`,
        // The invitation has its own email.
        email: null,
      });
    }
    return { invite: created, emailed: await emailClubInvitation(tx, { invitationId: id, tokenKeyId, businessId, email: input.email, expiresAt: created.expiresAt, invitedBy: req.auth.user.id }) };
  });
  res.status(201).json({ ...inviteJson(invite), link: clubInvitationUrl(token), emailed } satisfies Invite);
}));

teamInvitesRouter.delete('/invites/:id', requirePermission('TEAM'), requireRecentAuth, asyncRoute<TeamRequest>(async (req, res) => {
  const businessId = req.club.id;
  await prisma.$transaction(async tx => {
    await lockTeam(tx, businessId);
    const invite = await tx.clubInvite.findFirst({ where: { id: String(req.params.id), businessId, ...open } });
    if (!invite) throw new HttpError(404, 'That invitation was already used or cancelled');
    assertMayChangeAccess(await teamManager(tx, req.member.id), invite, { isCoach: false, permissions: [] });
    await tx.clubInvite.update({ where: { id: invite.id }, data: { revokedAt: new Date() } });
    await recordAudit(tx, req.auth.user, { businessId, action: 'team.invite-cancelled', resourceType: 'invite', resourceId: invite.id, summary: `Cancelled the invitation for ${invite.email}` });
  });
  res.json({ ok: true });
}));

/* The invited person's side */

/**
 * `:token` is the secret from the link, or the invitation's id from an alert
 * in Courtly. The link is proof by itself that its holder was sent it; the id
 * is not, so that way in needs the invited address to be verified. Accepting
 * always needs the account with the invited address.
 */
async function findInvite(db: Prisma.TransactionClient, token: string, auth: AuthRequest['auth'] | undefined) {
  const include = { business: { select: { id: true, name: true, slug: true } } };
  const byLink = await db.clubInvite.findUnique({ where: { tokenHash: invitationTokenDigest(token) }, include });
  const invite = byLink ?? (auth ? await db.clubInvite.findUnique({ where: { id: token }, include }) : null);
  const missing = () => new HttpError(404, 'We can’t find this invitation. Check that you opened the whole link, or ask the club to send a new one.');
  if (!invite) throw missing();
  if (!byLink) {
    if (auth!.user.email !== invite.email) throw missing();
    if (!auth!.user.emailVerifiedAt) throw new HttpError(403, 'Verify your email address to open this invitation, or use the link the club sent you.', { code: 'EMAIL_VERIFICATION_REQUIRED' });
  }
  if (invite.acceptedAt) throw new HttpError(410, 'This invitation was already used.');
  if (invite.revokedAt) throw new HttpError(410, `${invite.business.name} cancelled or replaced this invitation. Ask the club for a new one.`);
  if (invite.expiresAt <= new Date()) throw new HttpError(410, `This invitation has expired. Ask ${invite.business.name} for a new one.`);
  return invite;
}
const noReferrer: RequestHandler = (_req, res, next) => { res.set('Referrer-Policy', 'no-referrer'); next(); };

/** Readable before signing in, so people know which address to sign up with. */
export const publicInvitesRouter = Router();
publicInvitesRouter.get('/invites/:token', noReferrer, optionalAuth, asyncRoute<AuthRequest>(async (req, res) => {
  const invite = await findInvite(prisma, String(req.params.token), req.auth);
  res.json({ clubName: invite.business.name, email: invite.email, isCoach: invite.isCoach, permissions: permissionList(invite.permissions), expiresAt: invite.expiresAt.toISOString() } satisfies InvitePreview);
}));

export const accountInvitesRouter = Router();
accountInvitesRouter.post('/invites/:token/accept', requireRecentAuth, asyncRoute<AuthRequest>(async (req, res) => {
  const { user } = req.auth;
  await retryingTransaction(async tx => {
    const { business } = await findInvite(tx, String(req.params.token), req.auth);
    await lockTeam(tx, business.id);
    const invite = await findInvite(tx, String(req.params.token), req.auth);
    if (invite.email !== user.email) throw new HttpError(403, `This invitation is for ${invite.email}. Sign in with that email address to accept it, or ask the club to invite ${user.email}.`);
    const sender = await senderOf(tx, invite);
    if (!sender || !mayInvite(sender, invite)) throw new HttpError(410, `This invitation no longer works, because whoever sent it can no longer give this access. Ask ${business.name} for a new one.`);
    const key = { businessId_userId: { businessId: business.id, userId: user.id } };
    const current = await tx.clubMember.findUnique({ where: key });
    const role = { isCoach: invite.isCoach, permissions: permissionList(invite.permissions) };
    // Someone added in the meantime keeps what they have. A former member
    // comes back with only what this invitation says.
    const next = current?.active ? { isCoach: current.isCoach || role.isCoach, permissions: current.isOwner ? current.permissions : permissionList([...current.permissions, ...role.permissions]) } : role;
    const member = await tx.clubMember.upsert({ where: key, create: { businessId: business.id, userId: user.id, ...next }, update: { ...next, active: true } });
    await tx.clubInvite.update({ where: { id: invite.id }, data: { acceptedAt: new Date(), acceptedById: user.id } });
    await recordAudit(tx, user, { businessId: business.id, action: 'team.joined', resourceType: 'member', resourceId: member.id, summary: `${user.name} joined as ${roleWords(role)}` });
    await notify(tx, await teamWith(tx, business.id, 'TEAM', user.id), {
      type: 'CLUB_STATUS', businessId: business.id, title: `${user.name} joined your team`, body: `They accepted your invitation and are now ${roleWords(role)}.`, href: `/manage/${business.slug}/team`,
      email: { key: `team-joined:${invite.id}`, actionLabel: 'See your team' },
    });
  });
  res.json(await meJson(user.id));
}));
