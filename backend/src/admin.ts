import { Router, type Request, type RequestHandler } from 'express';
import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './db.js';
import { adminAuthMode, endAdminSession, issueAdminSession, readAdminSession, safeEqual, type AdminSessionContext } from './admin-session.js';
import { config, skipRateLimits } from './config.js';
import { accountAddressKey, accountKey, PostgresRateLimitStore, sharedRateLimit } from './rate-limit.js';
import { takesCards } from './bookings/online-payment.js';
import { asyncRoute, HttpError } from './http.js';
import type { AdminClub, AdminClubsPageSize, AdminOverview } from './contract.js';
import { recordAudit } from './audit.js';
import { byOrder, imageFields, imageJson } from './clubs/json.js';
import { stillNeeded } from './clubs/settings.js';
import { notify } from './notify.js';
import { verifyTotp } from './account-security-crypto.js';

// The platform admin console is separate from provider (business) logins.
// Production admits only explicitly configured named operators. A shared
// password remains a non-production compatibility path, and its sessions are
// deliberately excluded from sensitive reads and every enforcement mutation.
export const adminRouter = Router();
const adminLimit = sharedRateLimit({
  name: 'admin-login',
  windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: skipRateLimits,
  message: { error: 'Too many attempts. Please try again later.' },
});
/** The limit above is per network address. These belong to the operator: ten
 * from one address, so a stranger who learned the address cannot lock them out
 * from one place, and twenty in all. The way back for a locked-out operator is
 * an hour's wait, or deleting the "admin-login-operator" counters (README). */
const operatorAddressLimit = sharedRateLimit({
  name: 'admin-login-operator-address', windowMs: 60 * 60_000, limit: 10, skipSuccessfulRequests: true, keyGenerator: accountAddressKey,
  message: { error: 'Too many wrong sign-ins for this operator from here. Please try again in an hour.' },
});
const operatorLimit = sharedRateLimit({
  name: 'admin-login-operator', windowMs: 60 * 60_000, limit: 20, skipSuccessfulRequests: true, keyGenerator: accountKey,
  message: { error: 'Too many wrong sign-ins for this operator. Please try again in an hour.' },
});
/** A code works once, like the codes of every other account. It stays valid for
 * at most 90 seconds, so remembering it for five minutes is enough. */
const usedCodes = new PostgresRateLimitStore('admin-code-used', prisma, 5 * 60_000);

export type AdminRequest = Request & { admin: AdminSessionContext };

const DUMMY_BCRYPT_HASH = '$2b$12$iqhVwv9QRpq.hKuJLYeuHOuO5.J3oBTOj5BSn5lUbyZp1KiVkRfsC';
const namedLoginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(1).max(200),
  totpCode: z.string().trim().regex(/^\d{6}$/).optional(),
}).strict();
const legacyLoginBody = z.object({ password: z.string().min(1).max(200) }).strict();

