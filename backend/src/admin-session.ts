import type { Request, Response } from 'express';
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { config, production } from './config.js';
import { prisma } from './db.js';
import type { Job } from './jobs.js';

/**
 * Who is signed in to /admin. The signed cookie says which operator it is and
 * until when; the `OperatorSession` row says that nobody has signed it out. Both
 * are needed: a copied cookie ends with its row, and a row alone, written by
 * someone who reached the database, signs nobody in.
 */
export type AdminOperator = { id: string; name: string; email: string };
export type AdminSessionContext =
  | { mode: 'named'; operator: AdminOperator }
  | { mode: 'legacy'; operator: null };

const cookieOptions = { httpOnly: true, secure: production, sameSite: 'lax' as const, path: '/' };
const payloadSchema = z.object({
  v: z.literal(2), sessionId: z.string().min(1), mode: z.enum(['named', 'legacy']), operatorId: z.string().optional(),
  operatorName: z.string().optional(), operatorEmail: z.string().optional(),
  credentialVersion: z.string().min(1), expiresAt: z.number().finite(),
}).strict();
type Payload = z.infer<typeof payloadSchema>;

export function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
export function adminAuthMode(): 'named' | 'legacy' | 'disabled' {
  if (config.adminOperators.length && config.adminConfigurationValid
    && (!production || config.adminSessionSecretConfigured)) return 'named';
  if (!production && config.adminPassword) return 'legacy';
  return 'disabled';
}
/** Changes when the operator's password or code key does, which ends the sessions from before. */
const namedVersion = (operator: { passwordHash: string; totpSecret?: string } | undefined) => createHash('sha256').update(`${operator?.passwordHash ?? ''}:${operator?.totpSecret ?? ''}`).digest('base64url');
// The cookie shows this to whoever holds it, and here it comes from the password
// itself, so guessing that has to be slow. Only outside production.
const legacyVersion = () => scryptSync(config.adminPassword, config.adminSessionSecret, 32).toString('base64url');
const sign = (value: string) => createHmac('sha256', config.adminSessionSecret).update(value).digest('base64url');
const idHash = (sessionId: string) => createHash('sha256').update(sessionId).digest('hex');

/** What the cookie says, if it is one of ours. Not yet whether it still counts. */
function readCookie(req: Request): Payload | null {
  const token: unknown = req.cookies?.[config.adminCookie];
  if (typeof token !== 'string') return null;
  const [encoded, signature, extra] = token.split('.');
  if (!encoded || !signature || extra || !safeEqual(signature, sign(encoded))) return null;
  try { return payloadSchema.parse(JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))); } catch { return null; }
}

/** The person a cookie names, while their name, email, password and code key are unchanged. */
function personOf(payload: Payload): AdminSessionContext | null {
  if (payload.mode !== adminAuthMode()) return null;
  if (payload.mode === 'named') {
    const configured = config.adminOperators.find(operator => operator.id === payload.operatorId);
    if (!configured || payload.operatorName !== configured.name || payload.operatorEmail !== configured.email
      || !safeEqual(payload.credentialVersion, namedVersion(configured))) return null;
    return { mode: 'named', operator: { id: configured.id, name: configured.name, email: configured.email } };
  }
  return safeEqual(payload.credentialVersion, legacyVersion()) ? { mode: 'legacy', operator: null } : null;
}

export async function readAdminSession(req: Request): Promise<AdminSessionContext | null> {
  const payload = readCookie(req);
  if (!payload || payload.expiresAt <= Date.now()) return null;
  const person = personOf(payload);
  return person && await prisma.operatorSession.findUnique({ where: { idHash: idHash(payload.sessionId) } }) ? person : null;
}

async function endCookieSession(req: Request) {
  // Also when the cookie no longer counts for another reason, such as a changed
  // password: putting the old password back must not bring it to life again.
  const payload = readCookie(req);
  if (payload) await prisma.operatorSession.deleteMany({ where: { idHash: idHash(payload.sessionId) } });
}

export async function issueAdminSession(req: Request, res: Response, context: AdminSessionContext) {
  // Nobody could sign out the cookie this one replaces.
  await endCookieSession(req);
  const expiresAt = Date.now() + config.adminSessionHours * 3600_000;
  const configured = config.adminOperators.find(operator => operator.id === context.operator?.id);
  const sessionId = randomBytes(32).toString('base64url');
  const payload: Payload = {
    v: 2, sessionId, mode: context.mode, expiresAt,
    credentialVersion: context.mode === 'named' ? namedVersion(configured) : legacyVersion(),
    ...(context.mode === 'named' ? {
      operatorId: context.operator.id, operatorName: context.operator.name, operatorEmail: context.operator.email,
    } : {}),
  };
  await prisma.operatorSession.create({ data: { idHash: idHash(sessionId), expiresAt: new Date(expiresAt) } });
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  res.cookie(config.adminCookie, `${encoded}.${sign(encoded)}`, { ...cookieOptions, expires: new Date(expiresAt) });
}

/** The row goes first. If that fails the cookie stays, so the operator sees the
 * error and can press Sign out again instead of believing it worked. */
export async function endAdminSession(req: Request, res: Response) {
  await endCookieSession(req);
  res.clearCookie(config.adminCookie, cookieOptions);
}

/** A cookie refuses itself once its time is up. This only tidies up. */
export const forgetEndedOperatorSessions = (now = new Date()) => prisma.operatorSession.deleteMany({ where: { expiresAt: { lte: now } } });
export const adminJobs: Job[] = [{ name: 'operator-sessions', run: () => forgetEndedOperatorSessions() }];
