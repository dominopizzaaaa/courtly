import { Router } from 'express';
import type { CoachRequest as CoachRequestRow, Prisma } from '@prisma/client';
import { z } from 'zod';
import { requireLiveClub, requirePermission, type ClubRequest, type TeamRequest } from '../access.js';
import { recordAudit } from '../audit.js';
import type { CoachRequest, CoachRequestInput, MyCoachRequest } from '../contract.js';
import { prisma, retryingTransaction } from '../db.js';
import { asyncRoute, HttpError, requireRecentAuth } from '../http.js';
import { notify, teamWith } from '../notify.js';
import { personRateLimit } from '../rate-limit.js';
import { text } from './input.js';
import { assertMayChangeAccess, lockTeam, teamManager } from './team-rules.js';

/**
 * A player asking to coach at a club (owner decision, 2026-12-08). The club stays
 * in charge: nobody becomes a coach until someone with TEAM accepts, exactly as if
 * they had been invited as a coach. Inviting by email still works alongside.
 */
const ASK_AGAIN_AFTER_MS = 30 * 24 * 60 * 60_000;
const input = z.object({ message: text(500) }).strict() satisfies z.ZodType<CoachRequestInput, unknown>;
const askAgainFrom = (row: CoachRequestRow) =>
  (row.status === 'DECLINED' && row.answeredAt ? new Date(row.answeredAt.getTime() + ASK_AGAIN_AFTER_MS) : null);
const mine = (row: CoachRequestRow): MyCoachRequest => {
  const again = askAgainFrom(row);
  return { id: row.id, status: row.status, createdAt: row.createdAt.toISOString(), answeredAt: row.answeredAt?.toISOString() ?? null, askAgainFrom: again && again > new Date() ? again.toISOString() : null };
};
const latest = (db: Prisma.TransactionClient, businessId: string, userId: string) =>
  db.coachRequest.findFirst({ where: { businessId, userId }, orderBy: { createdAt: 'desc' } });
const dayWords = (date: Date) => date.toLocaleDateString('en-SG', { day: 'numeric', month: 'long', timeZone: 'Asia/Singapore' });

const askLimit = personRateLimit({ name: 'coach-request-person', windowMs: 60 * 60_000, limit: 10, message: { error: 'You have asked many clubs recently. Please try again in an hour.' } });
const answerLimit = personRateLimit({ name: 'coach-request-answer', windowMs: 60 * 60_000, limit: 100, message: { error: 'You have answered many requests recently. Please try again in an hour.' } });

/* The asker's side, under /api. */
export const accountCoachRequestsRouter = Router();
accountCoachRequestsRouter.get('/clubs/:slug/coach-request', requireLiveClub, asyncRoute<ClubRequest>(async (req, res) => {
  const row = await latest(prisma, req.club.id, req.auth.user.id);
  res.json(row ? mine(row) : null);
}));

accountCoachRequestsRouter.post('/clubs/:slug/coach-request', requireLiveClub, askLimit, asyncRoute<ClubRequest>(async (req, res) => {
  const { message } = input.parse(req.body);
  const { user } = req.auth; const club = req.club;
  // The club reads this address to decide; it has to be one this person proved.
  if (!user.emailVerifiedAt) throw new HttpError(403, 'Confirm your email address first, so the club knows how to reach you.', { code: 'EMAIL_VERIFICATION_REQUIRED' });
  const row = await retryingTransaction(async tx => {
    await lockTeam(tx, club.id);
    const member = await tx.clubMember.findUnique({ where: { businessId_userId: { businessId: club.id, userId: user.id } } });
    if (member?.active && member.isCoach) throw new HttpError(409, `You already coach at ${club.name}.`);
    if (member?.active) throw new HttpError(409, `You’re already on ${club.name}’s team. Ask whoever manages it to make you a coach too.`);
    const before = await latest(tx, club.id, user.id);
    if (before?.status === 'PENDING') throw new HttpError(409, `You already asked ${club.name}. They’ll let you know.`);
    const again = before && askAgainFrom(before);
    if (again && again > new Date()) throw new HttpError(409, `${club.name} said no on ${dayWords(before!.answeredAt!)}. You can ask again from ${dayWords(again)}.`);
    const created = await tx.coachRequest.create({ data: { businessId: club.id, userId: user.id, message } });
    await recordAudit(tx, user, { businessId: club.id, action: 'team.coach-asked', resourceType: 'coach-request', resourceId: created.id, summary: `${user.name} asked to coach here` });
    await notify(tx, await teamWith(tx, club.id, 'TEAM', user.id), {
      type: 'CLUB_STATUS', businessId: club.id, title: `${user.name} asked to coach at ${club.name}`,
      body: message ? `“${message}”` : 'Accept to add them as a coach, or decline.', href: `/manage/${club.slug}/team`,
      email: { key: `coach-request:${created.id}`, actionLabel: 'Answer', actionNeeded: true },
    });
    return created;
  });
  res.status(201).json(mine(row));
}));

