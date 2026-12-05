import { Router, type Request, type RequestHandler, type Response } from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma, serializableTransaction } from './db.js';
import { config, production, skipRateLimits } from './config.js';
import type { Me } from './contract.js';
import { accountAddressKey, accountKey, personRateLimit, PostgresRateLimitStore, sharedRateLimit } from './rate-limit.js';
import { asyncRoute, HttpError, signedOut, type AuthRequest } from './http.js';
import { effectivePermissions } from './access.js';
import { clubImageUrl } from './images.js';
import { CURRENT_LEGAL_POLICY_SET_HASH, CURRENT_PRIVACY_NOTICE_VERSION, CURRENT_TERMS_VERSION } from './legal-policy.js';
import { assertLegalAcceptanceEnabled } from './legal-policy-gate.js';
import {
  activeEmailVerificationToken, configuredEmailVerificationKeyring, deriveEmailVerificationToken, emailVerificationTokenDigest,
} from './email-verification-token.js';
import { enqueueEmailVerificationSecurityEmail } from './outbound-events.js';
import { newPassword } from './password.js';
import { phoneNumber } from './person-input.js';
import { lockAccountSecurity } from './account-security-policy.js';
import { createMfaLoginChallenge, consumeMfaLoginChallenge } from './account-security.js';

const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const cookieOptions = { httpOnly: true, secure: production, sameSite: 'lax' as const, path: '/' };
const dummyPasswordHash = '$2b$12$QrsSSNoV/kdmGVRTVVmoIOKhMlSeSPFjGtV8.iKB7MHYFUPprZWyK';
const EMAIL_VERIFICATION_LIFETIME_MS = 24 * 60 * 60_000;

/** What a password check read before it compared, so it can be checked again
 * under the account's lock. Comparing takes long enough for a reset or an email
 * change to finish meanwhile, and that one signed every device out. */
export type CheckedCredentials = { passwordHash: string; email: string };
export async function assertCredentialsUnchanged(tx: Prisma.TransactionClient, userId: string, checked: CheckedCredentials | undefined) {
  if (!checked) return;
  const now = await tx.user.findUnique({ where: { id: userId }, select: { passwordHash: true, email: true } });
  if (now?.passwordHash !== checked.passwordHash || now.email !== checked.email) throw new HttpError(401, 'Email or password is incorrect');
}

export async function issueSession(
  userId: string, res: Response, previousToken?: string,
  options: { recentAuthAt?: Date | null; userAgent?: string | null; mfaEnabledAt?: Date | null; checked?: CheckedCredentials } = {},
) {
  const now = new Date();
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(now.getTime() + config.sessionDays * 86_400_000);
  await prisma.$transaction(async tx => {
    await lockAccountSecurity(tx, userId);
    await assertCredentialsUnchanged(tx, userId, options.checked);
    const credential = await tx.accountMfaCredential.findUnique({ where: { userId }, select: { enabledAt: true } });
    // A password checked before MFA was enabled must not create a new session
    // after activation has revoked the old password-only sessions.
    if ((credential?.enabledAt?.getTime() ?? null) !== (options.mfaEnabledAt?.getTime() ?? null)) throw signedOut();
    if (previousToken) await tx.authSession.deleteMany({ where: { id: digest(previousToken) } });
    await tx.authSession.deleteMany({ where: { OR: [
      { expiresAt: { lt: now } }, { lastSeenAt: { lt: new Date(now.getTime() - config.sessionIdleMinutes * 60_000) } },
    ] } });
    await tx.authSession.create({ data: {
      id: digest(token), userId, expiresAt, lastSeenAt: now,
      recentAuthAt: options.recentAuthAt ?? null, userAgent: options.userAgent?.slice(0, 500) ?? null,
    } });
  });
  res.cookie(config.sessionCookie, token, { ...cookieOptions, expires: expiresAt });
}

