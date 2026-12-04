import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { recordAudit } from '../audit.js';
import { skipRateLimits } from '../config.js';
import { prisma } from '../db.js';
import { asyncRoute, HttpError, type AuthRequest } from '../http.js';
import { sharedRateLimit } from '../rate-limit.js';
import { name } from './input.js';
import { slugFromName, slugTaken } from './slug.js';

/** Enough for a person with several clubs; not enough to fill the database. */
const MAX_UNAPPROVED = 5;
const createLimit = sharedRateLimit({
  name: 'club-create', windowMs: 24 * 60 * 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, skip: skipRateLimits,
  keyGenerator: req => (req as AuthRequest).auth.user.id,
  message: { error: 'You have created several clubs today. Please try again tomorrow.' },
});

export const createClubRouter = Router();
createClubRouter.post('/clubs', createLimit, asyncRoute<AuthRequest>(async (req, res) => {
  const body = z.object({ name: name('your club') }).strict().parse(req.body);
  const { user } = req.auth;
  const base = slugFromName(body.name);
  if (await prisma.clubMember.count({ where: { userId: user.id, isOwner: true, business: { status: { in: ['DRAFT', 'PENDING'] } } } }) >= MAX_UNAPPROVED) {
    throw new HttpError(409, 'You already have several clubs that are not live yet. Finish setting one of them up first.');
  }
  // The first free address. Someone can still take it in between, so the
  // database decides and the next one is tried.
  for (let turn = 1; turn <= 30; turn += 1) {
    const slug = turn === 1 ? base : turn < 20 ? `${base}-${turn}` : `${base}-${randomBytes(3).toString('hex')}`;
    if (await prisma.business.findUnique({ where: { slug }, select: { id: true } })) continue;
    try {
      const club = await prisma.$transaction(async tx => {
        const created = await tx.business.create({ data: { slug, name: body.name, publicEmail: user.emailVerifiedAt ? user.email : '', members: { create: { userId: user.id, isOwner: true } } } });
        await recordAudit(tx, user, { businessId: created.id, action: 'club.created', resourceType: 'club', resourceId: created.id, summary: `Created ${created.name}` });
        return created;
      });
      res.status(201).json({ slug: club.slug });
      return;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
  }
  throw slugTaken();
}));
