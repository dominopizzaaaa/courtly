import type { Prisma, User } from '@prisma/client';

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
