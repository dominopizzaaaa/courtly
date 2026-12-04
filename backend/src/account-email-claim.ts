import type { Prisma } from '@prisma/client';

export const normalizedAccountEmail = (email: string) => email.trim().toLowerCase();

/** Serialises everything that can claim a sign-in email. */
export async function lockAccountEmailClaim(tx: Prisma.TransactionClient, email: string) {
  const normalizedEmail = normalizedAccountEmail(email);
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`courtly:account-email-claim:${normalizedEmail}`}, 0))`;
  return { normalizedEmail };
}