async function readSession(req: AuthRequest) {
  const token = req.cookies?.[config.sessionCookie];
  if (typeof token !== 'string') return null;
  const found = await prisma.authSession.findUnique({ where: { id: digest(token) }, include: { user: true } });
  if (!found) return null;
  const now = new Date();
  if (found.expiresAt < now || found.lastSeenAt.getTime() + config.sessionIdleMinutes * 60_000 < now.getTime()) {
    await prisma.authSession.deleteMany({ where: { id: found.id } });
    return null;
  }
  // At most one write a minute, so reads stay reads.
  if (now.getTime() - found.lastSeenAt.getTime() >= 60_000) {
    await prisma.authSession.updateMany({ where: { id: found.id }, data: { lastSeenAt: now } });
  }
  const { user, ...session } = found;
  return { user, session };
}

export const requireAuth: RequestHandler = asyncRoute(async (req, _res, next) => {
  if (!req.auth) {
    const auth = await readSession(req);
    if (!auth) throw signedOut();
    req.auth = auth;
  }
  next();
});

/** For public pages that show a little more to someone signed in. `req.auth`
 * may be undefined afterwards. */
export const optionalAuth: RequestHandler = asyncRoute(async (req, _res, next) => {
  const auth = req.auth ?? await readSession(req);
  if (auth) req.auth = auth;
  next();
});

export async function meJson(userId: string): Promise<Me> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: {
    clubMemberships: {
      where: { active: true }, orderBy: [{ isOwner: 'desc' }, { createdAt: 'asc' }],
      include: { business: { include: { images: { where: { kind: 'LOGO' }, select: { id: true } } } } },
    },
    _count: { select: { notifications: { where: { readAt: null } } } },
  } });
  return {
    user: { id: user.id, name: user.name, email: user.email, phone: user.phone, emailVerified: Boolean(user.emailVerifiedAt) },
    clubs: user.clubMemberships.map(member => ({
      slug: member.business.slug, name: member.business.name, status: member.business.status,
      logoUrl: clubImageUrl(member.business.images[0]?.id), memberId: member.id,
      isOwner: member.isOwner, isCoach: member.isCoach, permissions: effectivePermissions(member),
    })),
    unreadNotifications: user._count.notifications,
  };
}

export const authRouter = Router();
const registrationLimit = sharedRateLimit({
  name: 'auth-register',
  windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: skipRateLimits,
  message: { error: 'Too many attempts. Please try again later.' },
});
const loginLimit = sharedRateLimit({
  name: 'auth-login',
  windowMs: 15 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: skipRateLimits,
  // Only failed credentials should spend the brute-force budget. Successful
  // sign-ins are ordinary use and must not lock out a shared office or test
  // runner that legitimately signs several accounts in from one address.
  skipSuccessfulRequests: true,
  message: { error: 'Too many attempts. Please try again later.' },
});
// The limit above is per network address, and an attacker can have thousands.
// The next two belong to the account. Wrong passwords for it from one address
// stop at ten, so one stranger cannot use up the account's own fifty, which stop
// guessing from many addresses. A password reset proves the mailbox and clears
// both (forgetWrongPasswords), so the way back the message offers is real.
const LOGIN_WINDOW_MS = 60 * 60_000;
const accountAddressLoginLimit = sharedRateLimit({
  name: 'auth-login-account-address',
  windowMs: LOGIN_WINDOW_MS, limit: 10, skipSuccessfulRequests: true,
  keyGenerator: accountAddressKey,
  message: { error: 'Too many wrong passwords for this account from here. Please try again in an hour, or reset your password.' },
});
const accountLoginLimit = sharedRateLimit({
  name: 'auth-login-account',
  windowMs: LOGIN_WINDOW_MS, limit: 50, skipSuccessfulRequests: true,
  keyGenerator: accountKey,
  message: { error: 'Too many wrong passwords for this account. Please try again in an hour, or reset your password.' },
});
/** After a password reset: the wrong passwords counted against the account,
 * and against it from the address the reset came from. */
