import type { Prisma } from '@prisma/client';
import { config, skipRateLimits } from './config.js';
import { HttpError, signedOut, type AuthContext } from './http.js';
import { PostgresRateLimitStore } from './rate-limit.js';

/** Session issuance and MFA changes share this lock, including before a
 * credential exists. Revocation alone cannot stop requests already in flight. */
export async function lockAccountSecurity(tx: Prisma.TransactionClient, userId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`courtly:account-security:${userId}`}, 0))`;
}

export async function requireLiveSecuritySession(tx: Prisma.TransactionClient, auth: AuthContext, recent = true) {
  await lockAccountSecurity(tx, auth.user.id);
  const session = await tx.authSession.findUnique({ where: { id: auth.session.id } });
  const now = Date.now();
  if (!session || session.userId !== auth.user.id || session.expiresAt.getTime() <= now
    || session.lastSeenAt.getTime() + config.sessionIdleMinutes * 60_000 <= now) throw signedOut();
  if (recent && (!session.recentAuthAt || now - session.recentAuthAt.getTime() > config.recentAuthMinutes * 60_000)) {
    throw new HttpError(428, 'Confirm your identity to continue', { code: 'RECENT_AUTH_REQUIRED' });
  }
}

export const MFA_CHANGE_LIMIT = 6;
/** Spend only when the change can succeed, in the same transaction as the
 * change and its notice. Blocking the change preserves every essential alert.
 * Recovery-code use and account recovery remain available at the limit. */
export async function claimMfaChange(tx: Prisma.TransactionClient, userId: string) {
  if (skipRateLimits()) return;
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  for (const [name, key] of [
    ['mfa-change-person', userId], ['mfa-change-recipient', user.email.trim().toLowerCase()],
  ] as const) {
    const store = new PostgresRateLimitStore(name, tx, 60 * 60_000);
    const { totalHits, resetTime } = await store.increment(key);
    if (totalHits > MFA_CHANGE_LIMIT) throw new HttpError(429,
      'Too many changes to two-step sign-in. Please try again in an hour.',
      { retryAfter: Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1_000)) });
  }
}
