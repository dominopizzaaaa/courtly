/** Shapes of the sign-in security, privacy, calendar and email-preference
 * endpoints, which predate contract.ts and kept their routes. Everything about
 * clubs, bookings and money lives in contract.ts. */

export type MfaMethod = 'TOTP' | 'RECOVERY_CODE';

export type AccountMfaStatus = {
  enabled: boolean; verifiedAt: string | null; recoveryCodesRemaining: number;
};

export type RecentAuthentication = { authenticatedAt: string | null; expiresAt: string | null };

export type AccountSecuritySession = {
  id: string; current: boolean; createdAt: string; lastSeenAt: string; expiresAt: string;
  ipAddress?: string | null; userAgent?: string | null; deviceLabel?: string | null;
};

export type AccountSecurity = {
  email: string | null; emailVerified: boolean; mfa: AccountMfaStatus;
  sessions: AccountSecuritySession[]; recentAuth: RecentAuthentication;
};

export type TotpEnrollment = {
  enrollmentId: string; secret: string; otpauthUri: string; expiresAt: string;
};

export type PrivacyRequestType = 'ACCESS' | 'CORRECTION' | 'DELETION' | 'CONSENT_WITHDRAWAL' | 'RESTRICTION' | 'OBJECTION';

export type PrivacyRequestStatus = 'RECEIVED' | 'IDENTITY_VERIFICATION' | 'IN_REVIEW' | 'WAITING_FOR_SUBJECT' | 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'REFUSED' | 'CANCELLED';

export type PrivacyRequestDecision = 'FULFILLED' | 'PARTIALLY_FULFILLED' | 'REFUSED' | 'WITHDRAWN_BY_SUBJECT';

export type PrivacyRequest = {
  id: string; type: PrivacyRequestType; status: PrivacyRequestStatus; details: string;
  correctionFields: Record<string, string> | null; submittedAt: string; acknowledgementDueAt: string;
  responseDueAt: string; overdue: boolean; acknowledgedAt: string | null; identityVerifiedAt: string | null;
  delayNoticeAt: string | null; delayReason: string | null; estimatedResponseAt: string | null;
  decision: PrivacyRequestDecision | null; decisionReason: string | null; completedAt: string | null;
  cancelledAt: string | null; updatedAt: string; legalHold?: boolean; legalHoldReason?: string | null;
};

export type PrivacyRequestInput = {
  type: PrivacyRequestType; details?: string; correctionFields?: Record<string, string>;
  acknowledgeConsequences?: true;
};

export type PrivacyRequestPage<T = PrivacyRequest> = { requests: T[]; nextCursor: string | null };

export type PrivacyOperatorStatus = Exclude<PrivacyRequestStatus, 'CANCELLED'>;

export type PrivacyOperatorUpdate = {
  status: PrivacyOperatorStatus; note: string; externalAuditReference: string; identityVerified?: boolean;
  delayReason?: string; estimatedResponseAt?: string; legalHold?: boolean; legalHoldReason?: string;
  decision?: PrivacyRequestDecision; decisionReason?: string;
};

export type PrivacyRequestEvent = {
  id: string; action: string; actorKind: 'SUBJECT' | 'OPERATOR' | 'SYSTEM';
  actorNameSnapshot: string; actorEmailSnapshot: string;
  fromStatus: PrivacyRequestStatus | null; toStatus: PrivacyRequestStatus | null; note: string;
  metadata: { externalAuditReference?: string; identityVerified?: boolean; delayNotified?: boolean; legalHold?: boolean; decision?: PrivacyRequestDecision | null } | null;
  createdAt: string;
};

export type PrivacyRequestEventPage = { events: PrivacyRequestEvent[]; nextCursor: string | null };

export type CalendarProvider = 'GOOGLE';

export type CalendarConnectionState = 'DISCONNECTED' | 'ACTIVE' | 'REAUTH_REQUIRED' | 'ERROR' | 'DISCONNECTING';

export type CalendarConnectionStatus = {
  configured: boolean; eligible: boolean; provider: CalendarProvider | null;
  state: CalendarConnectionState; connected: boolean; email: string | null; calendarName: string | null;
  syncEnabled: boolean; busyCheckEnabled: boolean; connectedAt: string | null;
  lastSyncedAt: string | null; lastBusyAt: string | null; busyCacheExpiresAt: string | null; error: string | null;
};

export type CalendarPreferences = { syncEnabled: boolean; busyCheckEnabled: boolean };

export type NotificationPreferences = {
  emailTransactionalEnabled: boolean;
  emailReminderEnabled: boolean;
  emailActionNeededEnabled: boolean;
};

export type AdminPrivacyRequest = PrivacyRequest & {
  legalHold: boolean; legalHoldReason: string | null;
  subject: { name: string; email: string; emailVerifiedAt: string | null };
};