export async function forgetWrongPasswords(req: Request, email: string) {
  const asked = { ip: req.ip, body: { email } } as Request;
  await Promise.all([
    new PostgresRateLimitStore('auth-login-account', prisma, LOGIN_WINDOW_MS).resetKey(accountKey(asked)),
    new PostgresRateLimitStore('auth-login-account-address', prisma, LOGIN_WINDOW_MS).resetKey(accountAddressKey(asked)),
  ]);
}
const emailVerificationLimit = personRateLimit({
  name: 'auth-verification-resend', windowMs: 60 * 60_000, limit: 5,
  message: { error: 'Too many verification emails requested. Please try again later.' },
});
const emailVerificationAttemptLimit = sharedRateLimit({
  name: 'auth-verification-attempt',
  windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: skipRateLimits,
  message: { error: 'Too many verification attempts. Please try again later.' },
});
const credentials = z.object({
  email: z.string().trim().max(254).email().transform(value => value.toLowerCase()),
  // No account has such a password, so it is simply a wrong one.
  password: z.string().refine(value => value.length >= 8, 'Email or password is incorrect').max(72, 'Email or password is incorrect').refine(value => Buffer.byteLength(value, 'utf8') <= 72, 'Email or password is incorrect'),
}).strict();
const personName = z.string().trim().min(2, 'Enter your name').max(120);
const registration = z.object({
  name: personName,
  email: z.string().trim().max(254).email().transform(value => value.toLowerCase()),
  phone: phoneNumber,
  password: newPassword,
  accepted: z.literal(true, 'Tick the box to confirm your age and agree to the Terms'),
  termsVersion: z.string().trim().min(1).max(120),
  privacyPolicyVersion: z.string().trim().min(1).max(120),
  policySetHash: z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/),
}).strict();

function assertCurrentSignupDocuments(input: {
  termsVersion: string; privacyPolicyVersion: string; policySetHash: string;
}) {
  assertLegalAcceptanceEnabled();
  if (input.termsVersion !== CURRENT_TERMS_VERSION
    || input.privacyPolicyVersion !== CURRENT_PRIVACY_NOTICE_VERSION
    || input.policySetHash !== CURRENT_LEGAL_POLICY_SET_HASH) {
    throw new HttpError(409, "Courtly's legal documents changed. Review the current versions and try again.", {
      code: 'LEGAL_DOCUMENTS_CHANGED',
      termsVersion: CURRENT_TERMS_VERSION,
      privacyPolicyVersion: CURRENT_PRIVACY_NOTICE_VERSION,
      policySetHash: CURRENT_LEGAL_POLICY_SET_HASH,
    });
  }
}

export function assertSignupEmailVerificationAvailable(
  isProduction = production,
  emailEnabled = config.email.enabled,
  keyring = configuredEmailVerificationKeyring(),
  required = config.signupRequiresEmailVerification,
) {
  // The keyring is still needed: every account gets a claim it can verify later.
  if (!required && keyring.enabled && keyring.keys.has(keyring.activeKeyId)) return;
  if (!isProduction || (emailEnabled && keyring.enabled && keyring.keys.has(keyring.activeKeyId))) return;
  throw new HttpError(503, 'Account registration is temporarily unavailable because email verification is not configured.', {
    code: 'SIGNUP_EMAIL_VERIFICATION_UNAVAILABLE',
  });
}

async function createEmailVerification(
  tx: Prisma.TransactionClient,
  user: { id: string; email: string; name: string },
  issuedAt: Date,
) {
  const claimId = randomUUID();
  const expiresAt = new Date(issuedAt.getTime() + EMAIL_VERIFICATION_LIFETIME_MS);
  const { keyId: tokenKeyId, token } = activeEmailVerificationToken(claimId);
  const claim = await tx.emailVerificationClaim.create({ data: {
    id: claimId, userId: user.id, email: user.email,
    tokenHash: emailVerificationTokenDigest(token), tokenKeyId, expiresAt,
  } });
  const delivery = await enqueueEmailVerificationSecurityEmail(tx, {
    claimId: claim.id, tokenKeyId, recipientEmail: user.email, recipientName: user.name,
    recipientUserId: user.id, expiresAt,
  });
  if (config.email.enabled && (!delivery || typeof delivery !== 'object'
    || !('status' in delivery) || String(delivery.status) !== 'QUEUED')) {
    throw new HttpError(503, 'Verification email cannot be queued for this address', {
      code: 'EMAIL_VERIFICATION_UNAVAILABLE',
    });
  }
  return { claim, delivery };
}
authRouter.post('/register', registrationLimit, asyncRoute(async (req, res) => {
  const body = registration.parse(req.body);
  assertCurrentSignupDocuments(body);
  assertSignupEmailVerificationAvailable();
  const passwordHash = await bcrypt.hash(body.password, 12);
  const user = await serializableTransaction(async tx => {
    if (await tx.user.findUnique({ where: { email: body.email }, select: { id: true } })) {
      throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
    }
    const acceptedAt = new Date();
    const created = await tx.user.create({ data: {
      name: body.name, email: body.email, phone: body.phone, passwordHash, ageConfirmedAt: acceptedAt,
      termsAcceptedVersion: body.termsVersion, termsAcceptedAt: acceptedAt,
      privacyNoticeAcceptedVersion: body.privacyPolicyVersion, privacyNoticeAcceptedAt: acceptedAt,
      signupPolicySetHash: CURRENT_LEGAL_POLICY_SET_HASH,
    } });
    await tx.signupAcceptanceEvidence.create({ data: {
      id: randomUUID(), userId: created.id, termsVersion: body.termsVersion, privacyNoticeVersion: body.privacyPolicyVersion,
      policySetHash: CURRENT_LEGAL_POLICY_SET_HASH, acceptedAt, createdAt: acceptedAt,
    } });
    await createEmailVerification(tx, created, acceptedAt);
    return created;
  });
  await issueSession(user.id, res, req.cookies?.[config.sessionCookie], { recentAuthAt: new Date(), userAgent: req.get('user-agent') });
  res.status(201).json(await meJson(user.id));
}));

