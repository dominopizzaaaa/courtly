import type { Prisma } from '@prisma/client';
import { config, skipRateLimits } from './config.js';
import type { AuthRequest } from './http.js';
import { enqueueClubInvitationEmail } from './outbound-events.js';
import type { ClubInvitationKind } from './invitation-token.js';
import { sharedRateLimit } from './rate-limit.js';

// Anyone can open a club, so a club must not be able to use Courtly as a
// mailer. The club can always copy the link and send it personally.
const dailyEmailsPerAddress = 3;

export const invitationCreateLimit = sharedRateLimit({
  name: 'club-invitation-create',
  windowMs: 60 * 60_000, limit: 40, standardHeaders: 'draft-8', legacyHeaders: false,
  skip: skipRateLimits,
  keyGenerator: req => (req as AuthRequest).auth.business?.id ?? (req as AuthRequest).auth.user.id,
  message: { error: 'This club has created many invitations recently. Please try again in an hour.' },
});

/** Queue the invitation email, if this deployment sends mail. Returns whether it was queued. */
export async function emailClubInvitation(tx: Prisma.TransactionClient, input: {
  kind: ClubInvitationKind; invitationId: string; tokenKeyId: string | null;
  businessId: string; email: string; expiresAt: Date;
}) {
  if (!config.email.enabled || !input.tokenKeyId) return false;
  // Demo workspaces are open to anyone and must never write to real people.
  const club = await tx.business.findUnique({ where: { id: input.businessId }, select: { isDemo: true } });
  if (!club || club.isDemo) return false;
  const recent = await tx.outboundDelivery.count({ where: {
    businessId: input.businessId, eventType: 'CLUB_INVITATION', recipientKey: input.email,
    createdAt: { gt: new Date(Date.now() - 24 * 3_600_000) },
  } });
  if (recent >= dailyEmailsPerAddress) return false;
  // An unverified account may belong to someone else, so neither its name nor
  // its settings apply to whoever really reads this address.
  const owner = await tx.user.findFirst({
    where: { email: input.email, emailVerifiedAt: { not: null } },
    select: { id: true, name: true, accountStatus: true },
  });
  if (owner && owner.accountStatus !== 'ACTIVE') return false;
  const result = await enqueueClubInvitationEmail(tx, {
    kind: input.kind, invitationId: input.invitationId, tokenKeyId: input.tokenKeyId,
    businessId: input.businessId, expiresAt: input.expiresAt, recipientEmail: input.email,
    recipientUserId: owner?.id ?? null, recipientName: owner?.name ?? '',
  });
  return result?.queued ?? false;
}
