import type { PrismaClient } from '@prisma/client';

export type SchemaHealth = { ready: boolean; missing: string[] };

/** Rules the code relies on PostgreSQL to enforce. If one is missing, the API
 * must not take bookings or money. Add a name here with the rule's migration. */
const REQUIRED = {
  constraints: ['BookingTable_no_overlap', 'Booking_coach_no_overlap', 'Place_shape_check', 'Place_move_request_check', 'Order_shape_check'],
  triggers: [
    'BookingTable_fill', 'Booking_sync_tables', 'CreditLot_history_matches', 'CreditEntry_matches_lot', 'CreditEntry_append_only',
    'PaymentIntent_evidence_immutable', 'PaymentReceipt_immutable', 'AccountSecurityEvent_immutable', 'BusinessAuditEvent_history_update_guard',
    'PrivacyRequestEvent_append_only', 'SignupAcceptanceEvidence_append_only', 'User_acceptance_immutable',
  ],
  indexes: ['Order_one_live_per_place', 'PaymentIntent_one_open_per_order', 'PlayTable_number_per_outlet', 'ClubMember_one_owner', 'PasswordResetClaim_one_live_per_user'],
};

export async function inspectSchema(client: PrismaClient): Promise<SchemaHealth> {
  const found = await client.$queryRaw<Array<{ name: string }>>`
    SELECT conname AS name FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND convalidated
    UNION ALL SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = current_schema()::regnamespace AND t.tgenabled <> 'D'
    UNION ALL SELECT relname FROM pg_class WHERE relnamespace = current_schema()::regnamespace AND relkind = 'i'`;
  const names = new Set(found.map(row => row.name));
  const missing = Object.values(REQUIRED).flat().filter(name => !names.has(name));
  return { ready: missing.length === 0, missing };
}

export async function assertSchemaReady(client: PrismaClient) {
  const health = await inspectSchema(client);
  if (!health.ready) throw new Error(`Database schema is out of date: ${health.missing.join(', ')}. Run pending migrations.`);
}