export const requireAdmin: RequestHandler = asyncRoute(async (req, _res, next) => {
  if (adminAuthMode() === 'disabled') throw new HttpError(503, 'Admin console is not configured');
  const session = await readAdminSession(req);
  if (!session) throw new HttpError(401, 'Please sign in to the admin console');
  (req as unknown as AdminRequest).admin = session;
  next();
});
export const requireNamedAdmin: RequestHandler = asyncRoute(async (req, _res, next) => {
  if (adminAuthMode() === 'disabled') throw new HttpError(503, 'Admin console is not configured');
  const session = (req as unknown as Partial<AdminRequest>).admin ?? await readAdminSession(req);
  if (!session) throw new HttpError(401, 'Please sign in to the admin console');
  if (session.mode !== 'named') {
    throw new HttpError(403, 'A named admin operator is required for this action', { code: 'NAMED_ADMIN_REQUIRED' });
  }
  (req as unknown as AdminRequest).admin = session;
  next();
});
adminRouter.get('/admin/session', asyncRoute(async (req, res) => {
  const mode = adminAuthMode();
  const session = mode === 'disabled' ? null : await readAdminSession(req);
  res.json({
    configured: mode !== 'disabled', authMode: mode, authenticated: !!session,
    operator: session?.operator ?? null, sensitiveAccess: session?.mode === 'named',
  });
}));
adminRouter.post('/admin/login', adminLimit, operatorAddressLimit, operatorLimit, asyncRoute(async (req, res) => {
  const mode = adminAuthMode();
  if (mode === 'disabled') throw new HttpError(503, 'Admin console is not configured');
  if (mode === 'named') {
    const { email, password, totpCode } = namedLoginBody.parse(req.body);
    const configured = config.adminOperators.find(operator => operator.email === email);
    const matches = await bcrypt.compare(password, configured?.passwordHash ?? DUMMY_BCRYPT_HASH);
    const step = configured?.totpSecret && totpCode ? verifyTotp(configured.totpSecret, totpCode) : null;
    if (!configured || !matches || (configured.totpSecret && step === null)) throw new HttpError(401, 'Incorrect admin credentials');
    if (step !== null && (await usedCodes.increment(`${configured.id}:${step}`)).totalHits > 1) {
      throw new HttpError(401, 'That code was already used. Wait for the next one.');
    }
    const operator = { id: configured.id, name: configured.name, email: configured.email };
    await issueAdminSession(req, res, { mode: 'named', operator });
    res.json({ ok: true, authMode: 'named', operator });
    return;
  }
  const { password } = legacyLoginBody.parse(req.body);
  if (!safeEqual(password, config.adminPassword)) throw new HttpError(401, 'Incorrect admin password');
  await issueAdminSession(req, res, { mode: 'legacy', operator: null });
  res.json({ ok: true, authMode: 'legacy', operator: null });
}));
adminRouter.post('/admin/logout', asyncRoute(async (req, res) => {
  await endAdminSession(req, res);
  res.json({ ok: true });
}));

adminRouter.get('/admin/overview', requireAdmin, asyncRoute(async (_req, res) => {
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const monthAgo = new Date(Date.now() - 30 * 86_400_000);
  const [byStatus, people, bookingsThisWeek, paidOrdersThisMonth] = await Promise.all([
    prisma.business.groupBy({ by: ['status'], _count: true }), prisma.user.count(),
    prisma.booking.count({ where: { createdAt: { gte: weekAgo }, kind: { not: 'BLOCK' } } }),
    prisma.order.count({ where: { paidAt: { gte: monthAgo } } }),
  ]);
  const clubs: AdminOverview['clubs'] = { DRAFT: 0, PENDING: 0, LIVE: 0, SUSPENDED: 0 };
  for (const row of byStatus) clubs[row.status] = row._count;
  res.json({ clubs, people, bookingsThisWeek, paidOrdersThisMonth } satisfies AdminOverview);
}));

async function adminClub(slug: string): Promise<AdminClub> {
  const [club] = await adminClubs({ slug });
  if (!club) throw new HttpError(404, 'Club not found');
  return club;
}
/** Clubs waiting come oldest first, as a queue; the others newest first. */
const CLUBS_A_PAGE: AdminClubsPageSize = 200;
async function adminClubs(where: Prisma.BusinessWhereInput, after?: string): Promise<AdminClub[]> {
  const clubs = await prisma.business.findMany({
    where, take: CLUBS_A_PAGE, ...(after ? { cursor: { slug: after }, skip: 1 } : {}),
    orderBy: where.status === 'PENDING' ? [{ submittedAt: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }],
    include: {
      members: { where: { isOwner: true }, include: { user: { select: { name: true, email: true } } } },
      outlets: { where: { active: true }, select: { name: true, address: true }, orderBy: byOrder },
      images: { select: imageFields, orderBy: byOrder },
      _count: { select: { outlets: { where: { active: true } }, tables: { where: { active: true } }, players: true, bookings: true } },
    },
  });
  return clubs.map(club => ({
    slug: club.slug, name: club.name, status: club.status, statusNote: club.statusNote,
    ownerName: club.members[0]?.user.name ?? '', ownerEmail: club.members[0]?.user.email ?? '',
    legalName: club.legalName, registrationNumber: club.registrationNumber,
    submittedAt: club.submittedAt?.toISOString() ?? null, createdAt: club.createdAt.toISOString(), counts: club._count,
    page: {
      tagline: club.tagline, description: club.description, contact: [club.whatsapp && `WhatsApp +${club.whatsapp}`, club.publicPhone, club.publicEmail, club.websiteUrl].filter(Boolean),
      addresses: club.outlets.map(outlet => `${outlet.name}: ${outlet.address}`), pictures: club.images.map(imageJson).map(({ url, alt }) => ({ url, alt })),
    },
  }));
}
const clubStatus = z.enum(['DRAFT', 'PENDING', 'LIVE', 'SUSPENDED']);
/** `q` finds a club by its name, address or owner's email. A full page means
 * there may be more: ask again with `after`, the last club's slug. */
