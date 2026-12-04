import { Router, type Request, type RequestHandler, type Response } from 'express';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from './db.js';
import { config, production, skipRateLimits } from './config.js';
import { accountKey, PostgresRateLimitStore, sharedRateLimit } from './rate-limit.js';
import { takesCards } from './bookings/online-payment.js';
import { asyncRoute, HttpError } from './http.js';
import type { AdminClub, AdminOverview } from './contract.js';
import { recordAudit } from './audit.js';
import { byOrder, imageFields, imageJson } from './clubs/json.js';
import { notify } from './notify.js';
import { verifyTotp } from './account-security-crypto.js';

// The platform admin console is separate from provider (business) logins.
// Production admits only explicitly configured named operators. A shared
// password remains a non-production compatibility path, and its sessions are
// deliberately excluded from sensitive reads and every enforcement mutation.
export const adminRouter = Router();
const adminCookieOptions = { httpOnly: true, secure: production, sameSite: 'lax' as const, path: '/' };
const adminLimit = sharedRateLimit({
  name: 'admin-login',
  windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: skipRateLimits,
  message: { error: 'Too many attempts. Please try again later.' },
});
/** The limit above is per network address. This one belongs to the operator. */
const operatorLimit = sharedRateLimit({
  name: 'admin-login-operator', windowMs: 60 * 60_000, limit: 20, skipSuccessfulRequests: true, keyGenerator: accountKey,
  message: { error: 'Too many wrong sign-ins for this operator. Please try again in an hour.' },
});
/** A code works once, like the codes of every other account. It stays valid for
 * at most 90 seconds, so remembering it for five minutes is enough. */
const usedCodes = new PostgresRateLimitStore('admin-code-used', prisma, 5 * 60_000);

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
export type AdminOperator = { id: string; name: string; email: string };
export type AdminSessionContext =
  | { mode: 'named'; operator: AdminOperator }
  | { mode: 'legacy'; operator: null };
export type AdminRequest = Request & { admin: AdminSessionContext };

type AdminSessionPayload = {
  v: 1; mode: 'named' | 'legacy'; operatorId?: string; operatorName?: string; operatorEmail?: string;
  credentialVersion: string; expiresAt: number;
};

const DUMMY_BCRYPT_HASH = '$2b$12$iqhVwv9QRpq.hKuJLYeuHOuO5.J3oBTOj5BSn5lUbyZp1KiVkRfsC';
const namedLoginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  password: z.string().min(1).max(200),
  totpCode: z.string().trim().regex(/^\d{6}$/).optional(),
}).strict();
const legacyLoginBody = z.object({ password: z.string().min(1).max(200) }).strict();

