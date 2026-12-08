import type { ClubMember, ClubPermission, Prisma, User } from '@prisma/client';
import { can } from './access.js';

/**
 * Record what a staff member changed, in the same transaction as the change.
 * `summary` is a sentence the club reads ("Changed Table 4 to Premium"). Never
 * put tokens, card data or provider payloads in metadata.
 */
export function recordAudit(tx: Prisma.TransactionClient, actor: Pick<User, 'id' | 'name'> | null, event: {
  businessId: string; action: string; resourceType: string; resourceId?: string | null; summary: string; metadata?: Prisma.InputJsonValue;
}) {
  return tx.businessAuditEvent.create({ data: {
    ...event, resourceId: event.resourceId ?? null, metadata: event.metadata ?? {},
    actorUserId: actor?.id ?? null, actorName: actor?.name ?? 'Courtly',
  } });
}

/** The history names people and amounts, so each part is only for those whose
 * access shows them the same thing elsewhere. Anything not listed is about the
 * club itself and its page. */
const PRIVATE_HISTORY: Record<string, ClubPermission[]> = {
  Booking: ['BOOKINGS'], ClubPlayer: ['PLAYERS'], User: ['PLAYERS'], CreditLot: ['PLAYERS'], Order: ['MONEY', 'PLAYERS'],
  CoachPay: ['MONEY'], CoachPayout: ['MONEY'], BusinessPaymentAccount: ['MONEY'], 'coach-tiers': ['CATALOGUE'], member: ['TEAM'], invite: ['TEAM'], 'coach-request': ['TEAM'],
};
export const historyFor = (viewer: ClubMember): Prisma.BusinessAuditEventWhereInput => ({
  resourceType: { notIn: Object.entries(PRIVATE_HISTORY).filter(([, permissions]) => !permissions.some(permission => can(viewer, permission))).map(([type]) => type) },
});