adminRouter.get('/admin/clubs', requireAdmin, asyncRoute(async (req, res) => {
  const { status, q, after } = z.object({ status: clubStatus.optional(), q: z.string().trim().max(120).optional(), after: z.string().trim().max(80).optional() }).parse(req.query);
  const search: Prisma.BusinessWhereInput = q ? { OR: [
    { name: { contains: q, mode: 'insensitive' } }, { slug: { contains: q.toLowerCase() } },
    { members: { some: { isOwner: true, user: { email: { contains: q.toLowerCase() } } } } },
  ] } : {};
  if (after && !await prisma.business.findUnique({ where: { slug: after }, select: { id: true } })) throw new HttpError(404, 'Club not found');
  res.json(await adminClubs({ ...(status ? { status } : {}), ...search }, after || undefined));
}));

/** Said when a club goes live, because a new player would otherwise be stuck. */
const PAY_AT_CLUB = ' Online payment isn’t on yet, so new players can’t book by themselves until you sell them credits or a membership. You can turn it on under Online payment.';
/** Clubs reach players and money only through one of these decisions. */
const decisions = {
  approve: { from: ['PENDING', 'SUSPENDED'], to: 'LIVE', title: 'Your club is live', body: (name: string, note: string) => note || `${name} is approved. Players can now find it.` },
  'send-back': { from: ['PENDING'], to: 'DRAFT', title: 'Your club needs a change before it can go live', body: (_name: string, note: string) => note },
  suspend: { from: ['LIVE'], to: 'SUSPENDED', title: 'Your club is hidden for now', body: (_name: string, note: string) => note },
} as const;
for (const [action, decision] of Object.entries(decisions)) {
  adminRouter.post(`/admin/clubs/:slug/${action}`, requireAdmin, requireNamedAdmin, asyncRoute(async (req, res) => {
    const slug = String(req.params.slug);
    const { note } = z.object({ note: z.string().trim().max(1000).default('') }).strict().parse(req.body);
    if (action !== 'approve' && !note) throw new HttpError(400, 'Tell the club what to change');
    await prisma.$transaction(async tx => {
      const club = await tx.business.findUnique({ where: { slug }, include: { members: { where: { isOwner: true } } } });
      if (!club) throw new HttpError(404, 'Club not found');
      // Its team can still change it while it waits, so what was ready when it
      // was submitted may not be now.
      if (decision.to === 'LIVE') {
        await tx.$queryRaw`SELECT id FROM "Business" WHERE id = ${club.id} FOR NO KEY UPDATE`;
        const missing = await stillNeeded(club.id, tx);
        if (missing) throw new HttpError(409, `${club.name} can’t go live yet, because it no longer has everything it needs: ${missing}. Send it back with a note, or wait for its team.`);
      }
      const changed = await tx.business.updateMany({
        where: { id: club.id, status: { in: [...decision.from] } },
        data: { status: decision.to, statusNote: note, ...(decision.to === 'LIVE' ? { approvedAt: new Date() } : {}) },
      });
      if (!changed.count) throw new HttpError(409, `This club is ${club.status.toLowerCase()}, so it cannot be changed this way.`);
      const operator = (req as unknown as AdminRequest).admin.operator;
      await recordAudit(tx, operator ? { id: `operator:${operator.id}`, name: 'Courtly' } : null, {
        businessId: club.id, action: `club.${action}`, resourceType: 'club', resourceId: club.id, summary: decision.title,
      });
      await notify(tx, club.members.map(member => member.userId), {
        type: 'CLUB_STATUS', businessId: club.id, title: decision.title, body: `${decision.body(club.name, note)}${decision.to !== 'LIVE' || await takesCards(tx, { ...club, status: 'LIVE' }, 1000) ? '' : PAY_AT_CLUB}`, href: `/manage/${club.slug}`,
        email: { key: `club-status:${club.id}:${Date.now()}`, essential: true, actionLabel: 'Open your club' },
      });
    });
    res.json(await adminClub(slug));
  }));
}
