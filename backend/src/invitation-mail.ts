import type { Prisma } from '@prisma/client';
import { config, skipRateLimits } from './config.js';
import type { TeamRequest } from './access.js';
import { enqueueClubInvitationEmail } from './outbound-events.js';
import { personRateLimit, PostgresRateLimitStore, sharedRateLimit } from './rate-limit.js';

// Anyone can open a club, so a club must not be able to use Courtly as a
// mailer. The club can always copy the link and send it personally.
const dailyEmailsPerAddress = 3;
const DAY_MS = 24 * 3_600_000;

export const invitationCreateLimit = sharedRateLimit({
  name: 'club-invitation-create',
  windowMs: 60 * 60_000, limit: 40, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: skipRateLimits,
  keyGenerator: req => (req as TeamRequest).club.id,
  message: { error: 'This club has created many invitations recently. Please try again in an hour.' },
});
/** One person may run several clubs, each still new, and each with its own name in
 * the subject. What they may send is counted over all of them. */
export const invitationPersonLimit = personRateLimit({
  name: 'club-invitation-person', windowMs: 60 * 60_000, limit: 40,
  message: { error: 'You have created many invitations recently. Please try again in an hour.' },
});

/** Queue the invitation email, if this deployment sends mail. Returns whether it was queued. */
export async function emailClubInvitation(tx: Prisma.TransactionClient, input: {
  invitationId: string; tokenKeyId: string | null;
  businessId: string; email: string; expiresAt: Date; invitedBy: string;
}) {
  if (!config.email.enabled || !input.tokenKeyId) return false;
  const recent = await tx.outboundDelivery.count({ where: {
    businessId: input.businessId, eventType: 'CLUB_INVITATION', recipientKey: input.email,
    createdAt: { gt: new Date(Date.now() - DAY_MS) },
  } });
  if (recent >= dailyEmailsPerAddress) return false;
  // The same address from the same person, whichever of their clubs sends it.
  // Counted only when an email is really about to go, in this transaction.
  const fromThisPerson = await new PostgresRateLimitStore('club-invitation-recipient', tx, DAY_MS).increment(`${input.invitedBy}:${input.email}`);
  if (fromThisPerson.totalHits > dailyEmailsPerAddress) return false;
  // An unverified account may belong to someone else, so neither its name nor
  // its settings apply to whoever really reads this address.
  const owner = await tx.user.findFirst({
    where: { email: input.email, emailVerifiedAt: { not: null } },
    select: { id: true, name: true },
  });
  const result = await enqueueClubInvitationEmail(tx, {
    invitationId: input.invitationId, tokenKeyId: input.tokenKeyId,
    businessId: input.businessId, expiresAt: input.expiresAt, recipientEmail: input.email,
    recipientUserId: owner?.id ?? null, recipientName: owner?.name ?? '',
  });
  return result?.queued ?? false;
}
