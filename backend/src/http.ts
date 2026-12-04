import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { AuthSession, User } from '@prisma/client';
import type { ApiErrorCode } from './contract.js';
import { config } from './config.js';

export type AuthContext = { user: User; session: AuthSession };
export type AuthRequest = Request & { auth: AuthContext };

export class HttpError extends Error {
  constructor(public status: number, message: string, public details: Record<string, unknown> & { code?: ApiErrorCode | (string & {}) } = {}) { super(message); }
}

/** Someone else got there first. The browser reloads the free times. */
export const slotTaken = (message = 'That time was just taken. Please pick another.') => new HttpError(409, message, { code: 'SLOT_TAKEN' });

/** The one answer for a request without a live session. */
export const signedOut = () => new HttpError(401, 'Please sign in to continue', { code: 'SIGNED_OUT' });

/** Step-up guard for actions that move money, change credentials or hand out access. */
export const requireRecentAuth: RequestHandler = (req, _res, next) => {
  const auth = (req as AuthRequest).auth;
  if (!auth) return next(signedOut());
  const at = auth.session.recentAuthAt;
  if (!at || Date.now() - at.getTime() > config.recentAuthMinutes * 60_000) {
    return next(new HttpError(428, 'Confirm your identity to continue', { code: 'RECENT_AUTH_REQUIRED' }));
  }
  next();
};

/** PostgreSQL text holds neither a zero byte nor half a character. Such text only
 * comes from tampering, and refusing it here keeps it from failing deep inside. */
const unstorable = (value: unknown): boolean => typeof value === 'string' ? /\0|\p{Surrogate}/u.test(value)
  : value !== null && typeof value === 'object' && Object.entries(value).some(([key, inner]) => unstorable(key) || unstorable(inner));
export const refuseUnstorableText: RequestHandler = (req, _res, next) => {
  let path: string;
  try { path = decodeURIComponent(req.path); } catch { return next(new HttpError(400, 'That address is not valid.')); }
  next(unstorable(path) || unstorable(req.query) || (!Buffer.isBuffer(req.body) && unstorable(req.body)) ? new HttpError(400, 'That has a character Courtly can’t read. Please type it again.') : undefined);
};

/** Express cannot carry middleware refinements through RequestHandler, so the
 * callback names the request type its guards established. */
export const asyncRoute = <R extends Request = AuthRequest>(fn: (req: R, res: Response, next: NextFunction) => unknown): RequestHandler =>
  (req, res, next) => { Promise.resolve(fn(req as R, res, next)).catch(next); };

// Parenthesized text is descriptive rather than part of a person's name (for
// example, "Dominic (Coach)"). Remove complete and unfinished qualifiers
// before reading the first two words, while retaining internal punctuation in
// real names such as Mary-Jane.
export function initials(name: string) {
  const normalized = name.normalize('NFC');
  const withoutQualifiers = normalized.replace(/[(（][^)）]*(?:[)）]|$)/gu, ' ');
  const words = withoutQualifiers
    .split(/\s+/)
    .map(word => word.replace(/^[^\p{L}\p{N}]+/u, ''))
    .filter(word => word.length > 0);
  const letters = words.slice(0, 2).map(word => [...word][0]).join('');
  return (letters || [...withoutQualifiers].find(character => /[\p{L}\p{N}]/u.test(character)) || '?').toUpperCase();
}