accountCoachRequestsRouter.delete('/clubs/:slug/coach-request', requireLiveClub, asyncRoute<ClubRequest>(async (req, res) => {
  const { user } = req.auth; const club = req.club;
  const row = await retryingTransaction(async tx => {
    await lockTeam(tx, club.id);
    const waiting = await tx.coachRequest.findFirst({ where: { businessId: club.id, userId: user.id, status: 'PENDING' } });
    if (!waiting) throw new HttpError(404, 'There is no request waiting to take back.');
    const updated = await tx.coachRequest.update({ where: { id: waiting.id }, data: { status: 'WITHDRAWN', answeredAt: new Date() } });
    await recordAudit(tx, user, { businessId: club.id, action: 'team.coach-withdrawn', resourceType: 'coach-request', resourceId: waiting.id, summary: `${user.name} took back their request to coach here` });
    return updated;
  });
  res.json(mine(row));
}));

/* The club's side, under /api/clubs/:slug/manage. */
export const teamCoachRequestsRouter = Router({ mergeParams: true });
teamCoachRequestsRouter.get('/coach-requests', requirePermission('TEAM'), asyncRoute<TeamRequest>(async (req, res) => {
  const rows = await prisma.coachRequest.findMany({
    where: { businessId: req.club.id, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 200,
    include: { user: { select: { name: true, email: true, emailVerifiedAt: true } } },
  });
  res.json(rows.map(row => ({
    id: row.id, name: row.user.name, email: row.user.email, emailVerified: row.user.emailVerifiedAt !== null, message: row.message, createdAt: row.createdAt.toISOString(),
  }) satisfies CoachRequest));
}));

async function answer(req: TeamRequest, accept: boolean) {
  const businessId = req.club.id; const club = req.club;
  await retryingTransaction(async tx => {
    await lockTeam(tx, businessId);
    const me = await teamManager(tx, req.member.id);
    const row = await tx.coachRequest.findFirst({ where: { id: String(req.params.id), businessId }, include: { user: { select: { id: true, name: true } } } });
    if (!row) throw new HttpError(404, 'Request not found');
    if (row.status !== 'PENDING') throw new HttpError(409, row.status === 'WITHDRAWN' ? `${row.user.name} took this request back.` : 'Someone already answered this request.');
    const answered = { answeredAt: new Date(), answeredById: req.auth.user.id };
    if (!accept) {
      await tx.coachRequest.update({ where: { id: row.id }, data: { status: 'DECLINED', ...answered } });
      await recordAudit(tx, req.auth.user, { businessId, action: 'team.coach-declined', resourceType: 'coach-request', resourceId: row.id, summary: `Declined ${row.user.name}’s request to coach here` });
      await notify(tx, [row.user.id], {
        type: 'CLUB_STATUS', businessId, title: `${club.name} isn’t taking you on as a coach`, body: 'You can still book and play there as before.', href: `/c/${club.slug}`,
        email: { key: `coach-request-declined:${row.id}`, actionLabel: 'See the club' },
      });
      return;
    }
    const key = { businessId_userId: { businessId, userId: row.user.id } };
    const current = await tx.clubMember.findUnique({ where: key });
    // Accepting gives exactly what an invitation as a coach gives, through the same rule.
    const before = current?.active ? { isCoach: current.isCoach, permissions: current.permissions } : { isCoach: false, permissions: [] };
    const after = { isCoach: true, permissions: before.permissions };
    assertMayChangeAccess(me, before, after);
    const member = await tx.clubMember.upsert({ where: key, create: { businessId, userId: row.user.id, isCoach: true }, update: current?.active ? { isCoach: true } : { isCoach: true, permissions: [], active: true } });
    await tx.coachRequest.update({ where: { id: row.id }, data: { status: 'ACCEPTED', ...answered } });
    await recordAudit(tx, req.auth.user, { businessId, action: 'team.joined', resourceType: 'member', resourceId: member.id, summary: `${row.user.name} joined as a coach, at their request` });
    await notify(tx, [row.user.id], {
      type: 'CLUB_STATUS', businessId, title: `You’re now a coach at ${club.name}`,
      body: 'Add a photo and a few words to your coach card, so players can choose you.', href: `/manage/${club.slug}/my-coach-page`,
      email: { key: `coach-request-accepted:${row.id}`, actionLabel: 'Open your coach card' },
    });
  });
}

teamCoachRequestsRouter.post('/coach-requests/:id/accept', requirePermission('TEAM'), requireRecentAuth, answerLimit, asyncRoute<TeamRequest>(async (req, res) => {
  await answer(req, true);
  res.json({ ok: true });
}));
teamCoachRequestsRouter.post('/coach-requests/:id/decline', requirePermission('TEAM'), requireRecentAuth, answerLimit, asyncRoute<TeamRequest>(async (req, res) => {
  await answer(req, false);
  res.json({ ok: true });
}));
