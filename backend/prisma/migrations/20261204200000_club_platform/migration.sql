-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ClubStatus" AS ENUM ('DRAFT', 'PENDING', 'LIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "ClubPermission" AS ENUM ('BOOKINGS', 'PLAYERS', 'CATALOGUE', 'MONEY', 'TEAM', 'SETTINGS');

-- CreateEnum
CREATE TYPE "ClubImageKind" AS ENUM ('LOGO', 'COVER', 'GALLERY', 'COACH');

-- CreateEnum
CREATE TYPE "BookingKind" AS ENUM ('TABLE', 'CLASS', 'COACHING', 'BLOCK');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PlaceStatus" AS ENUM ('REQUESTED', 'AWAITING_PAYMENT', 'CONFIRMED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CREDITS', 'CARD', 'PASS', 'COUNTER', 'FREE');

-- CreateEnum
CREATE TYPE "Attendance" AS ENUM ('UNMARKED', 'PRESENT', 'ABSENT');

-- CreateEnum
CREATE TYPE "CancelledBy" AS ENUM ('PLAYER', 'CLUB', 'SYSTEM');

-- CreateEnum
CREATE TYPE "CreditSource" AS ENUM ('PACKAGE', 'ADMIN', 'REFUND');

-- CreateEnum
CREATE TYPE "CreditReason" AS ENUM ('GRANT', 'SPEND', 'RETURN', 'ADJUST', 'EXPIRE', 'REVOKE');

-- CreateEnum
CREATE TYPE "OrderKind" AS ENUM ('PACKAGE', 'PASS', 'PLACE');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED', 'REFUNDED');

-- CreateTable
CREATE TABLE "RateLimitCounter" (
    "namespace" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "hits" BIGINT NOT NULL,
    "resetAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RateLimitCounter_pkey" PRIMARY KEY ("namespace","keyHash")
);