const verificationToken = z.string().trim().min(20).max(200)
  .regex(/^[A-Za-z0-9_-]+$/, 'Verification token is invalid');

/**
 * The link proves the mailbox and the session proves the password: confirming
 * needs both. Anyone can sign up with an address that isn't theirs, and the real
 * owner opening the link must not hand that person a confirmed address. Signed
 * out, it answers SIGNED_OUT before anything else, and the page asks to sign in.
 */
authRouter.post('/verify-email', requireAuth, emailVerificationAttemptLimit, asyncRoute<AuthRequest>(async (req, res) => {
  const { token } = z.object({ token: verificationToken }).strict().parse(req.body);
  const tokenHash = emailVerificationTokenDigest(token);
  const result = await serializableTransaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`courtly:email-verification:${tokenHash}`}, 0))`;
    await tx.$queryRaw`SELECT id FROM "EmailVerificationClaim" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
    const claim = await tx.emailVerificationClaim.findUnique({ where: { tokenHash }, include: { user: true } });
    if (!claim) return { code: 'EMAIL_VERIFICATION_NOT_FOUND' as const, status: 404 };
    if (claim.revokedAt || claim.consumedAt || claim.expiresAt <= new Date()) {
      return { code: 'EMAIL_VERIFICATION_EXPIRED' as const, status: 410 };
    }
    let expectedToken: string;
    try { expectedToken = deriveEmailVerificationToken(claim.id, claim.tokenKeyId); }
    catch { return { code: 'EMAIL_VERIFICATION_NOT_FOUND' as const, status: 404 }; }
    if (expectedToken !== token || claim.user.email !== claim.email) {
      return { code: 'EMAIL_VERIFICATION_NOT_FOUND' as const, status: 404 };
    }
    if (claim.userId !== req.auth.user.id) return { code: 'EMAIL_VERIFICATION_OTHER_ACCOUNT' as const, status: 403 };
    const now = new Date();
    await tx.user.update({ where: { id: claim.userId }, data: { emailVerifiedAt: now } });
    await tx.emailVerificationClaim.update({ where: { id: claim.id }, data: { consumedAt: now } });
    return { code: null, status: 200, verifiedAt: now };
  });
  if (result.code === 'EMAIL_VERIFICATION_OTHER_ACCOUNT') {
    throw new HttpError(403, 'This link confirms the email of a different Courtly account. Sign out, then sign in with the email and password that account was made with.', { code: result.code });
  }
  if (result.code) throw new HttpError(result.status, 'This verification link is invalid or has expired', { code: result.code });
  res.json({ ok: true, verifiedAt: result.verifiedAt.toISOString() });
}));

