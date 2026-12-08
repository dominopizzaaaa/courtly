import type { Prisma, PrismaClient } from '@prisma/client';

export type SchemaHealth = { ready: boolean; missing: string[] };

/** Rules the code relies on PostgreSQL to enforce. If one is missing, the API
 * must not take bookings or money. Add a name here with the rule's migration. */
export const REQUIRED_RULES = {
  constraints: [
    'BookingTable_no_overlap', 'Booking_coach_no_overlap', 'Booking_shape_check', 'Place_shape_check', 'Place_move_request_check', 'CreditLot_balance_check', 'Package_active_general_credits_check', 'CreditEntry_shape_check',
    'Order_shape_check', 'CoachPayout_amount_check', 'PaymentIntent_shape_check', 'PaymentRefund_shape_check', 'ClubMember_owner_active_check', 'User_email_check', 'StaffWrite_pkey', 'StaffWrite_receipt_shape_check', 'OperatorSession_pkey', 'OperatorSession_idHash_check',
    'ClubImage_shape_check', 'Business_rules_check',
    'CoachTier_offer_check', 'CoachingBundlePurchase_balance_check', 'Place_bundle_check', 'CreditEntry_bundle_check', 'ClubMember_hourly_pay_check', 'CoachTier_hour_bundle_check', 'Place_bundle_minutes_check',
  ],
  triggers: [
    'BookingTable_fill', 'Booking_sync_tables', 'CreditLot_history_matches', 'CreditEntry_matches_lot', 'CreditEntry_append_only',
    'PaymentIntent_evidence_immutable', 'PaymentReceipt_immutable', 'AccountSecurityEvent_immutable', 'BusinessAuditEvent_history_update_guard', 'BusinessAuditEvent_history_delete_guard',
    'PrivacyRequest_contract_guard', 'PrivacyRequestEvent_append_only', 'SignupAcceptanceEvidence_append_only', 'SignupAcceptanceEvidence_delete_guard', 'User_acceptance_immutable',
  ],
  // Besides keeping rows apart, these make a repeated request or webhook harmless.
  indexes: [
    'Order_one_live_per_place', 'PaymentIntent_one_open_per_order', 'PaymentIntent_userId_idempotencyKey_key', 'Place_businessId_userId_idempotencyKey_key', 'CoachingBundlePurchase_businessId_userId_idempotencyKey_key', 'CreditLot_orderId_key', 'Pass_orderId_key',
    'PaymentReceipt_orderId_key', 'PaymentRefund_providerRefundId_key', 'PaymentProviderEvent_provider_providerAccountReference_prov_key', 'BusinessPaymentAccount_providerAccountId_key',
    'PlayTable_number_per_outlet', 'ClubMember_one_owner', 'ClubMember_businessId_userId_key', 'ClubInvite_one_live_per_email', 'CoachRequest_one_pending', 'PasswordResetClaim_one_live_per_user', 'User_email_key', 'Business_slug_key',
    // An email, a calendar copy or a club player that exists once; one logo, cover and coach photo; one price of a name.
    'OutboundDelivery_channel_dedupeKey_recipientKey_key', 'CalendarSyncJob_bookingId_key', 'CalendarEventProjection_connectionId_bookingId_key',
    'ClubPlayer_businessId_userId_key', 'ClubImage_one_logo', 'ClubImage_one_cover', 'ClubImage_one_per_coach', 'TableTier_businessId_name_key',
    // Refusals the code answers with a sentence: a second open privacy request of one
    // kind, a second calendar for one person, a Google account someone else connected.
    'PrivacyRequest_one_open_type_per_subject', 'CalendarConnection_userId_key', 'CalendarConnection_provider_providerAccountId_key',
  ],
};

export async function inspectSchema(client: Pick<PrismaClient | Prisma.TransactionClient, '$queryRaw'>): Promise<SchemaHealth> {
  const found = await client.$queryRaw<Array<{ name: string }>>`
    SELECT conname AS name FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND convalidated
    UNION ALL SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = current_schema()::regnamespace AND t.tgenabled <> 'D'
    UNION ALL SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relnamespace = current_schema()::regnamespace AND i.indisvalid AND i.indisunique`;
  const names = new Set(found.map(row => row.name));
  const missing = Object.values(REQUIRED_RULES).flat().filter(name => !names.has(name));
  return { ready: missing.length === 0, missing };
}

export async function assertSchemaReady(client: PrismaClient) {
  const health = await inspectSchema(client);
  if (!health.ready) throw new Error(`Database schema is out of date: ${health.missing.join(', ')}. Run pending migrations.`);
}