-- CreateTable
CREATE TABLE "SignupAcceptanceEvidence" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "privacyNoticeVersion" TEXT NOT NULL,
    "policySetHash" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignupAcceptanceEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailVerificationClaim" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenKeyId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailVerificationClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PasswordResetClaim" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenKeyId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailChangeClaim" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "tokenKeyId" TEXT NOT NULL,
    "oldEmail" TEXT NOT NULL,
    "newEmail" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailChangeClaim_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountMfaCredential" (
    "userId" TEXT NOT NULL,
    "secretCiphertext" TEXT NOT NULL,
    "enabledAt" TIMESTAMP(3),
    "lastUsedStep" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountMfaCredential_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "AccountMfaEnrollment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "secretCiphertext" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountMfaEnrollment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountMfaRecoveryCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountMfaRecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MfaLoginChallenge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MfaLoginChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountSecurityEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "subjectUserIdSnapshot" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "sessionPublicId" TEXT,
    "metadata" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountSecurityEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrivacyRequest" (
    "id" TEXT NOT NULL,
    "subjectUserId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "details" TEXT NOT NULL DEFAULT '',
    "correctionFields" JSONB,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledgementDueAt" TIMESTAMP(3) NOT NULL,
    "responseDueAt" TIMESTAMP(3) NOT NULL,
    "acknowledgedAt" TIMESTAMP(3),
    "identityVerifiedAt" TIMESTAMP(3),
    "delayNoticeAt" TIMESTAMP(3),
    "delayReason" TEXT,
    "estimatedResponseAt" TIMESTAMP(3),
    "legalHold" BOOLEAN NOT NULL DEFAULT false,
    "legalHoldReason" TEXT,
    "decision" TEXT,
    "decisionReason" TEXT,
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PrivacyRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PrivacyRequestEvent" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actorKind" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorNameSnapshot" TEXT NOT NULL,
    "actorEmailSnapshot" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PrivacyRequestEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'GOOGLE',
    "providerAccountId" TEXT NOT NULL,
    "providerEmail" TEXT NOT NULL,
    "calendarTimeZone" TEXT NOT NULL DEFAULT 'UTC',
    "accessTokenCiphertext" TEXT NOT NULL,
    "refreshTokenCiphertext" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "syncEnabled" BOOLEAN NOT NULL DEFAULT true,
    "busyCheckEnabled" BOOLEAN NOT NULL DEFAULT false,
    "lastErrorCode" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "busyLastRefreshedAt" TIMESTAMP(3),
    "busyRefreshAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "busyRefreshFailures" INTEGER NOT NULL DEFAULT 0,
    "busyRefreshLeaseUntil" TIMESTAMP(3),
    "busyRefreshLeaseToken" TEXT,
    "disconnectRequestedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarOAuthAttempt" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "authSessionId" TEXT NOT NULL,
    "stateDigest" TEXT NOT NULL,
    "codeVerifierCiphertext" TEXT NOT NULL,
    "returnTo" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CalendarOAuthAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarRevocationJob" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'GOOGLE',
    "tokenCiphertext" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leasedUntil" TIMESTAMP(3),
    "leaseToken" TEXT,
    "lastErrorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarRevocationJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarEventProjection" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "bookingId" TEXT,
    "providerEventId" TEXT NOT NULL,
    "providerEtag" TEXT,
    "syncedRevision" INTEGER NOT NULL,
    "cleanupAttempts" INTEGER NOT NULL DEFAULT 0,
    "cleanupAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cleanupLeaseUntil" TIMESTAMP(3),
    "cleanupLeaseToken" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarEventProjection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarSyncJob" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "requestedRevision" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leasedUntil" TIMESTAMP(3),
    "leaseToken" TEXT,
    "lastErrorCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarSyncJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CalendarBusyInterval" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CalendarBusyInterval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessPaymentAccount" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'STRIPE',
    "providerAccountId" TEXT NOT NULL,
    "onboardingState" TEXT NOT NULL DEFAULT 'PENDING',
    "chargesEnabled" BOOLEAN NOT NULL DEFAULT false,
    "payoutsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "detailsSubmitted" BOOLEAN NOT NULL DEFAULT false,
    "settlementCurrency" TEXT NOT NULL,
    "requirementsDue" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "pendingVerification" BOOLEAN NOT NULL DEFAULT false,
    "disabledReason" TEXT,
    "checkoutDisabledAt" TIMESTAMP(3),
    "deauthorizedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BusinessPaymentAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentProviderEvent" (
    "id" TEXT NOT NULL,
    "businessId" TEXT,
    "provider" TEXT NOT NULL,
    "providerAccountReference" TEXT NOT NULL DEFAULT '',
    "providerEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "providerCreatedAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leasedUntil" TIMESTAMP(3),
    "leaseToken" TEXT,
    "lastErrorCode" TEXT,

    CONSTRAINT "PaymentProviderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRiskCase" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "paymentIntentId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'STRIPE',
    "providerAccountReference" TEXT NOT NULL,
    "providerCaseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "amount" INTEGER,
    "currency" TEXT,
    "responseDueAt" TIMESTAMP(3),
    "ownerUserId" TEXT,
    "providerCreatedAt" TIMESTAMP(3),
    "lastProviderEventAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRiskCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationPreference" (
    "userId" TEXT NOT NULL,
    "emailTransactionalEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailReminderEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailActionNeededEnabled" BOOLEAN NOT NULL DEFAULT true,
    "emailMarketingEnabled" BOOLEAN NOT NULL DEFAULT false,
    "emailSuppressedAt" TIMESTAMP(3),
    "emailSuppressionReason" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationPreference_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "OutboundDelivery" (
    "id" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'EMAIL',
    "eventType" TEXT NOT NULL,
    "eventVersion" INTEGER NOT NULL DEFAULT 1,
    "dedupeKey" TEXT NOT NULL,
    "recipientKey" TEXT NOT NULL,
    "recipientUserId" TEXT,
    "recipientEmail" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL,
    "businessId" TEXT,
    "bookingId" TEXT,
    "notificationId" TEXT,
    "template" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leasedUntil" TIMESTAMP(3),
    "leaseToken" TEXT,
    "providerMessageId" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "lastErrorAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OutboundDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerifiedAt" TIMESTAMP(3),
    "phone" TEXT NOT NULL DEFAULT '',
    "passwordHash" TEXT NOT NULL,
    "ageConfirmedAt" TIMESTAMP(3) NOT NULL,
    "termsAcceptedVersion" TEXT NOT NULL,
    "termsAcceptedAt" TIMESTAMP(3) NOT NULL,
    "privacyNoticeAcceptedVersion" TEXT NOT NULL,
    "privacyNoticeAcceptedAt" TIMESTAMP(3) NOT NULL,
    "signupPolicySetHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthSession" (
    "id" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recentAuthAt" TIMESTAMP(3),
    "userAgent" TEXT,

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Business" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "status" "ClubStatus" NOT NULL DEFAULT 'DRAFT',
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "statusNote" TEXT NOT NULL DEFAULT '',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Singapore',
    "currency" TEXT NOT NULL DEFAULT 'SGD',
    "tagline" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "brandColor" TEXT NOT NULL DEFAULT '#1f6f5c',
    "publicEmail" TEXT NOT NULL DEFAULT '',
    "publicPhone" TEXT NOT NULL DEFAULT '',
    "whatsapp" TEXT NOT NULL DEFAULT '',
    "websiteUrl" TEXT NOT NULL DEFAULT '',
    "minBookingMinutes" INTEGER NOT NULL DEFAULT 60,
    "maxBookingMinutes" INTEGER NOT NULL DEFAULT 180,
    "noticeMinutes" INTEGER NOT NULL DEFAULT 0,
    "advanceDays" INTEGER NOT NULL DEFAULT 60,
    "tableCancelHours" INTEGER NOT NULL DEFAULT 72,
    "classCancelHours" INTEGER NOT NULL DEFAULT 24,
    "coachingCancelHours" INTEGER NOT NULL DEFAULT 24,
    "payCoachForLateCancel" BOOLEAN NOT NULL DEFAULT true,
    "legalName" TEXT NOT NULL DEFAULT '',
    "registrationNumber" TEXT,
    "supportEmail" TEXT NOT NULL DEFAULT '',
    "supportAddress" TEXT NOT NULL DEFAULT '',
    "gstRegistrationStatus" TEXT NOT NULL DEFAULT 'NOT_DECLARED',
    "gstRegistrationNumber" TEXT,
    "pricesIncludeGst" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Business_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClubMember" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "isOwner" BOOLEAN NOT NULL DEFAULT false,
    "isCoach" BOOLEAN NOT NULL DEFAULT false,
    "permissions" "ClubPermission"[] DEFAULT ARRAY[]::"ClubPermission"[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "coachTitle" TEXT NOT NULL DEFAULT '',
    "coachBio" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClubMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClubInvite" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "isCoach" BOOLEAN NOT NULL DEFAULT false,
    "permissions" "ClubPermission"[] DEFAULT ARRAY[]::"ClubPermission"[],
    "tokenHash" TEXT NOT NULL,
    "tokenKeyId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClubInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClubPlayer" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClubPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClubImage" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "kind" "ClubImageKind" NOT NULL,
    "memberId" TEXT,
    "contentType" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "alt" TEXT NOT NULL DEFAULT '',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClubImage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Outlet" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "directions" TEXT NOT NULL DEFAULT '',
    "mapsUrl" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Outlet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OpeningHour" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,

    CONSTRAINT "OpeningHour_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Closure" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "Closure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Floor" (
    "id" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "width" INTEGER NOT NULL DEFAULT 2000,
    "height" INTEGER NOT NULL DEFAULT 1400,
    "decorations" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Floor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TableTier" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "color" TEXT NOT NULL DEFAULT '#1f6f5c',
    "hourlyPrice" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "TableTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PeakPrice" (
    "id" TEXT NOT NULL,
    "tierId" TEXT NOT NULL,
    "weekdays" INTEGER[],
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "hourlyPrice" INTEGER NOT NULL,

    CONSTRAINT "PeakPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayTable" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "floorId" TEXT NOT NULL,
    "tierId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "x" INTEGER NOT NULL,
    "y" INTEGER NOT NULL,
    "rotation" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "PlayTable_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClassType" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "level" TEXT NOT NULL DEFAULT '',
    "ageGroup" TEXT NOT NULL DEFAULT '',
    "minutes" INTEGER NOT NULL,
    "capacity" INTEGER NOT NULL,
    "price" INTEGER NOT NULL,
    "coachPay" INTEGER NOT NULL DEFAULT 0,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ClassType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachingType" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "minutes" INTEGER NOT NULL,
    "price" INTEGER NOT NULL,
    "coachPay" INTEGER NOT NULL DEFAULT 0,
    "tierId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CoachingType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachRate" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "classTypeId" TEXT,
    "coachingTypeId" TEXT,
    "coachPay" INTEGER,
    "price" INTEGER,

    CONSTRAINT "CoachRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Booking" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "outletId" TEXT NOT NULL,
    "kind" "BookingKind" NOT NULL,
    "status" "BookingStatus" NOT NULL DEFAULT 'ACTIVE',
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "classTypeId" TEXT,
    "coachingTypeId" TEXT,
    "capacity" INTEGER,
    "coachMemberId" TEXT,
    "coachUserId" TEXT,
    "coachPay" INTEGER NOT NULL DEFAULT 0,
    "coachPayDue" BOOLEAN NOT NULL DEFAULT true,
    "coachPayoutId" TEXT,
    "seriesId" TEXT,
    "createdById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT NOT NULL DEFAULT '',
    "calendarRevision" INTEGER NOT NULL DEFAULT 1,
    "reminderSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Booking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BookingTable" (
    "bookingId" TEXT NOT NULL,
    "tableId" TEXT NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "BookingTable_pkey" PRIMARY KEY ("bookingId","tableId")
);

-- CreateTable
CREATE TABLE "Place" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "userId" TEXT,
    "guestName" TEXT NOT NULL DEFAULT '',
    "guestAge" INTEGER,
    "status" "PlaceStatus" NOT NULL,
    "moveToStartAt" TIMESTAMP(3),
    "method" "PaymentMethod" NOT NULL,
    "price" INTEGER NOT NULL,
    "passId" TEXT,
    "holdExpiresAt" TIMESTAMP(3),
    "attendance" "Attendance" NOT NULL DEFAULT 'UNMARKED',
    "cancelledAt" TIMESTAMP(3),
    "cancelledBy" "CancelledBy",
    "lateCancel" BOOLEAN NOT NULL DEFAULT false,
    "cancelReason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Place_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Package" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" TEXT NOT NULL DEFAULT '',
    "price" INTEGER NOT NULL,
    "credits" INTEGER NOT NULL,
    "validityDays" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Package_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PassPlan" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "price" INTEGER NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "maxBookingsPerDay" INTEGER,
    "windows" JSONB NOT NULL DEFAULT '[]',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PassPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PassPlanTier" (
    "planId" TEXT NOT NULL,
    "tierId" TEXT NOT NULL,

    CONSTRAINT "PassPlanTier_pkey" PRIMARY KEY ("planId","tierId")
);

-- CreateTable
CREATE TABLE "Pass" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tierIds" TEXT[],
    "windows" JSONB NOT NULL,
    "maxBookingsPerDay" INTEGER,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Pass_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditLot" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "source" "CreditSource" NOT NULL,
    "label" TEXT NOT NULL,
    "granted" INTEGER NOT NULL,
    "remaining" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "expiryWarnedAt" TIMESTAMP(3),
    "orderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditLot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CreditEntry" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lotId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" "CreditReason" NOT NULL,
    "placeId" TEXT,
    "actorId" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CreditEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "userId" TEXT,
    "kind" "OrderKind" NOT NULL,
    "status" "OrderStatus" NOT NULL DEFAULT 'PENDING',
    "method" "PaymentMethod" NOT NULL,
    "packageId" TEXT,
    "passPlanId" TEXT,
    "placeId" TEXT,
    "description" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "refundedAmount" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "recordedById" TEXT,
    "paidAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CoachPayout" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "paidAt" TIMESTAMP(3) NOT NULL,
    "recordedById" TEXT NOT NULL,
    "reversedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoachPayout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentIntent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUIRES_CONFIRMATION',
    "provider" TEXT NOT NULL DEFAULT 'STRIPE',
    "providerAccountReference" TEXT NOT NULL,
    "providerReference" TEXT,
    "checkoutSnapshot" JSONB NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "acceptedTermsVersion" TEXT NOT NULL,
    "acceptedTermsHash" TEXT NOT NULL,
    "acceptedCancellationPolicyVersion" TEXT NOT NULL,
    "acceptedCancellationPolicyHash" TEXT NOT NULL,
    "acceptedPackageTermsVersion" TEXT,
    "acceptedPackageTermsHash" TEXT,
    "acceptedReviewHash" TEXT NOT NULL,
    "acceptanceSessionFingerprint" TEXT NOT NULL,
    "acceptanceRequestFingerprint" TEXT NOT NULL,
    "acceptanceEvidenceVersion" INTEGER NOT NULL,
    "providerChargeReference" TEXT,
    "authenticationEvidence" JSONB,
    "idempotencyKey" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "failureCode" TEXT,
    "lastProviderEventAt" TIMESTAMP(3),
    "closeAttemptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),

    CONSTRAINT "PaymentIntent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentRefund" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "paymentIntentId" TEXT,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "providerRefundId" TEXT,
    "requestedByUserId" TEXT,
    "failureCode" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "succeededAt" TIMESTAMP(3),

    CONSTRAINT "PaymentRefund_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentReceipt" (
    "id" TEXT NOT NULL,
    "receiptNumber" TEXT NOT NULL,
    "documentVersion" INTEGER NOT NULL DEFAULT 1,
    "userId" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "paymentIntentId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "paymentProvider" TEXT NOT NULL,
    "checkoutReviewHash" TEXT NOT NULL,
    "merchantSnapshot" JSONB NOT NULL,
    "purchaserSnapshot" JSONB NOT NULL,
    "itemSnapshot" JSONB NOT NULL,
    "platformSnapshot" JSONB NOT NULL,
    "cancellationSnapshot" JSONB NOT NULL,
    "policiesSnapshot" JSONB NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "businessId" TEXT,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "href" TEXT NOT NULL DEFAULT '',
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BusinessAuditEvent" (
    "id" TEXT NOT NULL,
    "businessId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "summary" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BusinessAuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RateLimitCounter_resetAt_idx" ON "RateLimitCounter"("resetAt");

-- CreateIndex
CREATE UNIQUE INDEX "SignupAcceptanceEvidence_userId_key" ON "SignupAcceptanceEvidence"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailVerificationClaim_tokenHash_key" ON "EmailVerificationClaim"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailVerificationClaim_userId_createdAt_idx" ON "EmailVerificationClaim"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailVerificationClaim_expiresAt_idx" ON "EmailVerificationClaim"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "PasswordResetClaim_tokenHash_key" ON "PasswordResetClaim"("tokenHash");

-- CreateIndex
CREATE INDEX "PasswordResetClaim_userId_createdAt_idx" ON "PasswordResetClaim"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PasswordResetClaim_expiresAt_idx" ON "PasswordResetClaim"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailChangeClaim_tokenHash_key" ON "EmailChangeClaim"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailChangeClaim_userId_createdAt_idx" ON "EmailChangeClaim"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailChangeClaim_newEmail_expiresAt_idx" ON "EmailChangeClaim"("newEmail", "expiresAt");

-- CreateIndex
CREATE INDEX "EmailChangeClaim_expiresAt_idx" ON "EmailChangeClaim"("expiresAt");

-- CreateIndex
CREATE INDEX "AccountMfaEnrollment_userId_createdAt_idx" ON "AccountMfaEnrollment"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AccountMfaEnrollment_expiresAt_idx" ON "AccountMfaEnrollment"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "AccountMfaRecoveryCode_codeHash_key" ON "AccountMfaRecoveryCode"("codeHash");

-- CreateIndex
CREATE INDEX "AccountMfaRecoveryCode_userId_consumedAt_idx" ON "AccountMfaRecoveryCode"("userId", "consumedAt");

-- CreateIndex
CREATE UNIQUE INDEX "MfaLoginChallenge_tokenHash_key" ON "MfaLoginChallenge"("tokenHash");

-- CreateIndex
CREATE INDEX "MfaLoginChallenge_userId_createdAt_idx" ON "MfaLoginChallenge"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "MfaLoginChallenge_expiresAt_idx" ON "MfaLoginChallenge"("expiresAt");

-- CreateIndex
CREATE INDEX "AccountSecurityEvent_userId_createdAt_idx" ON "AccountSecurityEvent"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AccountSecurityEvent_subjectUserIdSnapshot_createdAt_idx" ON "AccountSecurityEvent"("subjectUserIdSnapshot", "createdAt");

-- CreateIndex
CREATE INDEX "AccountSecurityEvent_eventType_createdAt_idx" ON "AccountSecurityEvent"("eventType", "createdAt");

-- CreateIndex
CREATE INDEX "PrivacyRequest_subjectUserId_submittedAt_idx" ON "PrivacyRequest"("subjectUserId", "submittedAt");

-- CreateIndex
CREATE INDEX "PrivacyRequest_status_responseDueAt_idx" ON "PrivacyRequest"("status", "responseDueAt");

-- CreateIndex
CREATE INDEX "PrivacyRequestEvent_requestId_createdAt_idx" ON "PrivacyRequestEvent"("requestId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarConnection_userId_key" ON "CalendarConnection"("userId");

-- CreateIndex
CREATE INDEX "CalendarConnection_busy_refresh_idx" ON "CalendarConnection"("status", "busyCheckEnabled", "busyRefreshAfter", "busyRefreshLeaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarConnection_provider_providerAccountId_key" ON "CalendarConnection"("provider", "providerAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarOAuthAttempt_stateDigest_key" ON "CalendarOAuthAttempt"("stateDigest");

-- CreateIndex
CREATE INDEX "CalendarOAuthAttempt_userId_expiresAt_idx" ON "CalendarOAuthAttempt"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "CalendarOAuthAttempt_authSessionId_expiresAt_idx" ON "CalendarOAuthAttempt"("authSessionId", "expiresAt");

-- CreateIndex
CREATE INDEX "CalendarRevocationJob_available_idx" ON "CalendarRevocationJob"("availableAt", "leasedUntil");

-- CreateIndex
CREATE INDEX "CalendarEventProjection_bookingId_idx" ON "CalendarEventProjection"("bookingId");

-- CreateIndex
CREATE INDEX "CalendarEventProjection_cleanup_idx" ON "CalendarEventProjection"("bookingId", "cleanupAfter", "cleanupLeaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEventProjection_connectionId_bookingId_key" ON "CalendarEventProjection"("connectionId", "bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEventProjection_connectionId_providerEventId_key" ON "CalendarEventProjection"("connectionId", "providerEventId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarSyncJob_bookingId_key" ON "CalendarSyncJob"("bookingId");

-- CreateIndex
CREATE INDEX "CalendarSyncJob_availableAt_leasedUntil_idx" ON "CalendarSyncJob"("availableAt", "leasedUntil");

-- CreateIndex
CREATE INDEX "CalendarBusyInterval_connectionId_startAt_endAt_idx" ON "CalendarBusyInterval"("connectionId", "startAt", "endAt");

-- CreateIndex
CREATE INDEX "CalendarBusyInterval_expiresAt_idx" ON "CalendarBusyInterval"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessPaymentAccount_businessId_key" ON "BusinessPaymentAccount"("businessId");

-- CreateIndex
CREATE UNIQUE INDEX "BusinessPaymentAccount_providerAccountId_key" ON "BusinessPaymentAccount"("providerAccountId");

-- CreateIndex
CREATE INDEX "PaymentProviderEvent_processedAt_availableAt_leasedUntil_idx" ON "PaymentProviderEvent"("processedAt", "availableAt", "leasedUntil");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentProviderEvent_provider_providerAccountReference_prov_key" ON "PaymentProviderEvent"("provider", "providerAccountReference", "providerEventId");

-- CreateIndex
CREATE INDEX "PaymentRiskCase_businessId_status_responseDueAt_idx" ON "PaymentRiskCase"("businessId", "status", "responseDueAt");

-- CreateIndex
CREATE INDEX "PaymentRiskCase_paymentIntentId_idx" ON "PaymentRiskCase"("paymentIntentId");

-- CreateIndex
CREATE INDEX "PaymentRiskCase_ownerUserId_status_idx" ON "PaymentRiskCase"("ownerUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRiskCase_provider_providerAccountReference_providerC_key" ON "PaymentRiskCase"("provider", "providerAccountReference", "providerCaseId");

-- CreateIndex
CREATE INDEX "OutboundDelivery_status_availableAt_leasedUntil_idx" ON "OutboundDelivery"("status", "availableAt", "leasedUntil");

-- CreateIndex
CREATE INDEX "OutboundDelivery_recipientUserId_createdAt_idx" ON "OutboundDelivery"("recipientUserId", "createdAt");

-- CreateIndex
CREATE INDEX "OutboundDelivery_businessId_createdAt_idx" ON "OutboundDelivery"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "OutboundDelivery_bookingId_idx" ON "OutboundDelivery"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundDelivery_channel_dedupeKey_recipientKey_key" ON "OutboundDelivery"("channel", "dedupeKey", "recipientKey");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_publicId_key" ON "AuthSession"("publicId");

-- CreateIndex
CREATE INDEX "AuthSession_expiresAt_idx" ON "AuthSession"("expiresAt");

-- CreateIndex
CREATE INDEX "AuthSession_userId_idx" ON "AuthSession"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Business_slug_key" ON "Business"("slug");

-- CreateIndex
CREATE INDEX "Business_status_name_idx" ON "Business"("status", "name");

-- CreateIndex
CREATE INDEX "ClubMember_userId_active_idx" ON "ClubMember"("userId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "ClubMember_businessId_userId_key" ON "ClubMember"("businessId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ClubMember_id_businessId_key" ON "ClubMember"("id", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "ClubInvite_tokenHash_key" ON "ClubInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "ClubInvite_businessId_createdAt_idx" ON "ClubInvite"("businessId", "createdAt");

-- CreateIndex
CREATE INDEX "ClubInvite_email_expiresAt_idx" ON "ClubInvite"("email", "expiresAt");

-- CreateIndex
CREATE INDEX "ClubPlayer_userId_idx" ON "ClubPlayer"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ClubPlayer_businessId_userId_key" ON "ClubPlayer"("businessId", "userId");

-- CreateIndex
CREATE INDEX "ClubImage_businessId_kind_sortOrder_idx" ON "ClubImage"("businessId", "kind", "sortOrder");

-- CreateIndex
CREATE INDEX "Outlet_businessId_active_sortOrder_idx" ON "Outlet"("businessId", "active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "Outlet_id_businessId_key" ON "Outlet"("id", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "OpeningHour_outletId_weekday_startMinute_key" ON "OpeningHour"("outletId", "weekday", "startMinute");

-- CreateIndex
CREATE INDEX "Closure_outletId_startAt_idx" ON "Closure"("outletId", "startAt");

-- CreateIndex
CREATE INDEX "Floor_outletId_sortOrder_idx" ON "Floor"("outletId", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "Floor_id_outletId_key" ON "Floor"("id", "outletId");

-- CreateIndex
CREATE UNIQUE INDEX "TableTier_id_businessId_key" ON "TableTier"("id", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "TableTier_businessId_name_key" ON "TableTier"("businessId", "name");

-- CreateIndex
CREATE INDEX "PeakPrice_tierId_idx" ON "PeakPrice"("tierId");

-- CreateIndex
CREATE INDEX "PlayTable_outletId_active_idx" ON "PlayTable"("outletId", "active");

-- CreateIndex
CREATE INDEX "PlayTable_floorId_idx" ON "PlayTable"("floorId");

-- CreateIndex
CREATE UNIQUE INDEX "PlayTable_id_businessId_key" ON "PlayTable"("id", "businessId");

-- CreateIndex
CREATE INDEX "ClassType_businessId_active_sortOrder_idx" ON "ClassType"("businessId", "active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "ClassType_id_businessId_key" ON "ClassType"("id", "businessId");

-- CreateIndex
CREATE INDEX "CoachingType_businessId_active_sortOrder_idx" ON "CoachingType"("businessId", "active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "CoachingType_id_businessId_key" ON "CoachingType"("id", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "CoachRate_memberId_classTypeId_key" ON "CoachRate"("memberId", "classTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "CoachRate_memberId_coachingTypeId_key" ON "CoachRate"("memberId", "coachingTypeId");

-- CreateIndex
CREATE INDEX "Booking_businessId_startAt_idx" ON "Booking"("businessId", "startAt");

-- CreateIndex
CREATE INDEX "Booking_outletId_startAt_idx" ON "Booking"("outletId", "startAt");

-- CreateIndex
CREATE INDEX "Booking_coachMemberId_startAt_idx" ON "Booking"("coachMemberId", "startAt");

-- CreateIndex
CREATE INDEX "Booking_coachPayoutId_idx" ON "Booking"("coachPayoutId");

-- CreateIndex
CREATE INDEX "Booking_seriesId_idx" ON "Booking"("seriesId");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_id_businessId_key" ON "Booking"("id", "businessId");

-- CreateIndex
CREATE INDEX "BookingTable_tableId_startAt_idx" ON "BookingTable"("tableId", "startAt");

-- CreateIndex
CREATE INDEX "Place_bookingId_idx" ON "Place"("bookingId");

-- CreateIndex
CREATE INDEX "Place_userId_createdAt_idx" ON "Place"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Place_status_holdExpiresAt_idx" ON "Place"("status", "holdExpiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Place_id_businessId_key" ON "Place"("id", "businessId");

-- CreateIndex
CREATE INDEX "Package_businessId_active_sortOrder_idx" ON "Package"("businessId", "active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "Package_id_businessId_key" ON "Package"("id", "businessId");

-- CreateIndex
CREATE INDEX "PassPlan_businessId_active_sortOrder_idx" ON "PassPlan"("businessId", "active", "sortOrder");

-- CreateIndex
CREATE UNIQUE INDEX "PassPlan_id_businessId_key" ON "PassPlan"("id", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "Pass_orderId_key" ON "Pass"("orderId");

-- CreateIndex
CREATE INDEX "Pass_userId_businessId_endsAt_idx" ON "Pass"("userId", "businessId", "endsAt");

-- CreateIndex
CREATE UNIQUE INDEX "Pass_id_businessId_key" ON "Pass"("id", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "CreditLot_orderId_key" ON "CreditLot"("orderId");

-- CreateIndex
CREATE INDEX "CreditLot_businessId_userId_expiresAt_idx" ON "CreditLot"("businessId", "userId", "expiresAt");

-- CreateIndex
CREATE INDEX "CreditLot_expiresAt_idx" ON "CreditLot"("expiresAt");

-- CreateIndex
CREATE INDEX "CreditEntry_businessId_userId_createdAt_idx" ON "CreditEntry"("businessId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "CreditEntry_lotId_idx" ON "CreditEntry"("lotId");

-- CreateIndex
CREATE INDEX "CreditEntry_placeId_idx" ON "CreditEntry"("placeId");

-- CreateIndex
CREATE INDEX "Order_businessId_status_createdAt_idx" ON "Order"("businessId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Order_userId_createdAt_idx" ON "Order"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Order_placeId_idx" ON "Order"("placeId");

-- CreateIndex
CREATE UNIQUE INDEX "Order_id_businessId_key" ON "Order"("id", "businessId");

-- CreateIndex
CREATE INDEX "CoachPayout_businessId_memberId_paidAt_idx" ON "CoachPayout"("businessId", "memberId", "paidAt");

-- CreateIndex
CREATE UNIQUE INDEX "CoachPayout_id_businessId_key" ON "CoachPayout"("id", "businessId");

-- CreateIndex
CREATE INDEX "PaymentIntent_businessId_status_createdAt_idx" ON "PaymentIntent"("businessId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentIntent_orderId_idx" ON "PaymentIntent"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentIntent_id_businessId_key" ON "PaymentIntent"("id", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentIntent_userId_idempotencyKey_key" ON "PaymentIntent"("userId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentIntent_provider_providerAccountReference_providerRef_key" ON "PaymentIntent"("provider", "providerAccountReference", "providerReference");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentIntent_provider_providerAccountReference_providerCha_key" ON "PaymentIntent"("provider", "providerAccountReference", "providerChargeReference");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRefund_providerRefundId_key" ON "PaymentRefund"("providerRefundId");

-- CreateIndex
CREATE INDEX "PaymentRefund_businessId_status_createdAt_idx" ON "PaymentRefund"("businessId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentRefund_paymentIntentId_idx" ON "PaymentRefund"("paymentIntentId");

-- CreateIndex
CREATE INDEX "PaymentRefund_orderId_idx" ON "PaymentRefund"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_receiptNumber_key" ON "PaymentReceipt"("receiptNumber");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_orderId_key" ON "PaymentReceipt"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_paymentIntentId_key" ON "PaymentReceipt"("paymentIntentId");

-- CreateIndex
CREATE INDEX "PaymentReceipt_userId_issuedAt_idx" ON "PaymentReceipt"("userId", "issuedAt");

-- CreateIndex
CREATE INDEX "PaymentReceipt_businessId_issuedAt_idx" ON "PaymentReceipt"("businessId", "issuedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_orderId_businessId_key" ON "PaymentReceipt"("orderId", "businessId");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentReceipt_paymentIntentId_businessId_key" ON "PaymentReceipt"("paymentIntentId", "businessId");

-- CreateIndex
CREATE INDEX "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");

-- CreateIndex
CREATE INDEX "BusinessAuditEvent_businessId_createdAt_idx" ON "BusinessAuditEvent"("businessId", "createdAt");

-- AddForeignKey
ALTER TABLE "SignupAcceptanceEvidence" ADD CONSTRAINT "SignupAcceptanceEvidence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailVerificationClaim" ADD CONSTRAINT "EmailVerificationClaim_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordResetClaim" ADD CONSTRAINT "PasswordResetClaim_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailChangeClaim" ADD CONSTRAINT "EmailChangeClaim_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountMfaCredential" ADD CONSTRAINT "AccountMfaCredential_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountMfaEnrollment" ADD CONSTRAINT "AccountMfaEnrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountMfaRecoveryCode" ADD CONSTRAINT "AccountMfaRecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MfaLoginChallenge" ADD CONSTRAINT "MfaLoginChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountSecurityEvent" ADD CONSTRAINT "AccountSecurityEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrivacyRequest" ADD CONSTRAINT "PrivacyRequest_subjectUserId_fkey" FOREIGN KEY ("subjectUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PrivacyRequestEvent" ADD CONSTRAINT "PrivacyRequestEvent_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "PrivacyRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarOAuthAttempt" ADD CONSTRAINT "CalendarOAuthAttempt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarOAuthAttempt" ADD CONSTRAINT "CalendarOAuthAttempt_authSessionId_fkey" FOREIGN KEY ("authSessionId") REFERENCES "AuthSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEventProjection" ADD CONSTRAINT "CalendarEventProjection_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "CalendarConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarEventProjection" ADD CONSTRAINT "CalendarEventProjection_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarSyncJob" ADD CONSTRAINT "CalendarSyncJob_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CalendarBusyInterval" ADD CONSTRAINT "CalendarBusyInterval_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "CalendarConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessPaymentAccount" ADD CONSTRAINT "BusinessPaymentAccount_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentProviderEvent" ADD CONSTRAINT "PaymentProviderEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRiskCase" ADD CONSTRAINT "PaymentRiskCase_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRiskCase" ADD CONSTRAINT "PaymentRiskCase_paymentIntentId_businessId_fkey" FOREIGN KEY ("paymentIntentId", "businessId") REFERENCES "PaymentIntent"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentRiskCase" ADD CONSTRAINT "PaymentRiskCase_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubMember" ADD CONSTRAINT "ClubMember_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubMember" ADD CONSTRAINT "ClubMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubInvite" ADD CONSTRAINT "ClubInvite_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubInvite" ADD CONSTRAINT "ClubInvite_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubPlayer" ADD CONSTRAINT "ClubPlayer_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubPlayer" ADD CONSTRAINT "ClubPlayer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClubImage" ADD CONSTRAINT "ClubImage_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Outlet" ADD CONSTRAINT "Outlet_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpeningHour" ADD CONSTRAINT "OpeningHour_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Closure" ADD CONSTRAINT "Closure_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Floor" ADD CONSTRAINT "Floor_outletId_fkey" FOREIGN KEY ("outletId") REFERENCES "Outlet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableTier" ADD CONSTRAINT "TableTier_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PeakPrice" ADD CONSTRAINT "PeakPrice_tierId_fkey" FOREIGN KEY ("tierId") REFERENCES "TableTier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayTable" ADD CONSTRAINT "PlayTable_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayTable" ADD CONSTRAINT "PlayTable_outletId_businessId_fkey" FOREIGN KEY ("outletId", "businessId") REFERENCES "Outlet"("id", "businessId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PlayTable" ADD CONSTRAINT "PlayTable_floorId_outletId_fkey" FOREIGN KEY ("floorId", "outletId") REFERENCES "Floor"("id", "outletId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PlayTable" ADD CONSTRAINT "PlayTable_tierId_businessId_fkey" FOREIGN KEY ("tierId", "businessId") REFERENCES "TableTier"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ClassType" ADD CONSTRAINT "ClassType_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachingType" ADD CONSTRAINT "CoachingType_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachingType" ADD CONSTRAINT "CoachingType_tierId_businessId_fkey" FOREIGN KEY ("tierId", "businessId") REFERENCES "TableTier"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CoachRate" ADD CONSTRAINT "CoachRate_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachRate" ADD CONSTRAINT "CoachRate_memberId_businessId_fkey" FOREIGN KEY ("memberId", "businessId") REFERENCES "ClubMember"("id", "businessId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CoachRate" ADD CONSTRAINT "CoachRate_classTypeId_businessId_fkey" FOREIGN KEY ("classTypeId", "businessId") REFERENCES "ClassType"("id", "businessId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CoachRate" ADD CONSTRAINT "CoachRate_coachingTypeId_businessId_fkey" FOREIGN KEY ("coachingTypeId", "businessId") REFERENCES "CoachingType"("id", "businessId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_outletId_businessId_fkey" FOREIGN KEY ("outletId", "businessId") REFERENCES "Outlet"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_classTypeId_businessId_fkey" FOREIGN KEY ("classTypeId", "businessId") REFERENCES "ClassType"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_coachingTypeId_businessId_fkey" FOREIGN KEY ("coachingTypeId", "businessId") REFERENCES "CoachingType"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_coachMemberId_businessId_fkey" FOREIGN KEY ("coachMemberId", "businessId") REFERENCES "ClubMember"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_coachUserId_fkey" FOREIGN KEY ("coachUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_coachPayoutId_businessId_fkey" FOREIGN KEY ("coachPayoutId", "businessId") REFERENCES "CoachPayout"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "BookingTable" ADD CONSTRAINT "BookingTable_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingTable" ADD CONSTRAINT "BookingTable_tableId_fkey" FOREIGN KEY ("tableId") REFERENCES "PlayTable"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Place" ADD CONSTRAINT "Place_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Place" ADD CONSTRAINT "Place_bookingId_businessId_fkey" FOREIGN KEY ("bookingId", "businessId") REFERENCES "Booking"("id", "businessId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Place" ADD CONSTRAINT "Place_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Place" ADD CONSTRAINT "Place_passId_businessId_fkey" FOREIGN KEY ("passId", "businessId") REFERENCES "Pass"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Package" ADD CONSTRAINT "Package_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PassPlan" ADD CONSTRAINT "PassPlan_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PassPlanTier" ADD CONSTRAINT "PassPlanTier_planId_fkey" FOREIGN KEY ("planId") REFERENCES "PassPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PassPlanTier" ADD CONSTRAINT "PassPlanTier_tierId_fkey" FOREIGN KEY ("tierId") REFERENCES "TableTier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_planId_businessId_fkey" FOREIGN KEY ("planId", "businessId") REFERENCES "PassPlan"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditLot" ADD CONSTRAINT "CreditLot_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditLot" ADD CONSTRAINT "CreditLot_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditLot" ADD CONSTRAINT "CreditLot_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_lotId_fkey" FOREIGN KEY ("lotId") REFERENCES "CreditLot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_placeId_fkey" FOREIGN KEY ("placeId") REFERENCES "Place"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_packageId_businessId_fkey" FOREIGN KEY ("packageId", "businessId") REFERENCES "Package"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_passPlanId_businessId_fkey" FOREIGN KEY ("passPlanId", "businessId") REFERENCES "PassPlan"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_placeId_businessId_fkey" FOREIGN KEY ("placeId", "businessId") REFERENCES "Place"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "CoachPayout" ADD CONSTRAINT "CoachPayout_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CoachPayout" ADD CONSTRAINT "CoachPayout_memberId_businessId_fkey" FOREIGN KEY ("memberId", "businessId") REFERENCES "ClubMember"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentIntent" ADD CONSTRAINT "PaymentIntent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentIntent" ADD CONSTRAINT "PaymentIntent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentIntent" ADD CONSTRAINT "PaymentIntent_orderId_businessId_fkey" FOREIGN KEY ("orderId", "businessId") REFERENCES "Order"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_orderId_businessId_fkey" FOREIGN KEY ("orderId", "businessId") REFERENCES "Order"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_paymentIntentId_businessId_fkey" FOREIGN KEY ("paymentIntentId", "businessId") REFERENCES "PaymentIntent"("id", "businessId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_orderId_businessId_fkey" FOREIGN KEY ("orderId", "businessId") REFERENCES "Order"("id", "businessId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_paymentIntentId_businessId_fkey" FOREIGN KEY ("paymentIntentId", "businessId") REFERENCES "PaymentIntent"("id", "businessId") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BusinessAuditEvent" ADD CONSTRAINT "BusinessAuditEvent_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Rules Prisma cannot express. Application code checks first for a friendly
-- message; these make the rule true whatever the code does.
-- ---------------------------------------------------------------------------

-- People
ALTER TABLE "User" ADD CONSTRAINT "User_email_check" CHECK ("email" = lower(btrim("email")) AND "email" <> '');

-- Clubs
ALTER TABLE "Business" ADD CONSTRAINT "Business_slug_check" CHECK ("slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length("slug") BETWEEN 3 AND 60);
ALTER TABLE "Business" ADD CONSTRAINT "Business_color_check" CHECK ("brandColor" ~ '^#[0-9a-f]{6}$');
ALTER TABLE "Business" ADD CONSTRAINT "Business_currency_check" CHECK ("currency" ~ '^[A-Z]{3}$');
ALTER TABLE "Business" ADD CONSTRAINT "Business_rules_check" CHECK (
  "minBookingMinutes" BETWEEN 30 AND 1440 AND "minBookingMinutes" % 30 = 0
  AND "maxBookingMinutes" BETWEEN "minBookingMinutes" AND 1440 AND "maxBookingMinutes" % 30 = 0
  AND "noticeMinutes" BETWEEN 0 AND 43200 AND "advanceDays" BETWEEN 1 AND 365
  AND "tableCancelHours" BETWEEN 0 AND 720 AND "classCancelHours" BETWEEN 0 AND 720 AND "coachingCancelHours" BETWEEN 0 AND 720);
CREATE UNIQUE INDEX "ClubMember_one_owner" ON "ClubMember" ("businessId") WHERE "isOwner";
ALTER TABLE "ClubMember" ADD CONSTRAINT "ClubMember_owner_active_check" CHECK (NOT "isOwner" OR "active");
CREATE UNIQUE INDEX "ClubInvite_one_live_per_email" ON "ClubInvite" ("businessId", "email") WHERE "acceptedAt" IS NULL AND "revokedAt" IS NULL;
ALTER TABLE "ClubInvite" ADD CONSTRAINT "ClubInvite_shape_check" CHECK ("email" = lower(btrim("email")) AND "tokenHash" ~ '^[0-9a-f]{64}$' AND "expiresAt" > "createdAt");
ALTER TABLE "ClubImage" ADD CONSTRAINT "ClubImage_shape_check" CHECK (
  "contentType" IN ('image/webp', 'image/png', 'image/jpeg') AND octet_length("bytes") BETWEEN 1 AND 600000
  AND ("kind" = 'COACH') = ("memberId" IS NOT NULL));
CREATE UNIQUE INDEX "ClubImage_one_logo" ON "ClubImage" ("businessId") WHERE "kind" = 'LOGO';
CREATE UNIQUE INDEX "ClubImage_one_cover" ON "ClubImage" ("businessId") WHERE "kind" = 'COVER';
CREATE UNIQUE INDEX "ClubImage_one_per_coach" ON "ClubImage" ("memberId") WHERE "kind" = 'COACH';

-- Map and prices
ALTER TABLE "OpeningHour" ADD CONSTRAINT "OpeningHour_shape_check" CHECK ("weekday" BETWEEN 0 AND 6 AND "startMinute" >= 0 AND "endMinute" > "startMinute" AND "endMinute" <= 1440 AND "startMinute" % 30 = 0 AND "endMinute" % 30 = 0);
ALTER TABLE "Closure" ADD CONSTRAINT "Closure_order_check" CHECK ("endAt" > "startAt");
ALTER TABLE "Floor" ADD CONSTRAINT "Floor_size_check" CHECK ("width" BETWEEN 300 AND 20000 AND "height" BETWEEN 300 AND 20000);
ALTER TABLE "TableTier" ADD CONSTRAINT "TableTier_shape_check" CHECK ("hourlyPrice" >= 0 AND "color" ~ '^#[0-9a-f]{6}$');
ALTER TABLE "PeakPrice" ADD CONSTRAINT "PeakPrice_shape_check" CHECK (
  "hourlyPrice" >= 0 AND "startMinute" >= 0 AND "endMinute" > "startMinute" AND "endMinute" <= 1440
  AND "startMinute" % 30 = 0 AND "endMinute" % 30 = 0
  AND cardinality("weekdays") BETWEEN 1 AND 7 AND "weekdays" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]);
ALTER TABLE "PlayTable" ADD CONSTRAINT "PlayTable_shape_check" CHECK ("number" BETWEEN 1 AND 999 AND "rotation" BETWEEN 0 AND 359);
CREATE UNIQUE INDEX "PlayTable_number_per_outlet" ON "PlayTable" ("outletId", "number") WHERE "active";

-- Catalogue
ALTER TABLE "ClassType" ADD CONSTRAINT "ClassType_shape_check" CHECK ("minutes" BETWEEN 30 AND 720 AND "minutes" % 30 = 0 AND "capacity" BETWEEN 1 AND 200 AND "price" >= 0 AND "coachPay" >= 0);
ALTER TABLE "CoachingType" ADD CONSTRAINT "CoachingType_shape_check" CHECK ("minutes" BETWEEN 30 AND 720 AND "minutes" % 30 = 0 AND "price" >= 0 AND "coachPay" >= 0);
ALTER TABLE "CoachRate" ADD CONSTRAINT "CoachRate_shape_check" CHECK (
  num_nonnulls("classTypeId", "coachingTypeId") = 1 AND ("coachPay" IS NULL OR "coachPay" >= 0)
  AND ("price" IS NULL OR ("price" >= 0 AND "coachingTypeId" IS NOT NULL)));
ALTER TABLE "Package" ADD CONSTRAINT "Package_shape_check" CHECK ("price" >= 0 AND "credits" > 0 AND ("validityDays" IS NULL OR "validityDays" BETWEEN 1 AND 3650));
ALTER TABLE "PassPlan" ADD CONSTRAINT "PassPlan_shape_check" CHECK ("price" >= 0 AND "durationDays" BETWEEN 1 AND 3650 AND ("maxBookingsPerDay" IS NULL OR "maxBookingsPerDay" >= 1) AND jsonb_typeof("windows") = 'array');
ALTER TABLE "Pass" ADD CONSTRAINT "Pass_shape_check" CHECK ("endsAt" > "startsAt" AND jsonb_typeof("windows") = 'array');

-- Bookings
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_shape_check" CHECK (
  "endAt" > "startAt" AND "coachPay" >= 0
  AND ("classTypeId" IS NOT NULL) = ("kind" = 'CLASS') AND ("capacity" IS NOT NULL) = ("kind" = 'CLASS')
  AND ("coachingTypeId" IS NOT NULL) = ("kind" = 'COACHING')
  AND ("coachMemberId" IS NULL) = ("coachUserId" IS NULL)
  AND ("kind" <> 'COACHING' OR "coachMemberId" IS NOT NULL)
  AND ("kind" NOT IN ('TABLE', 'BLOCK') OR "coachMemberId" IS NULL)
  AND ("status" = 'CANCELLED') = ("cancelledAt" IS NOT NULL));
ALTER TABLE "Place" ADD CONSTRAINT "Place_shape_check" CHECK (
  "price" >= 0 AND ("guestAge" IS NULL OR "guestAge" BETWEEN 1 AND 120)
  AND ("userId" IS NOT NULL OR btrim("guestName") <> '')
  AND ("method" = 'PASS') = ("passId" IS NOT NULL)
  AND ("method" NOT IN ('CREDITS', 'CARD', 'PASS') OR "userId" IS NOT NULL)
  AND ("method" NOT IN ('PASS', 'FREE') OR "price" = 0)
  AND ("status" IN ('REQUESTED', 'AWAITING_PAYMENT')) = ("holdExpiresAt" IS NOT NULL)
  AND ("status" <> 'AWAITING_PAYMENT' OR "method" = 'CARD')
  AND ("status" = 'CANCELLED') = ("cancelledAt" IS NOT NULL AND "cancelledBy" IS NOT NULL));

CREATE EXTENSION IF NOT EXISTS btree_gist;
-- A table, and a coach at any club, can only be in one place at a time.
-- Half-open ranges let one booking start when another ends.
ALTER TABLE "BookingTable" ADD CONSTRAINT "BookingTable_no_overlap"
  EXCLUDE USING gist ("tableId" WITH =, tsrange("startAt", "endAt", '[)') WITH &&) WHERE ("active");
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_coach_no_overlap"
  EXCLUDE USING gist ("coachUserId" WITH =, tsrange("startAt", "endAt", '[)') WITH &&)
  WHERE ("coachUserId" IS NOT NULL AND "status" = 'ACTIVE');

-- BookingTable repeats the booking's time only so the constraint above can see
-- it. These triggers are the only writers of those columns.
CREATE FUNCTION _courtly_fill_booking_table() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT b."startAt", b."endAt", b."status" = 'ACTIVE' INTO NEW."startAt", NEW."endAt", NEW."active"
  FROM "Booking" b JOIN "PlayTable" t ON t."id" = NEW."tableId" AND t."outletId" = b."outletId"
  WHERE b."id" = NEW."bookingId";
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'A booking can only use tables at its own outlet';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "BookingTable_fill" BEFORE INSERT OR UPDATE ON "BookingTable" FOR EACH ROW EXECUTE FUNCTION _courtly_fill_booking_table();
CREATE FUNCTION _courtly_sync_booking_tables() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "BookingTable" SET "startAt" = NEW."startAt" WHERE "bookingId" = NEW."id";
  RETURN NULL;
END;
$$;
CREATE TRIGGER "Booking_sync_tables" AFTER UPDATE OF "startAt", "endAt", "status" ON "Booking" FOR EACH ROW EXECUTE FUNCTION _courtly_sync_booking_tables();

-- Credits: history is append-only and always adds up to the balance.
ALTER TABLE "CreditLot" ADD CONSTRAINT "CreditLot_balance_check" CHECK ("granted" > 0 AND "remaining" >= 0);
ALTER TABLE "CreditEntry" ADD CONSTRAINT "CreditEntry_shape_check" CHECK (
  "delta" <> 0 AND ("reason" NOT IN ('GRANT', 'RETURN') OR "delta" > 0) AND ("reason" NOT IN ('SPEND', 'EXPIRE', 'REVOKE') OR "delta" < 0)
  AND ("reason" NOT IN ('SPEND', 'RETURN') OR "placeId" IS NOT NULL));
CREATE FUNCTION _courtly_reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = format('%s history cannot be changed', TG_TABLE_NAME);
END;
$$;
CREATE TRIGGER "CreditEntry_append_only" BEFORE UPDATE ON "CreditEntry" FOR EACH ROW EXECUTE FUNCTION _courtly_reject_history_change();
CREATE FUNCTION _courtly_check_credit_lot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE lot_id text; lot_row "CreditLot"%ROWTYPE; total bigint;
BEGIN
  IF TG_TABLE_NAME = 'CreditLot' THEN lot_id := NEW."id";
  ELSIF TG_OP = 'DELETE' THEN lot_id := OLD."lotId";
  ELSE lot_id := NEW."lotId"; END IF;
  SELECT * INTO lot_row FROM "CreditLot" WHERE "id" = lot_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT COALESCE(sum("delta"), 0) INTO total FROM "CreditEntry"
    WHERE "lotId" = lot_id AND "userId" = lot_row."userId" AND "businessId" = lot_row."businessId";
  IF total <> lot_row."remaining" THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Credit history does not match the balance';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "CreditLot_history_matches" AFTER INSERT OR UPDATE ON "CreditLot" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION _courtly_check_credit_lot();
CREATE CONSTRAINT TRIGGER "CreditEntry_matches_lot" AFTER INSERT OR DELETE ON "CreditEntry" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION _courtly_check_credit_lot();

-- Orders and Stripe
ALTER TABLE "Order" ADD CONSTRAINT "Order_shape_check" CHECK (
  "amount" >= 0 AND "refundedAmount" BETWEEN 0 AND "amount" AND "currency" ~ '^[A-Z]{3}$'
  AND ("packageId" IS NOT NULL) = ("kind" = 'PACKAGE') AND ("passPlanId" IS NOT NULL) = ("kind" = 'PASS') AND ("placeId" IS NOT NULL) = ("kind" = 'PLACE')
  AND "method" IN ('CARD', 'COUNTER') AND ("userId" IS NOT NULL OR ("kind" = 'PLACE' AND "method" = 'COUNTER'))
  AND ("status" IN ('PAID', 'REFUNDED')) = ("paidAt" IS NOT NULL) AND jsonb_typeof("snapshot") = 'object');
CREATE UNIQUE INDEX "Order_one_live_per_place" ON "Order" ("placeId") WHERE "status" IN ('PENDING', 'PAID');
ALTER TABLE "CoachPayout" ADD CONSTRAINT "CoachPayout_amount_check" CHECK ("amount" >= 0);
ALTER TABLE "PaymentIntent" ADD CONSTRAINT "PaymentIntent_shape_check" CHECK (
  "amount" > 0 AND "currency" ~ '^[A-Z]{3}$' AND "provider" = 'STRIPE' AND btrim("providerAccountReference") <> '' AND btrim("idempotencyKey") <> ''
  AND "status" IN ('REQUIRES_CONFIRMATION', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'REFUNDED')
  AND ("status" IN ('SUCCEEDED', 'REFUNDED')) = ("confirmedAt" IS NOT NULL) AND ("status" = 'FAILED') = ("failedAt" IS NOT NULL)
  AND jsonb_typeof("checkoutSnapshot") = 'object' AND "acceptedReviewHash" ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX "PaymentIntent_one_open_per_order" ON "PaymentIntent" ("orderId") WHERE "status" IN ('REQUIRES_CONFIRMATION', 'FAILED');
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_shape_check" CHECK (
  "amount" > 0 AND "status" IN ('PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED') AND ("status" = 'SUCCEEDED') = ("succeededAt" IS NOT NULL)
  AND ("status" <> 'SUCCEEDED' OR "paymentIntentId" IS NULL OR "providerRefundId" IS NOT NULL));
ALTER TABLE "PaymentReceipt" ADD CONSTRAINT "PaymentReceipt_shape_check" CHECK (
  "receiptNumber" ~ '^RCT-[0-9]{8}-[A-F0-9]{20}$' AND "amount" > 0 AND "currency" ~ '^[A-Z]{3}$' AND "checkoutReviewHash" ~ '^[0-9a-f]{64}$');
CREATE TRIGGER "PaymentReceipt_immutable" BEFORE UPDATE ON "PaymentReceipt" FOR EACH ROW EXECUTE FUNCTION _courtly_reject_history_change();
-- What the buyer accepted can never be rewritten after the fact.
CREATE TRIGGER "PaymentIntent_evidence_immutable" BEFORE UPDATE OF
  "orderId", "userId", "businessId", "amount", "currency", "providerAccountReference", "checkoutSnapshot", "acceptedAt", "acceptedTermsVersion", "acceptedTermsHash",
  "acceptedCancellationPolicyVersion", "acceptedCancellationPolicyHash", "acceptedPackageTermsVersion", "acceptedPackageTermsHash",
  "acceptedReviewHash", "acceptanceSessionFingerprint", "acceptanceRequestFingerprint", "acceptanceEvidenceVersion"
  ON "PaymentIntent" FOR EACH ROW EXECUTE FUNCTION _courtly_reject_history_change();

-- Shape checks carried over for tables that did not change.
ALTER TABLE "RateLimitCounter" ADD CONSTRAINT "RateLimitCounter_hits_check" CHECK (((hits >= 0) AND (hits <= '9007199254740991'::bigint)));
ALTER TABLE "RateLimitCounter" ADD CONSTRAINT "RateLimitCounter_key_hash_check" CHECK (("keyHash" ~ '^[0-9a-f]{64}$'::text));
ALTER TABLE "RateLimitCounter" ADD CONSTRAINT "RateLimitCounter_namespace_length_check" CHECK (((char_length(namespace) >= 1) AND (char_length(namespace) <= 96)));
ALTER TABLE "SignupAcceptanceEvidence" ADD CONSTRAINT "SignupAcceptanceEvidence_shape_check" CHECK (((btrim("termsVersion") <> ''::text) AND (length("termsVersion") <= 120) AND (btrim("privacyNoticeVersion") <> ''::text) AND (length("privacyNoticeVersion") <= 120) AND ("policySetHash" ~ '^[0-9a-f]{64}$'::text) AND ("acceptedAt" <= "createdAt")));
ALTER TABLE "EmailVerificationClaim" ADD CONSTRAINT "EmailVerificationClaim_shape_check" CHECK (((email <> ''::text) AND (email = lower(btrim(email))) AND (length(email) <= 254) AND ("tokenHash" ~ '^[0-9a-f]{64}$'::text) AND ("tokenKeyId" ~ '^[A-Za-z0-9_-]{1,64}$'::text) AND ("expiresAt" > "createdAt") AND (NOT (("consumedAt" IS NOT NULL) AND ("revokedAt" IS NOT NULL))) AND (("consumedAt" IS NULL) OR ("consumedAt" >= "createdAt")) AND (("revokedAt" IS NULL) OR ("revokedAt" >= "createdAt"))));
ALTER TABLE "PasswordResetClaim" ADD CONSTRAINT "PasswordResetClaim_shape_check" CHECK (((email = lower(btrim(email))) AND ((length(email) >= 3) AND (length(email) <= 254)) AND ("tokenHash" ~ '^[0-9a-f]{64}$'::text) AND ("tokenKeyId" ~ '^[A-Za-z0-9_-]{1,64}$'::text) AND ("expiresAt" > "createdAt") AND (NOT (("consumedAt" IS NOT NULL) AND ("revokedAt" IS NOT NULL)))));
ALTER TABLE "EmailChangeClaim" ADD CONSTRAINT "EmailChangeClaim_shape_check" CHECK ((("oldEmail" = lower(btrim("oldEmail"))) AND ((length("oldEmail") >= 3) AND (length("oldEmail") <= 254)) AND ("newEmail" = lower(btrim("newEmail"))) AND ((length("newEmail") >= 3) AND (length("newEmail") <= 254)) AND ("oldEmail" <> "newEmail") AND ("tokenHash" ~ '^[0-9a-f]{64}$'::text) AND ("tokenKeyId" ~ '^[A-Za-z0-9_-]{1,64}$'::text) AND ("expiresAt" > "createdAt") AND (NOT (("consumedAt" IS NOT NULL) AND ("revokedAt" IS NOT NULL)))));
ALTER TABLE "AccountMfaCredential" ADD CONSTRAINT "AccountMfaCredential_shape_check" CHECK ((((length("secretCiphertext") >= 20) AND (length("secretCiphertext") <= 1000)) AND (("lastUsedStep" IS NULL) OR ("lastUsedStep" >= 0))));
ALTER TABLE "AccountMfaEnrollment" ADD CONSTRAINT "AccountMfaEnrollment_shape_check" CHECK ((((length("secretCiphertext") >= 20) AND (length("secretCiphertext") <= 1000)) AND ((attempts >= 0) AND (attempts <= 5)) AND ("expiresAt" > "createdAt") AND (NOT (("consumedAt" IS NOT NULL) AND ("revokedAt" IS NOT NULL)))));
ALTER TABLE "AccountMfaRecoveryCode" ADD CONSTRAINT "AccountMfaRecoveryCode_shape_check" CHECK ((("codeHash" ~ '^[0-9a-f]{64}$'::text) AND ("keyId" ~ '^[A-Za-z0-9_-]{1,64}$'::text) AND (("consumedAt" IS NULL) OR ("consumedAt" >= "createdAt"))));
ALTER TABLE "MfaLoginChallenge" ADD CONSTRAINT "MfaLoginChallenge_shape_check" CHECK ((("tokenHash" ~ '^[0-9a-f]{64}$'::text) AND ((attempts >= 0) AND (attempts <= 5)) AND ("expiresAt" > "createdAt") AND (NOT (("consumedAt" IS NOT NULL) AND ("revokedAt" IS NOT NULL)))));
ALTER TABLE "AccountSecurityEvent" ADD CONSTRAINT "AccountSecurityEvent_shape_check" CHECK (((btrim("subjectUserIdSnapshot") <> ''::text) AND ("eventType" = ANY (ARRAY['PASSWORD_RESET_COMPLETED'::text, 'EMAIL_CHANGE_STARTED'::text, 'EMAIL_CHANGE_COMPLETED'::text, 'MFA_ENABLED'::text, 'MFA_DISABLED'::text, 'MFA_RECOVERY_CODES_REPLACED'::text, 'MFA_RECOVERY_CODE_USED'::text, 'SESSION_REVOKED'::text, 'OTHER_SESSIONS_REVOKED'::text, 'RECENT_AUTH_SUCCEEDED'::text])) AND (jsonb_typeof(metadata) = 'object'::text)));
ALTER TABLE "PrivacyRequest" ADD CONSTRAINT "PrivacyRequest_shape_check" CHECK (((type = ANY (ARRAY['ACCESS'::text, 'CORRECTION'::text, 'DELETION'::text, 'CONSENT_WITHDRAWAL'::text, 'RESTRICTION'::text, 'OBJECTION'::text])) AND (status = ANY (ARRAY['RECEIVED'::text, 'IDENTITY_VERIFICATION'::text, 'IN_REVIEW'::text, 'WAITING_FOR_SUBJECT'::text, 'COMPLETED'::text, 'PARTIALLY_COMPLETED'::text, 'REFUSED'::text, 'CANCELLED'::text])) AND (length(details) <= 4000) AND ("acknowledgementDueAt" >= "submittedAt") AND ("responseDueAt" >= "submittedAt") AND (("acknowledgedAt" IS NULL) OR ("acknowledgedAt" >= "submittedAt")) AND (("identityVerifiedAt" IS NULL) OR ("identityVerifiedAt" >= "submittedAt")) AND ((status <> ALL (ARRAY['IN_REVIEW'::text, 'COMPLETED'::text, 'PARTIALLY_COMPLETED'::text])) OR ("identityVerifiedAt" IS NOT NULL)) AND ((("delayNoticeAt" IS NULL) AND ("delayReason" IS NULL) AND ("estimatedResponseAt" IS NULL)) OR (("delayNoticeAt" IS NOT NULL) AND ("delayReason" IS NOT NULL) AND (btrim("delayReason") <> ''::text) AND (length("delayReason") <= 2000) AND ("estimatedResponseAt" IS NOT NULL) AND ("estimatedResponseAt" > "delayNoticeAt"))) AND (((NOT "legalHold") AND ("legalHoldReason" IS NULL)) OR ("legalHold" AND ("legalHoldReason" IS NOT NULL) AND (btrim("legalHoldReason") <> ''::text) AND (length("legalHoldReason") <= 2000))) AND (("decisionReason" IS NULL) OR ((btrim("decisionReason") <> ''::text) AND (length("decisionReason") <= 4000))) AND (((status = 'COMPLETED'::text) AND (decision = 'FULFILLED'::text) AND ("decisionReason" IS NOT NULL) AND ("completedAt" IS NOT NULL) AND ("cancelledAt" IS NULL)) OR ((status = 'PARTIALLY_COMPLETED'::text) AND (decision = 'PARTIALLY_FULFILLED'::text) AND ("decisionReason" IS NOT NULL) AND ("completedAt" IS NOT NULL) AND ("cancelledAt" IS NULL)) OR ((status = 'REFUSED'::text) AND (decision = 'REFUSED'::text) AND ("decisionReason" IS NOT NULL) AND ("completedAt" IS NOT NULL) AND ("cancelledAt" IS NULL)) OR ((status = 'CANCELLED'::text) AND (decision = 'WITHDRAWN_BY_SUBJECT'::text) AND ("decisionReason" IS NOT NULL) AND ("cancelledAt" IS NOT NULL) AND ("completedAt" IS NULL)) OR ((status <> ALL (ARRAY['COMPLETED'::text, 'PARTIALLY_COMPLETED'::text, 'REFUSED'::text, 'CANCELLED'::text])) AND (decision IS NULL) AND ("completedAt" IS NULL) AND ("cancelledAt" IS NULL)))));
ALTER TABLE "PrivacyRequestEvent" ADD CONSTRAINT "PrivacyRequestEvent_shape_check" CHECK ((("actorKind" = ANY (ARRAY['SUBJECT'::text, 'OPERATOR'::text, 'SYSTEM'::text])) AND (btrim(action) <> ''::text) AND (length(action) <= 120) AND (length("actorNameSnapshot") <= 120) AND (length("actorEmailSnapshot") <= 254) AND (length(note) <= 4000)));
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_busyRefreshFailures_check" CHECK (("busyRefreshFailures" >= 0));
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_disconnect_shape_check" CHECK (((status = 'DISCONNECTING'::text) = ("disconnectRequestedAt" IS NOT NULL)));
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_provider_check" CHECK ((provider = 'GOOGLE'::text));
ALTER TABLE "CalendarConnection" ADD CONSTRAINT "CalendarConnection_status_check" CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'REAUTH_REQUIRED'::text, 'DISCONNECTING'::text])));
ALTER TABLE "CalendarOAuthAttempt" ADD CONSTRAINT "CalendarOAuthAttempt_expiry_check" CHECK (("expiresAt" > "createdAt"));
ALTER TABLE "CalendarRevocationJob" ADD CONSTRAINT "CalendarRevocationJob_attempts_check" CHECK ((attempts >= 0));
ALTER TABLE "CalendarRevocationJob" ADD CONSTRAINT "CalendarRevocationJob_lease_shape_check" CHECK (((("leasedUntil" IS NULL) AND ("leaseToken" IS NULL)) OR (("leasedUntil" IS NOT NULL) AND ("leaseToken" IS NOT NULL))));
ALTER TABLE "CalendarRevocationJob" ADD CONSTRAINT "CalendarRevocationJob_provider_check" CHECK ((provider = 'GOOGLE'::text));
ALTER TABLE "CalendarEventProjection" ADD CONSTRAINT "CalendarEventProjection_cleanupAttempts_check" CHECK (("cleanupAttempts" >= 0));
ALTER TABLE "CalendarEventProjection" ADD CONSTRAINT "CalendarEventProjection_cleanup_lease_shape_check" CHECK (((("cleanupLeaseUntil" IS NULL) AND ("cleanupLeaseToken" IS NULL)) OR (("cleanupLeaseUntil" IS NOT NULL) AND ("cleanupLeaseToken" IS NOT NULL))));
ALTER TABLE "CalendarEventProjection" ADD CONSTRAINT "CalendarEventProjection_syncedRevision_check" CHECK (("syncedRevision" >= 0));
ALTER TABLE "CalendarSyncJob" ADD CONSTRAINT "CalendarSyncJob_attempts_check" CHECK ((attempts >= 0));
ALTER TABLE "CalendarSyncJob" ADD CONSTRAINT "CalendarSyncJob_lease_shape_check" CHECK (((("leasedUntil" IS NULL) AND ("leaseToken" IS NULL)) OR (("leasedUntil" IS NOT NULL) AND ("leaseToken" IS NOT NULL))));
ALTER TABLE "CalendarSyncJob" ADD CONSTRAINT "CalendarSyncJob_requestedRevision_check" CHECK (("requestedRevision" >= 0));
ALTER TABLE "CalendarBusyInterval" ADD CONSTRAINT "CalendarBusyInterval_order_check" CHECK (("endAt" > "startAt"));
ALTER TABLE "BusinessPaymentAccount" ADD CONSTRAINT "BusinessPaymentAccount_deauthorized_check" CHECK ((("deauthorizedAt" IS NULL) OR (("onboardingState" = 'DISABLED'::text) AND (NOT "chargesEnabled") AND (NOT "payoutsEnabled"))));
ALTER TABLE "BusinessPaymentAccount" ADD CONSTRAINT "BusinessPaymentAccount_shape_check" CHECK (((provider = 'STRIPE'::text) AND (btrim("providerAccountId") <> ''::text) AND ("onboardingState" = ANY (ARRAY['PENDING'::text, 'RESTRICTED'::text, 'ACTIVE'::text, 'DISABLED'::text])) AND ("settlementCurrency" ~ '^[A-Z]{3}$'::text)));
ALTER TABLE "PaymentProviderEvent" ADD CONSTRAINT "PaymentProviderEvent_shape_check" CHECK (((provider = 'STRIPE'::text) AND (btrim("providerEventId") <> ''::text) AND ("payloadHash" ~ '^[a-f0-9]{64}$'::text) AND (attempts >= 0) AND ((("leaseToken" IS NULL) AND ("leasedUntil" IS NULL)) OR (("leaseToken" IS NOT NULL) AND ("leasedUntil" IS NOT NULL)))));
ALTER TABLE "PaymentRiskCase" ADD CONSTRAINT "PaymentRiskCase_shape_check" CHECK (((provider = 'STRIPE'::text) AND ("providerAccountReference" = btrim("providerAccountReference")) AND ("providerAccountReference" <> ''::text) AND (length("providerAccountReference") <= 255) AND ("providerCaseId" = btrim("providerCaseId")) AND ("providerCaseId" <> ''::text) AND (length("providerCaseId") <= 255) AND (kind = ANY (ARRAY['DISPUTE'::text, 'INQUIRY'::text, 'EARLY_FRAUD_WARNING'::text])) AND (status = ANY (ARRAY['NEEDS_RESPONSE'::text, 'UNDER_REVIEW'::text, 'WON'::text, 'LOST'::text, 'PREVENTED'::text, 'WARNING_NEEDS_RESPONSE'::text, 'WARNING_UNDER_REVIEW'::text, 'WARNING_CLOSED'::text, 'ACTIONABLE'::text, 'NOT_ACTIONABLE'::text])) AND (((kind = 'DISPUTE'::text) AND (status = ANY (ARRAY['NEEDS_RESPONSE'::text, 'UNDER_REVIEW'::text, 'WON'::text, 'LOST'::text, 'PREVENTED'::text]))) OR ((kind = 'INQUIRY'::text) AND (status = ANY (ARRAY['WARNING_NEEDS_RESPONSE'::text, 'WARNING_UNDER_REVIEW'::text, 'WARNING_CLOSED'::text]))) OR ((kind = 'EARLY_FRAUD_WARNING'::text) AND (status = ANY (ARRAY['ACTIONABLE'::text, 'NOT_ACTIONABLE'::text])))) AND (length(reason) <= 1000) AND (((amount IS NULL) AND (currency IS NULL)) OR ((amount IS NOT NULL) AND (amount >= 0) AND (currency ~ '^[A-Z]{3}$'::text))) AND (("providerCreatedAt" IS NULL) OR ("lastProviderEventAt" >= "providerCreatedAt")) AND (("responseDueAt" IS NULL) OR ("providerCreatedAt" IS NULL) OR ("responseDueAt" >= "providerCreatedAt")) AND (("resolvedAt" IS NULL) OR (("providerCreatedAt" IS NULL) OR ("resolvedAt" >= "providerCreatedAt")))));
ALTER TABLE "NotificationPreference" ADD CONSTRAINT "NotificationPreference_suppression_shape_check" CHECK (((("emailSuppressedAt" IS NULL) AND ("emailSuppressionReason" IS NULL)) OR (("emailSuppressedAt" IS NOT NULL) AND (btrim(COALESCE("emailSuppressionReason", ''::text)) <> ''::text))));
ALTER TABLE "OutboundDelivery" ADD CONSTRAINT "OutboundDelivery_shape_check" CHECK (((channel = 'EMAIL'::text) AND ("eventVersion" > 0) AND (attempts >= 0) AND (status = ANY (ARRAY['QUEUED'::text, 'SENDING'::text, 'ACCEPTED'::text, 'DELIVERED'::text, 'FAILED'::text, 'SUPPRESSED'::text])) AND ((("leaseToken" IS NULL) AND ("leasedUntil" IS NULL)) OR (("leaseToken" IS NOT NULL) AND ("leasedUntil" IS NOT NULL)))));
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_activity_check" CHECK ((("userAgent" IS NULL) OR (length("userAgent") <= 500)));
CREATE UNIQUE INDEX "AccountMfaEnrollment_one_live_per_user" ON "AccountMfaEnrollment" USING btree ("userId") WHERE (("consumedAt" IS NULL) AND ("revokedAt" IS NULL));
CREATE UNIQUE INDEX "EmailChangeClaim_one_live_per_destination" ON "EmailChangeClaim" USING btree ("newEmail") WHERE (("consumedAt" IS NULL) AND ("revokedAt" IS NULL));
CREATE UNIQUE INDEX "EmailChangeClaim_one_live_per_user" ON "EmailChangeClaim" USING btree ("userId") WHERE (("consumedAt" IS NULL) AND ("revokedAt" IS NULL));
CREATE UNIQUE INDEX "EmailVerificationClaim_one_live_per_user" ON "EmailVerificationClaim" USING btree ("userId") WHERE (("consumedAt" IS NULL) AND ("revokedAt" IS NULL));
CREATE UNIQUE INDEX "MfaLoginChallenge_one_live_per_user" ON "MfaLoginChallenge" USING btree ("userId") WHERE (("consumedAt" IS NULL) AND ("revokedAt" IS NULL));
CREATE UNIQUE INDEX "PasswordResetClaim_one_live_per_user" ON "PasswordResetClaim" USING btree ("userId") WHERE (("consumedAt" IS NULL) AND ("revokedAt" IS NULL));
CREATE UNIQUE INDEX "PrivacyRequest_one_open_type_per_subject" ON "PrivacyRequest" USING btree ("subjectUserId", type) WHERE (status <> ALL (ARRAY['COMPLETED'::text, 'PARTIALLY_COMPLETED'::text, 'REFUSED'::text, 'CANCELLED'::text]));

-- Append-only and tamper guards carried over.
CREATE FUNCTION _courtly_account_security_event_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- The optional subject relation is deliberately SET NULL when PostgreSQL
  -- deletes the referenced account. Permit only that nested FK action while
  -- keeping the retained event snapshot and every other field immutable.
  IF TG_OP = 'UPDATE'
    AND OLD."userId" IS NOT NULL
    AND NEW."userId" IS NULL
    AND (to_jsonb(NEW) - 'userId') = (to_jsonb(OLD) - 'userId')
    AND NOT EXISTS (SELECT 1 FROM "User" WHERE "id" = OLD."userId") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Account security events are immutable';
END;
$$;
CREATE FUNCTION _courtly_protect_privacy_request_contract() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(OLD."id", OLD."subjectUserId", OLD."type", OLD."details",
      OLD."correctionFields", OLD."submittedAt", OLD."acknowledgementDueAt",
      OLD."responseDueAt")
    IS DISTINCT FROM
    ROW(NEW."id", NEW."subjectUserId", NEW."type", NEW."details",
      NEW."correctionFields", NEW."submittedAt", NEW."acknowledgementDueAt",
      NEW."responseDueAt") THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Privacy request subject, scope, and original response clock are immutable';
  END IF;
  IF OLD."status" IN ('COMPLETED', 'PARTIALLY_COMPLETED', 'REFUSED', 'CANCELLED') THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Terminal privacy request decisions are immutable';
  END IF;
  IF NOT (
    NEW."status" = OLD."status"
    OR (OLD."status" = 'RECEIVED' AND NEW."status" IN (
      'IDENTITY_VERIFICATION', 'IN_REVIEW', 'CANCELLED'
    ))
    OR (OLD."status" = 'IDENTITY_VERIFICATION' AND NEW."status" IN (
      'IN_REVIEW', 'WAITING_FOR_SUBJECT', 'CANCELLED', 'REFUSED'
    ))
    OR (OLD."status" = 'IN_REVIEW' AND NEW."status" IN (
      'WAITING_FOR_SUBJECT', 'COMPLETED', 'PARTIALLY_COMPLETED', 'REFUSED', 'CANCELLED'
    ))
    OR (OLD."status" = 'WAITING_FOR_SUBJECT' AND NEW."status" IN (
      'IDENTITY_VERIFICATION', 'IN_REVIEW', 'CANCELLED', 'REFUSED'
    ))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Invalid privacy request status transition';
  END IF;
  RETURN NEW;
END;
$$;
CREATE FUNCTION _courtly_protect_signup_acceptance_evidence() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514',
    MESSAGE = 'Signup acceptance evidence is append-only';
END;
$$;
CREATE FUNCTION _courtly_reject_business_audit_event_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Business" WHERE "id" = OLD."businessId") THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Business audit event history is immutable';
  END IF;
  RETURN NULL;
END;
$$;
CREATE FUNCTION _courtly_reject_business_audit_event_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514',
    MESSAGE = 'Business audit event history is immutable';
END;
$$;
CREATE FUNCTION _courtly_reject_privacy_request_event_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '23514',
    MESSAGE = 'Privacy request event history is append-only';
END;
$$;
CREATE FUNCTION _courtly_reject_signup_acceptance_evidence_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- A cascaded User deletion is allowed. If the parent remains, this was an
  -- independent attempt to erase legal evidence and must fail.
  IF EXISTS (SELECT 1 FROM "User" WHERE "id" = OLD."userId") THEN
    RAISE EXCEPTION USING ERRCODE = '23514',
      MESSAGE = 'Signup acceptance evidence is append-only';
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER "AccountSecurityEvent_immutable" BEFORE DELETE OR UPDATE ON "AccountSecurityEvent" FOR EACH ROW EXECUTE FUNCTION _courtly_account_security_event_immutable();
CREATE TRIGGER "AccountSecurityEvent_truncate_guard" BEFORE TRUNCATE ON "AccountSecurityEvent" FOR EACH STATEMENT EXECUTE FUNCTION _courtly_account_security_event_immutable();
CREATE CONSTRAINT TRIGGER "BusinessAuditEvent_history_delete_guard" AFTER DELETE ON "BusinessAuditEvent" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION _courtly_reject_business_audit_event_delete();
CREATE TRIGGER "BusinessAuditEvent_history_update_guard" BEFORE UPDATE ON "BusinessAuditEvent" FOR EACH ROW EXECUTE FUNCTION _courtly_reject_business_audit_event_update();
CREATE TRIGGER "PrivacyRequestEvent_append_only" BEFORE DELETE OR UPDATE ON "PrivacyRequestEvent" FOR EACH ROW EXECUTE FUNCTION _courtly_reject_privacy_request_event_mutation();
CREATE TRIGGER "PrivacyRequestEvent_append_only_truncate" BEFORE TRUNCATE ON "PrivacyRequestEvent" FOR EACH STATEMENT EXECUTE FUNCTION _courtly_reject_privacy_request_event_mutation();
CREATE TRIGGER "PrivacyRequest_contract_guard" BEFORE UPDATE ON "PrivacyRequest" FOR EACH ROW EXECUTE FUNCTION _courtly_protect_privacy_request_contract();
CREATE TRIGGER "SignupAcceptanceEvidence_append_only" BEFORE UPDATE ON "SignupAcceptanceEvidence" FOR EACH ROW EXECUTE FUNCTION _courtly_protect_signup_acceptance_evidence();
CREATE TRIGGER "SignupAcceptanceEvidence_append_only_truncate" BEFORE TRUNCATE ON "SignupAcceptanceEvidence" FOR EACH STATEMENT EXECUTE FUNCTION _courtly_protect_signup_acceptance_evidence();
CREATE CONSTRAINT TRIGGER "SignupAcceptanceEvidence_delete_guard" AFTER DELETE ON "SignupAcceptanceEvidence" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION _courtly_reject_signup_acceptance_evidence_delete();