function adminAuthMode(): 'named' | 'legacy' | 'disabled' {
  if (config.adminOperators.length && config.adminConfigurationValid
    && (!production || config.adminSessionSecretConfigured)) return 'named';
  if (!production && config.adminPassword) return 'legacy';
  return 'disabled';
}
function credentialVersion(value: string) {
  return createHash('sha256').update(value).digest('base64url');
}
function sign(value: string) {
  return createHmac('sha256', config.adminSessionSecret).update(value).digest('base64url');
}
function issueAdminSession(res: Response, context: AdminSessionContext) {
  const expiresAt = Date.now() + config.adminSessionHours * 3600_000;
  const credentials = context.mode === 'named'
    ? (() => {
      const configured = config.adminOperators.find(operator => operator.id === context.operator.id);
      return `${configured?.passwordHash ?? ''}:${configured?.totpSecret ?? ''}`;
    })()
    : config.adminPassword;
  const payload: AdminSessionPayload = {
    v: 1, mode: context.mode, expiresAt, credentialVersion: credentialVersion(credentials),
    ...(context.mode === 'named' ? {
      operatorId: context.operator.id, operatorName: context.operator.name, operatorEmail: context.operator.email,
    } : {}),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const token = `${encoded}.${sign(encoded)}`;
  res.cookie(config.adminCookie, token, { ...adminCookieOptions, expires: new Date(expiresAt) });
}
function readAdminSession(token: unknown): AdminSessionContext | null {
  if (typeof token !== 'string') return null;
  const [encoded, signature, extra] = token.split('.');
  if (!encoded || !signature || extra || !safeEqual(signature, sign(encoded))) return null;
  let payload: AdminSessionPayload;
  try {
    payload = z.object({
      v: z.literal(1), mode: z.enum(['named', 'legacy']), operatorId: z.string().optional(),
      operatorName: z.string().optional(), operatorEmail: z.string().optional(),
      credentialVersion: z.string().min(1), expiresAt: z.number().finite(),
    }).strict().parse(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')));
  } catch { return null; }
  if (payload.expiresAt <= Date.now()) return null;
  if (payload.mode !== adminAuthMode()) return null;
  if (payload.mode === 'named') {
    if (!payload.operatorId || !payload.operatorName || !payload.operatorEmail) return null;
    const configured = config.adminOperators.find(operator => operator.id === payload.operatorId);
    if (!configured || payload.operatorName !== configured.name || payload.operatorEmail !== configured.email
      || !safeEqual(payload.credentialVersion, credentialVersion(`${configured.passwordHash}:${configured.totpSecret ?? ''}`))) return null;
    return { mode: 'named', operator: { id: configured.id, name: configured.name, email: configured.email } };
  }
  if (production || !config.adminPassword
    || !safeEqual(payload.credentialVersion, credentialVersion(config.adminPassword))) return null;
  return { mode: 'legacy', operator: null };
}
export const requireAdmin: RequestHandler = asyncRoute(async (req, _res, next) => {
  if (adminAuthMode() === 'disabled') throw new HttpError(503, 'Admin console is not configured');
  const session = readAdminSession(req.cookies?.[config.adminCookie]);
  if (!session) throw new HttpError(401, 'Please sign in to the admin console');
  (req as unknown as AdminRequest).admin = session;
  next();
});
export const requireNamedAdmin: RequestHandler = asyncRoute(async (req, _res, next) => {
  if (adminAuthMode() === 'disabled') throw new HttpError(503, 'Admin console is not configured');
  const session = (req as unknown as Partial<AdminRequest>).admin ?? readAdminSession(req.cookies?.[config.adminCookie]);
  if (!session) throw new HttpError(401, 'Please sign in to the admin console');
  if (session.mode !== 'named') {
    throw new HttpError(403, 'A named admin operator is required for this action', { code: 'NAMED_ADMIN_REQUIRED' });
  }
  (req as unknown as AdminRequest).admin = session;
  next();
});
adminRouter.get('/admin/session', asyncRoute(async (req, res) => {
  const mode = adminAuthMode();
  const session = mode === 'disabled' ? null : readAdminSession(req.cookies?.[config.adminCookie]);
  res.json({
    configured: mode !== 'disabled', authMode: mode, authenticated: !!session,
    operator: session?.operator ?? null, sensitiveAccess: session?.mode === 'named',
  });
}));
adminRouter.post('/admin/login', adminLimit, operatorLimit, asyncRoute(async (req, res) => {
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
    issueAdminSession(res, { mode: 'named', operator });
    res.json({ ok: true, authMode: 'named', operator });
    return;
  }
  const { password } = legacyLoginBody.parse(req.body);
  if (!safeEqual(password, config.adminPassword)) throw new HttpError(401, 'Incorrect admin password');
  issueAdminSession(res, { mode: 'legacy', operator: null });
  res.json({ ok: true, authMode: 'legacy', operator: null });
}));
adminRouter.post('/admin/logout', asyncRoute(async (_req, res) => {
  res.clearCookie(config.adminCookie, adminCookieOptions);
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
async function adminClubs(where: Prisma.BusinessWhereInput): Promise<AdminClub[]> {
  const clubs = await prisma.business.findMany({
    where, orderBy: [{ submittedAt: 'asc' }, { createdAt: 'desc' }], take: 200,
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
adminRouter.get('/admin/clubs', requireAdmin, asyncRoute(async (req, res) => {
  const { status } = z.object({ status: clubStatus.optional() }).parse(req.query);
  res.json(await adminClubs(status ? { status } : {}));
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