authRouter.post('/email-verification/resend', requireAuth, emailVerificationLimit, asyncRoute(async (req, res) => {
  z.object({}).strict().parse(req.body ?? {});
  if (req.auth.user.emailVerifiedAt) {
    res.json({ ok: true, emailQueued: false, alreadyVerified: true });
    return;
  }
  const verificationKeyring = configuredEmailVerificationKeyring();
  if (!config.email.enabled || !verificationKeyring.enabled
    || !verificationKeyring.keys.has(verificationKeyring.activeKeyId)) {
    throw new HttpError(503, 'Verification email is temporarily unavailable', {
      code: 'EMAIL_VERIFICATION_UNAVAILABLE',
    });
  }
  const issuedAt = new Date();
  const result = await serializableTransaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`courtly:email-verification-user:${req.auth.user.id}`}, 0))`;
    const user = await tx.user.findUnique({
      where: { id: req.auth.user.id }, select: { id: true, email: true, name: true, emailVerifiedAt: true },
    });
    if (!user) throw new HttpError(404, 'Account not found');
    if (user.emailVerifiedAt) return { alreadyVerified: true, expiresAt: null };
    await tx.emailVerificationClaim.updateMany({
      where: { userId: user.id, consumedAt: null, revokedAt: null },
      data: { revokedAt: issuedAt },
    });
    const { claim } = await createEmailVerification(tx, user, issuedAt);
    return { alreadyVerified: false, expiresAt: claim.expiresAt };
  });
  res.json({
    ok: true, emailQueued: !result.alreadyVerified, alreadyVerified: result.alreadyVerified,
    expiresAt: result.expiresAt?.toISOString() ?? null,
  });
}));

authRouter.post('/login', loginLimit, accountAddressLoginLimit, accountLoginLimit, asyncRoute(async (req, res) => {
  const body = credentials.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: body.email }, include: { mfaCredential: { select: { enabledAt: true } } } });
  // Compare against a real hash either way, so timing does not reveal accounts.
  const valid = await bcrypt.compare(body.password, user?.passwordHash ?? dummyPasswordHash).catch(() => false);
  if (!user || !valid) throw new HttpError(401, 'Email or password is incorrect');
  const checked = { passwordHash: user.passwordHash, email: user.email };
  if (user.mfaCredential?.enabledAt) {
    const challenge = await createMfaLoginChallenge(user.id, checked);
    res.status(202).json({
      mfaRequired: true, challengeId: challenge.challengeToken, methods: ['TOTP', 'RECOVERY_CODE'], expiresAt: challenge.expiresAt.toISOString(),
    });
    return;
  }
  await issueSession(user.id, res, req.cookies?.[config.sessionCookie], { recentAuthAt: new Date(), userAgent: req.get('user-agent'), checked, mfaEnabledAt: null });
  res.json(await meJson(user.id));
}));

authRouter.post('/mfa/challenge', loginLimit, asyncRoute(async (req, res) => {
  const { challengeId, method, code } = z.object({
    challengeId: z.string().trim().min(32).max(200).regex(/^[A-Za-z0-9_-]+$/),
    method: z.enum(['TOTP', 'RECOVERY_CODE']), code: z.string().trim().min(6).max(32),
  }).strict().parse(req.body);
  const completed = await consumeMfaLoginChallenge(challengeId, method, code);
  await issueSession(completed.userId, res, req.cookies?.[config.sessionCookie], { recentAuthAt: completed.authenticatedAt, userAgent: req.get('user-agent'), mfaEnabledAt: completed.mfaEnabledAt, checked: completed.checked });
  res.json(await meJson(completed.userId));
}));

authRouter.post('/logout', asyncRoute(async (req, res) => {
  const token = req.cookies?.[config.sessionCookie];
  if (typeof token === 'string') {
    // Ordinary sign-out is local to this browser. Global revocation is an
    // explicit, recent-authenticated action in the security centre.
    await prisma.authSession.deleteMany({ where: { id: digest(token) } });
  }
  res.clearCookie(config.sessionCookie, cookieOptions);
  res.json({ ok: true });
}));

authRouter.get('/me', requireAuth, asyncRoute(async (req, res) => { res.json(await meJson(req.auth.user.id)); }));

authRouter.patch('/me', requireAuth, asyncRoute(async (req, res) => {
  const input = z.object({ name: personName.optional(), phone: phoneNumber.optional() }).strict().parse(req.body);
  await prisma.user.update({ where: { id: req.auth.user.id }, data: input });
  res.json(await meJson(req.auth.user.id));
}));
